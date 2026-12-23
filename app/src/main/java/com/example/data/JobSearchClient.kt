package com.example.data

import com.example.domain.JobScreening
import com.example.domain.WebUrlValidator
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.nio.charset.StandardCharsets

data class LiveJobListing(
    val jobId: String,
    val title: String,
    val company: String,
    val city: String,
    val applyUrl: String,
    val employerEmail: String,
    val descriptionSnippet: String,
    val postedAt: String,
    /** Things in the listing the user should check before applying. */
    val notices: List<String> = emptyList()
)

sealed interface LiveJobFeedState {
    data object Idle : LiveJobFeedState
    data object Loading : LiveJobFeedState
    data object MissingApiKey : LiveJobFeedState
    data class Success(val jobs: List<LiveJobListing>) : LiveJobFeedState
    data class Error(val message: String) : LiveJobFeedState
}

class JobSearchClient(
    private val apiKeyProvider: () -> String = { "" }
) {

    suspend fun fetchSaudiJobs(
        roles: List<String>,
        cityId: String
    ): LiveJobFeedState {
        val apiKey = apiKeyProvider().trim()
        if (apiKey.isEmpty()) {
            return LiveJobFeedState.MissingApiKey
        }
        if (apiKey.length > 4_096) {
            return LiveJobFeedState.Error("مفتاح JSearch غير صالح.")
        }

        return withContext(Dispatchers.IO) {
            val primaryRole = roles.firstOrNull()?.trim()?.take(80).orEmpty().ifBlank { "Sales Specialist" }
            val locationQuery = if (cityId == "all") {
                "Saudi Arabia"
            } else {
                "${cityId.take(40)} Saudi Arabia"
            }
            val queryText = "$primaryRole in $locationQuery"
            val encodedQuery = URLEncoder.encode(queryText, StandardCharsets.UTF_8.toString())
            val endpoint = "https://jsearch.p.rapidapi.com/search?query=$encodedQuery&page=1&num_pages=1&country=sa&date_posted=week"

            var connection: HttpURLConnection? = null
            try {
                val url = URL(endpoint)
                connection = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 15_000
                    readTimeout = 20_000
                    instanceFollowRedirects = false
                    setRequestProperty("X-RapidAPI-Key", apiKey)
                    setRequestProperty("X-RapidAPI-Host", "jsearch.p.rapidapi.com")
                    setRequestProperty("Accept", "application/json")
                }

                val statusCode = connection.responseCode
                val stream = if (statusCode in 200..299) {
                    connection.inputStream
                } else {
                    connection.errorStream
                }
                val body = stream?.use { readBounded(it) }.orEmpty()

                if (statusCode !in 200..299) {
                    val errorHint = when (statusCode) {
                        401, 403 -> "مفتاح JSearch الشخصي غير صالح أو منتهي الصلاحية ($statusCode)."
                        429 -> "تم تجاوز الحد المجاني لطلبات JSearch مؤقتًا (429)."
                        else -> "تعذر جلب الوظائف الحية (رمز $statusCode)."
                    }
                    return@withContext LiveJobFeedState.Error(errorHint)
                }

                val contentType = connection.contentType?.substringBefore(';')?.trim().orEmpty()
                if (!contentType.equals("application/json", ignoreCase = true)) {
                    return@withContext LiveJobFeedState.Error("تعذر جلب الوظائف: استجابة غير صالحة.")
                }

                val root = JSONObject(body)
                val dataArray = root.optJSONArray("data")
                    ?: return@withContext LiveJobFeedState.Error("تعذر جلب الوظائف: استجابة غير صالحة.")
                val listings = run {
                    (0 until dataArray.length()).asSequence().mapNotNull { idx ->
                        val item = dataArray.optJSONObject(idx) ?: return@mapNotNull null
                        val title = item.optString("job_title").trim().take(160)
                        val applyUrl = WebUrlValidator.normalizeHttps(
                            item.optString("job_apply_link"),
                            1_000
                        ) ?: return@mapNotNull null
                        if (title.isEmpty()) return@mapNotNull null

                        val company = item.optString("employer_name").trim().take(160).ifBlank { UNNAMED_COMPANY }
                        val country = item.optString("job_country").trim().take(80)
                        val location = listOf(item.optString("job_city").trim().take(80), country)
                            .filter { it.isNotEmpty() }
                            .joinToString("، ")
                        val city = location.ifBlank { "السعودية" }

                        val fullDescription = item.optString("job_description").trim().take(20_000)
                        val screening = JobScreening.screen(title, fullDescription, location, country)
                        if (screening.isOutsideSaudi) return@mapNotNull null
                        val emailMatch = EMAIL_REGEX.find(fullDescription)?.value?.take(200).orEmpty()
                        val snippet = fullDescription.replace(Regex("\\s+"), " ").take(220)
                        val postedAt = item.optString("job_posted_at_datetime_utc")
                            .trim()
                            .take(10)

                        LiveJobListing(
                            jobId = item.optString("job_id").trim().ifBlank { "$company-$title-$idx" }.take(128),
                            title = title,
                            company = company,
                            city = city,
                            applyUrl = applyUrl,
                            employerEmail = emailMatch,
                            descriptionSnippet = snippet,
                            postedAt = postedAt,
                            notices = screening.notices
                        )
                    }.take(12).toList()
                }

                LiveJobFeedState.Success(listings)
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                LiveJobFeedState.Error(
                    e.localizedMessage ?: "تعذر الاتصال بخدمة الوظائف الحية."
                )
            } finally {
                connection?.disconnect()
            }
        }
    }

    internal companion object {
        /** Shown when the listing names no employer; never identifies one. */
        const val UNNAMED_COMPANY = "شركة في السعودية"
        private const val MAX_RESPONSE_BYTES = 1_000_000
        val EMAIL_REGEX = Regex("[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}")

        internal fun readBounded(input: InputStream, maxBytes: Int = MAX_RESPONSE_BYTES): String {
            require(maxBytes > 0)
            val output = ByteArrayOutputStream()
            val buffer = ByteArray(4_096)
            var total = 0
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                if (count == 0) continue
                total += count
                if (total > maxBytes) throw IOException("Job search response is too large.")
                output.write(buffer, 0, count)
            }
            return String(output.toByteArray(), Charsets.UTF_8)
        }
    }
}
