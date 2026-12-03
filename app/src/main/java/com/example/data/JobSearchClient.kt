package com.example.data

import com.example.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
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
    val postedAt: String
)

sealed interface LiveJobFeedState {
    data object Idle : LiveJobFeedState
    data object Loading : LiveJobFeedState
    data object MissingApiKey : LiveJobFeedState
    data class Success(val jobs: List<LiveJobListing>) : LiveJobFeedState
    data class Error(val message: String) : LiveJobFeedState
}

class JobSearchClient {

    suspend fun fetchSaudiJobs(
        roles: List<String>,
        cityId: String
    ): LiveJobFeedState {
        val apiKey = BuildConfig.JSEARCH_API_KEY.trim()
        if (apiKey.isEmpty() || apiKey == "JSEARCH_API_KEY_DEFAULT_VALUE") {
            return LiveJobFeedState.MissingApiKey
        }

        return withContext(Dispatchers.IO) {
            val primaryRole = roles.firstOrNull()?.trim().orEmpty().ifBlank { "Sales Specialist" }
            val locationQuery = if (cityId == "all") "Saudi Arabia" else "$cityId Saudi Arabia"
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
                val body = stream?.bufferedReader()?.use { it.readText() }.orEmpty()

                if (statusCode !in 200..299) {
                    val errorHint = when (statusCode) {
                        401, 403 -> "مفتاح JSEARCH_API_KEY غير صالح أو منتهي الصلاحية ($statusCode)."
                        429 -> "تم تجاوز الحد المجاني لطلبات JSearch مؤقتًا (429)."
                        else -> "تعذر جلب الوظائف الحية (رمز $statusCode)."
                    }
                    return@withContext LiveJobFeedState.Error(errorHint)
                }

                val root = JSONObject(body)
                val dataArray = root.optJSONArray("data")
                val listings = if (dataArray == null) {
                    emptyList()
                } else {
                    (0 until dataArray.length()).mapNotNull { idx ->
                        val item = dataArray.optJSONObject(idx) ?: return@mapNotNull null
                        val title = item.optString("job_title").trim()
                        val applyUrl = item.optString("job_apply_link").trim()
                        if (title.isEmpty() || applyUrl.isEmpty()) return@mapNotNull null

                        val company = item.optString("employer_name").trim().ifBlank { "شركة في السعودية" }
                        val city = listOf(
                            item.optString("job_city").trim(),
                            item.optString("job_country").trim()
                        ).filter { it.isNotEmpty() }.joinToString("، ").ifBlank { "السعودية" }

                        val fullDescription = item.optString("job_description").trim()
                        val emailMatch = EMAIL_REGEX.find(fullDescription)?.value.orEmpty()
                        val snippet = fullDescription.replace(Regex("\\s+"), " ").take(220)
                        val postedAt = item.optString("job_posted_at_datetime_utc")
                            .trim()
                            .take(10)

                        LiveJobListing(
                            jobId = item.optString("job_id").trim().ifBlank { "$company-$title-$idx" },
                            title = title,
                            company = company,
                            city = city,
                            applyUrl = applyUrl,
                            employerEmail = emailMatch,
                            descriptionSnippet = snippet,
                            postedAt = postedAt
                        )
                    }.take(12)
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

    private companion object {
        val EMAIL_REGEX = Regex("[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}")
    }
}
