package com.example.ai

import android.util.Log
import com.example.data.ApplicationStatus
import com.example.data.JobApplication
import com.example.domain.JobNavigatorCatalog
import com.example.domain.RecommendationLanguage
import com.example.domain.UserProfile
import com.google.firebase.Firebase
import com.google.firebase.ai.GenerativeModel
import com.google.firebase.ai.ai
import com.google.firebase.ai.type.QuotaExceededException
import com.google.firebase.ai.type.RequestTimeoutException
import com.google.firebase.ai.type.Schema
import com.google.firebase.ai.type.ServerException
import com.google.firebase.ai.type.ThinkingLevel
import com.google.firebase.ai.type.content
import com.google.firebase.ai.type.generationConfig
import com.google.firebase.ai.type.thinkingConfig
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withTimeout
import org.json.JSONObject

private const val TAG = "GeminiJobCoach"
private const val PRIMARY_MODEL = "gemini-4-hydrogen"
private const val FALLBACK_MODEL = "gemini-3.5-flash-lite"
private const val PRIMARY_TIMEOUT_MS = 25_000L
private const val FALLBACK_TIMEOUT_MS = 35_000L

private val TRANSIENT_HTTP_STATUS_REGEX = Regex("\\b(?:429|503|504)\\b")
private val NON_TRANSIENT_HTTP_STATUS_REGEX = Regex("\\b(?:400|401|403)\\b")
private val TRANSIENT_SERVER_ERROR_PHRASES = listOf(
    "unavailable",
    "overloaded",
    "high demand",
    "resource exhausted",
    "resource_exhausted",
    "quota",
    "rate limit",
    "too many requests",
    "deadline exceeded",
)
private val URL_REGEX = Regex("https?://[^\\s]+")
private val EMAIL_REGEX = Regex("[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}")

internal fun appendVerifiedContactSignature(draft: String, userProfile: UserProfile): String {
    val contactLines = listOf(
        userProfile.name.trim(),
        userProfile.phone.trim(),
        userProfile.email.trim(),
        userProfile.linkedin.trim()
    ).filter { it.isNotBlank() && !draft.contains(it, ignoreCase = true) }
    if (contactLines.isEmpty()) return draft.trim()

    val signOff = when (userProfile.recommendationLang) {
        RecommendationLanguage.ARABIC,
        RecommendationLanguage.BILINGUAL -> "مع خالص التحية"
        RecommendationLanguage.ENGLISH -> "Best regards"
    }
    return buildString {
        append(draft.trim())
        append("\n\n")
        appendLine(signOff)
        append(contactLines.joinToString("\n"))
    }
}

sealed interface AiStreamState {
    data object Idle : AiStreamState
    data object Loading : AiStreamState
    data class Streaming(val text: String) : AiStreamState
    data class Success(val text: String) : AiStreamState
    data class Error(val message: String) : AiStreamState
}

data class InterviewQuestion(
    val question: String,
    val tip: String,
    val sampleAnswer: String
)

data class InterviewPrepResult(
    val role: String,
    val questions: List<InterviewQuestion>,
    val keyTalkingPoints: List<String>
)

sealed interface InterviewPrepState {
    data object Idle : InterviewPrepState
    data object Loading : InterviewPrepState
    data class Success(val data: InterviewPrepResult) : InterviewPrepState
    data class Error(val message: String) : InterviewPrepState
}

data class RecommendedRoleItem(
    val role: String,
    val reason: String
)

data class RecommendedPortalItem(
    val sourceId: String,
    val sourceName: String,
    val reason: String
)

data class SearchRecommendationResult(
    val dailyFocusSteps: List<String>,
    val recommendedRoles: List<RecommendedRoleItem>,
    val recommendedPortals: List<RecommendedPortalItem>
)

sealed interface SearchRecommendationState {
    data object Idle : SearchRecommendationState
    data object Loading : SearchRecommendationState
    data class Success(val data: SearchRecommendationResult) : SearchRecommendationState
    data class Error(val message: String) : SearchRecommendationState
}

data class JobMatchAnalysisResult(
    val matchScore: Int,
    val summary: String,
    val matchingStrengths: List<String>,
    val skillGaps: List<String>,
    val cvKeywords: List<String>,
    val tailoredAngle: String,
    val suggestedRoleTitles: List<String>
)

sealed interface JobMatchState {
    data object Idle : JobMatchState
    data object Loading : JobMatchState
    data class Success(val data: JobMatchAnalysisResult) : JobMatchState
    data class Error(val message: String) : JobMatchState
}

data class PipelineActionItem(
    val priority: String,
    val title: String,
    val detail: String
)

data class PipelineCoachResult(
    val headline: String,
    val actionItems: List<PipelineActionItem>
)

sealed interface PipelineCoachState {
    data object Idle : PipelineCoachState
    data object Loading : PipelineCoachState
    data class Success(val data: PipelineCoachResult) : PipelineCoachState
    data class Error(val message: String) : PipelineCoachState
}

data class ParsedJobImport(
    val role: String,
    val company: String,
    val city: String,
    val hrEmail: String,
    val applyUrl: String,
    val notes: String
)

sealed interface JobImportParseState {
    data object Idle : JobImportParseState
    data object Loading : JobImportParseState
    data class Success(val data: ParsedJobImport) : JobImportParseState
    data class Error(val message: String) : JobImportParseState
}

class GeminiJobCoach {

    private val systemInstruction = content {
        text(
            "You are a career coach specializing in the Saudi Arabia job market (Vision 2030, Riyadh, Jeddah, Dammam, Khobar, NEOM). " +
                "Be concise, practical, respectful, and tailored to the candidate's real profile and CV summary. Never invent false credentials or degrees."
        )
    }

    private val interviewPrepSchema = Schema.obj(
        properties = mapOf(
            "questions" to Schema.array(
                items = Schema.obj(
                    properties = mapOf(
                        "question" to Schema.string(description = "Likely interview question"),
                        "tip" to Schema.string(description = "Concise guidance on what the Saudi hiring manager looks for"),
                        "sampleAnswer" to Schema.string(description = "Strong, realistic sample answer tailored to the candidate")
                    )
                ),
                description = "4 targeted interview questions"
            ),
            "keyTalkingPoints" to Schema.array(
                items = Schema.string(),
                description = "3 concise strengths to emphasize in Saudi interviews"
            )
        )
    )

    private val searchRecommendationSchema = Schema.obj(
        properties = mapOf(
            "dailyFocusSteps" to Schema.array(
                items = Schema.string(),
                description = "3 actionable daily job-search steps tailored to progress and city"
            ),
            "recommendedRoles" to Schema.array(
                items = Schema.obj(
                    properties = mapOf(
                        "role" to Schema.string(description = "Specific searchable job title"),
                        "reason" to Schema.string(description = "Short 1-sentence reason why this role fits the user in Saudi market")
                    )
                ),
                description = "4 complementary job titles to search"
            ),
            "recommendedPortals" to Schema.array(
                items = Schema.obj(
                    properties = mapOf(
                        "sourceId" to Schema.enumeration(
                            values = JobNavigatorCatalog.allSources.map { it.id },
                            description = "Matching portal ID from the Saudi job navigator catalog"
                        ),
                        "reason" to Schema.string(description = "Short 1-sentence reason to prioritize this portal today")
                    )
                ),
                description = "3 highest-fit Saudi portals"
            )
        )
    )

    private val jobMatchSchema = Schema.obj(
        properties = mapOf(
            "matchScore" to Schema.integer(description = "Realistic alignment score from 0 to 100"),
            "summary" to Schema.string(description = "2-sentence summary of overall fit"),
            "matchingStrengths" to Schema.array(
                items = Schema.string(),
                description = "3 to 4 concrete candidate strengths matching the job"
            ),
            "skillGaps" to Schema.array(
                items = Schema.string(),
                description = "2 to 4 missing skills, certifications, or experience areas to address"
            ),
            "cvKeywords" to Schema.array(
                items = Schema.string(),
                description = "4 to 6 high-signal ATS keywords from the job text to include"
            ),
            "tailoredAngle" to Schema.string(description = "Recommended opening pitch angle for the cover letter"),
            "suggestedRoleTitles" to Schema.array(
                items = Schema.string(),
                description = "2 to 3 related Saudi market job titles worth searching"
            )
        )
    )

    private val pipelineCoachSchema = Schema.obj(
        properties = mapOf(
            "headline" to Schema.string(description = "1-sentence assessment of current job search funnel"),
            "actionItems" to Schema.array(
                items = Schema.obj(
                    properties = mapOf(
                        "priority" to Schema.enumeration(
                            values = listOf("عاجل", "مهم", "تحسين"),
                            description = "Priority level"
                        ),
                        "title" to Schema.string(description = "Short action title"),
                        "detail" to Schema.string(description = "Concrete next step referencing the user's actual funnel")
                    )
                ),
                description = "3 prioritized next-step recommendations"
            )
        )
    )

    private val jobImportSchema = Schema.obj(
        properties = mapOf(
            "role" to Schema.string(description = "Extracted job title or concise role name"),
            "company" to Schema.string(description = "Employer or company name, empty string if unknown"),
            "city" to Schema.string(description = "City or region in Saudi Arabia if mentioned, empty string if unknown"),
            "hrEmail" to Schema.string(description = "Recruiter or HR email if present in text, otherwise empty string"),
            "applyUrl" to Schema.string(description = "Direct application or listing URL if present, otherwise empty string"),
            "notes" to Schema.string(description = "1-2 short key requirements or highlights from the posting")
        )
    )

    private fun createTextModel(modelName: String, level: ThinkingLevel): GenerativeModel =
        Firebase.ai.generativeModel(
            modelName = modelName,
            systemInstruction = systemInstruction,
            generationConfig = generationConfig {
                thinkingConfig = thinkingConfig {
                    thinkingLevel = level
                }
            }
        )

    private fun createStructuredModel(
        modelName: String,
        level: ThinkingLevel,
        schema: Schema
    ): GenerativeModel =
        Firebase.ai.generativeModel(
            modelName = modelName,
            systemInstruction = systemInstruction,
            generationConfig = generationConfig {
                responseMimeType = "application/json"
                responseSchema = schema
                maxOutputTokens = 4096
                thinkingConfig = thinkingConfig {
                    thinkingLevel = level
                }
            }
        )

    private val primaryTextModel by lazy { createTextModel(PRIMARY_MODEL, ThinkingLevel.LOW) }
    private val fallbackTextModel by lazy { createTextModel(FALLBACK_MODEL, ThinkingLevel.MINIMAL) }

    private val primaryPrepModel by lazy {
        createStructuredModel(PRIMARY_MODEL, ThinkingLevel.LOW, interviewPrepSchema)
    }
    private val fallbackPrepModel by lazy {
        createStructuredModel(FALLBACK_MODEL, ThinkingLevel.MINIMAL, interviewPrepSchema)
    }

    private val primarySearchRecModel by lazy {
        createStructuredModel(PRIMARY_MODEL, ThinkingLevel.LOW, searchRecommendationSchema)
    }
    private val fallbackSearchRecModel by lazy {
        createStructuredModel(FALLBACK_MODEL, ThinkingLevel.MINIMAL, searchRecommendationSchema)
    }

    private val primaryMatchModel by lazy {
        createStructuredModel(PRIMARY_MODEL, ThinkingLevel.LOW, jobMatchSchema)
    }
    private val fallbackMatchModel by lazy {
        createStructuredModel(FALLBACK_MODEL, ThinkingLevel.MINIMAL, jobMatchSchema)
    }

    private val primaryPipelineModel by lazy {
        createStructuredModel(PRIMARY_MODEL, ThinkingLevel.LOW, pipelineCoachSchema)
    }
    private val fallbackPipelineModel by lazy {
        createStructuredModel(FALLBACK_MODEL, ThinkingLevel.MINIMAL, pipelineCoachSchema)
    }

    private val primaryImportModel by lazy {
        createStructuredModel(PRIMARY_MODEL, ThinkingLevel.LOW, jobImportSchema)
    }
    private val fallbackImportModel by lazy {
        createStructuredModel(FALLBACK_MODEL, ThinkingLevel.MINIMAL, jobImportSchema)
    }

    private fun isTransientAiFailure(e: Exception): Boolean {
        if (e is RequestTimeoutException || e is QuotaExceededException) {
            return true
        }
        if (e is ServerException) {
            val message = e.message.orEmpty().lowercase()
            if ("app check" in message || NON_TRANSIENT_HTTP_STATUS_REGEX.containsMatchIn(message)) {
                return false
            }
            return TRANSIENT_HTTP_STATUS_REGEX.containsMatchIn(message) ||
                TRANSIENT_SERVER_ERROR_PHRASES.any { phrase -> phrase in message }
        }
        return false
    }

    private suspend fun <T> runWithFallback(
        primary: GenerativeModel,
        fallback: GenerativeModel,
        block: suspend (GenerativeModel) -> T
    ): T {
        try {
            return withTimeout(PRIMARY_TIMEOUT_MS) { block(primary) }
        } catch (e: TimeoutCancellationException) {
            currentCoroutineContext().ensureActive()
            Log.w(TAG, "Primary model timed out after ${PRIMARY_TIMEOUT_MS}ms; falling back", e)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (!isTransientAiFailure(e)) {
                throw e
            }
            Log.w(TAG, "Primary model hit transient error; falling back", e)
        }
        return withTimeout(FALLBACK_TIMEOUT_MS) { block(fallback) }
    }

    private fun languageInstruction(lang: RecommendationLanguage): String = when (lang) {
        RecommendationLanguage.BILINGUAL ->
            "Language requirement: Write explanations, tips, summaries, and reasons in natural Arabic while keeping standard job titles and portal names in English."
        RecommendationLanguage.ARABIC ->
            "Language requirement: Write ALL text, insights, reasons, and titles in clear Arabic."
        RecommendationLanguage.ENGLISH ->
            "Language requirement: Write ALL text, insights, reasons, and titles in clear English."
    }

    private fun appendProfileContext(builder: StringBuilder, userProfile: UserProfile) {
        builder.appendLine("Candidate Name: ${userProfile.name}")
        builder.appendLine("Candidate City: ${userProfile.city}")
        if (userProfile.cvSummary.isNotBlank()) {
            builder.appendLine("Candidate CV / Experience Summary: ${userProfile.cvSummary.trim()}")
        }
    }

    suspend fun streamCoverLetter(
        role: String,
        company: String?,
        userProfile: UserProfile,
        tailoredInsights: String? = null,
        onStartAttempt: () -> Unit,
        onAccumulatedText: (String) -> Unit
    ): String {
        val cleanRole = role.trim().ifBlank { "Sales Specialist" }
        val cleanCompany = company?.trim().orEmpty()
        val prompt = buildString {
            appendLine("Write a concise, high-impact job application cover letter (under 180 words) for Saudi Arabia.")
            if (userProfile.recommendationLang == RecommendationLanguage.ARABIC) {
                appendLine("Write the cover letter in professional Business Arabic.")
            } else {
                appendLine("Write the cover letter in professional English.")
            }
            appendProfileContext(this, userProfile)
            appendLine("Target Role: $cleanRole")
            if (cleanCompany.isNotBlank()) {
                appendLine("Target Company: $cleanCompany")
            }
            if (!tailoredInsights.isNullOrBlank()) {
                appendLine("Emphasize these validated match angles & keywords: $tailoredInsights")
            }
            appendLine("Keep it crisp and ready to paste. Do not include phone, email, or LinkedIn contact fields; the app appends the verified signature locally.")
        }

        val draft = streamTextWithFallback(prompt, onStartAttempt, onAccumulatedText)
        return appendVerifiedContactSignature(draft, userProfile)
    }

    suspend fun streamOutreachMessage(
        role: String,
        company: String?,
        source: String,
        userProfile: UserProfile,
        isFollowUp: Boolean,
        onStartAttempt: () -> Unit,
        onAccumulatedText: (String) -> Unit
    ): String {
        val cleanRole = role.trim().ifBlank { "Sales Specialist" }
        val cleanCompany = company?.trim().orEmpty()
        val prompt = buildString {
            appendLine(
                if (isFollowUp) {
                    "Write a polite, concise follow-up email/WhatsApp message (under 110 words) to check on a submitted job application."
                } else {
                    "Write a direct, persuasive outreach email body (under 130 words) to send to a hiring manager in Saudi Arabia."
                }
            )
            if (userProfile.recommendationLang == RecommendationLanguage.ARABIC) {
                appendLine("Write the message in polite professional Arabic.")
            } else {
                appendLine("Write the message in clear professional English.")
            }
            appendProfileContext(this, userProfile)
            appendLine("Role: $cleanRole")
            if (cleanCompany.isNotBlank()) appendLine("Company: $cleanCompany")
            appendLine("Discovered via: $source")
            appendLine("Do not add placeholders like [Your Experience]; frame it professionally and concisely.")
        }

        return streamTextWithFallback(prompt, onStartAttempt, onAccumulatedText)
    }

    suspend fun streamCareerAdvice(
        question: String,
        userProfile: UserProfile,
        onStartAttempt: () -> Unit,
        onAccumulatedText: (String) -> Unit
    ): String {
        val prompt = buildString {
            appendLine("Answer the candidate's job-search question for the Saudi job market.")
            appendLine(languageInstruction(userProfile.recommendationLang))
            appendProfileContext(this, userProfile)
            appendLine("Question: ${question.trim()}")
            appendLine("Provide practical, numbered bullet steps tailored to Saudi hiring practices.")
        }

        return streamTextWithFallback(prompt, onStartAttempt, onAccumulatedText)
    }

    suspend fun generateInterviewPrep(
        role: String,
        company: String?,
        userProfile: UserProfile
    ): InterviewPrepResult {
        val cleanRole = role.trim().ifBlank { "Sales Specialist" }
        val cleanCompany = company?.trim().orEmpty()
        val prompt = buildString {
            appendLine("Generate practical interview preparation for a candidate in Saudi Arabia.")
            appendLine(languageInstruction(userProfile.recommendationLang))
            appendProfileContext(this, userProfile)
            appendLine("Target Role: $cleanRole")
            if (cleanCompany.isNotBlank()) {
                appendLine("Target Company: $cleanCompany")
            }
            appendLine("Include 4 realistic interview questions, actionable tips, strong sample answers, and 3 key talking points.")
        }

        val jsonString = streamStructuredJsonWithFallback(primaryPrepModel, fallbackPrepModel, prompt)
        val root = JSONObject(jsonString)
        val questionsArray = root.getJSONArray("questions")
        val questions = (0 until questionsArray.length()).map { idx ->
            val item = questionsArray.getJSONObject(idx)
            InterviewQuestion(
                question = item.getString("question"),
                tip = item.getString("tip"),
                sampleAnswer = item.getString("sampleAnswer")
            )
        }
        val pointsArray = root.getJSONArray("keyTalkingPoints")
        val points = (0 until pointsArray.length()).map { idx ->
            pointsArray.getString(idx)
        }
        return InterviewPrepResult(
            role = cleanRole,
            questions = questions,
            keyTalkingPoints = points
        )
    }

    suspend fun generateSearchRecommendations(
        userProfile: UserProfile,
        selectedRoles: List<String>,
        selectedCityId: String,
        completedToday: Int,
        applications: List<JobApplication>
    ): SearchRecommendationResult {
        val recentAppsSummary = applications.take(8).joinToString("; ") { app ->
            "${app.role} via ${app.source} (${app.statusEnum.key})"
        }
        val prompt = buildString {
            appendLine("Recommend complementary Saudi job titles, priority job portals, and a daily 3-step search plan.")
            appendLine(languageInstruction(userProfile.recommendationLang))
            appendProfileContext(this, userProfile)
            appendLine("Target Search City: ${JobNavigatorCatalog.cityName(selectedCityId)} ($selectedCityId)")
            appendLine("Currently Selected Roles: ${selectedRoles.joinToString(", ").ifBlank { "None" }}")
            appendLine("Daily Application Goal Progress: $completedToday / ${userProfile.dailyGoalTarget} today")
            if (recentAppsSummary.isNotBlank()) {
                appendLine("Recent Tracked Searches/Applications: $recentAppsSummary")
            }
            appendLine("Suggest 4 adjacent or higher-conversion job titles NOT identical to currently selected roles when possible, 3 portals from the catalog IDs, and 3 concrete steps for today.")
        }

        val jsonString = streamStructuredJsonWithFallback(primarySearchRecModel, fallbackSearchRecModel, prompt)
        val root = JSONObject(jsonString)

        val stepsArr = root.getJSONArray("dailyFocusSteps")
        val steps = (0 until stepsArr.length()).map { stepsArr.getString(it) }

        val rolesArr = root.getJSONArray("recommendedRoles")
        val roles = (0 until rolesArr.length()).map { idx ->
            val obj = rolesArr.getJSONObject(idx)
            RecommendedRoleItem(
                role = obj.getString("role").trim().take(60),
                reason = obj.getString("reason")
            )
        }.filter { it.role.isNotBlank() }

        val portalsArr = root.getJSONArray("recommendedPortals")
        val portals = (0 until portalsArr.length()).mapNotNull { idx ->
            val obj = portalsArr.getJSONObject(idx)
            val id = obj.getString("sourceId")
            val source = JobNavigatorCatalog.allSources.firstOrNull { it.id == id }
            if (source != null) {
                RecommendedPortalItem(
                    sourceId = source.id,
                    sourceName = source.name,
                    reason = obj.getString("reason")
                )
            } else {
                null
            }
        }

        return SearchRecommendationResult(
            dailyFocusSteps = steps,
            recommendedRoles = roles,
            recommendedPortals = portals
        )
    }

    suspend fun analyzeJobMatch(
        jobDescription: String,
        targetRole: String?,
        userProfile: UserProfile
    ): JobMatchAnalysisResult {
        val prompt = buildString {
            appendLine("Analyze how well this candidate matches the pasted job description in Saudi Arabia, scoring alignment 0-100 and identifying gaps and ATS keywords.")
            appendLine(languageInstruction(userProfile.recommendationLang))
            appendProfileContext(this, userProfile)
            if (!targetRole.isNullOrBlank()) {
                appendLine("Target Role Hint: ${targetRole.trim()}")
            }
            appendLine("Job Description / Posting Text:")
            appendLine(jobDescription.trim().take(3500))
        }

        val jsonString = streamStructuredJsonWithFallback(primaryMatchModel, fallbackMatchModel, prompt)
        val root = JSONObject(jsonString)

        fun readStringArray(key: String): List<String> {
            val arr = root.getJSONArray(key)
            return (0 until arr.length()).map { arr.getString(it) }.filter { it.isNotBlank() }
        }

        return JobMatchAnalysisResult(
            matchScore = root.optInt("matchScore", 70).coerceIn(0, 100),
            summary = root.getString("summary"),
            matchingStrengths = readStringArray("matchingStrengths"),
            skillGaps = readStringArray("skillGaps"),
            cvKeywords = readStringArray("cvKeywords"),
            tailoredAngle = root.getString("tailoredAngle"),
            suggestedRoleTitles = readStringArray("suggestedRoleTitles").map { it.take(60) }
        )
    }

    suspend fun analyzePipeline(
        userProfile: UserProfile,
        applications: List<JobApplication>
    ): PipelineCoachResult {
        val countsByStatus = ApplicationStatus.entries.associateWith { st ->
            applications.count { it.statusEnum == st }
        }
        val sampleRoles = applications.take(10).joinToString("; ") { app ->
            val comp = app.company.ifBlank { "Unspecified company" }
            "${app.role} at $comp via ${app.source} [${app.statusEnum.key}]"
        }
        val prompt = buildString {
            appendLine("Evaluate the user's current job application pipeline in Saudi Arabia and suggest 3 high-leverage next actions.")
            appendLine(languageInstruction(userProfile.recommendationLang))
            appendProfileContext(this, userProfile)
            appendLine(
                "Funnel Counts -> Opened: ${countsByStatus[ApplicationStatus.OPENED]}, " +
                    "Applied: ${countsByStatus[ApplicationStatus.APPLIED]}, " +
                    "Contacted: ${countsByStatus[ApplicationStatus.CONTACTED]}, " +
                    "Interview: ${countsByStatus[ApplicationStatus.INTERVIEW]}, " +
                    "Offer: ${countsByStatus[ApplicationStatus.OFFER]}, " +
                    "Rejected: ${countsByStatus[ApplicationStatus.REJECTED]}"
            )
            if (sampleRoles.isNotBlank()) {
                appendLine("Recent Applications: $sampleRoles")
            }
        }

        val jsonString = streamStructuredJsonWithFallback(primaryPipelineModel, fallbackPipelineModel, prompt)
        val root = JSONObject(jsonString)
        val itemsArr = root.getJSONArray("actionItems")
        val items = (0 until itemsArr.length()).map { idx ->
            val obj = itemsArr.getJSONObject(idx)
            PipelineActionItem(
                priority = obj.getString("priority"),
                title = obj.getString("title"),
                detail = obj.getString("detail")
            )
        }
        return PipelineCoachResult(
            headline = root.getString("headline"),
            actionItems = items
        )
    }

    suspend fun parseSharedJob(
        rawText: String,
        userProfile: UserProfile
    ): ParsedJobImport {
        val cleanText = rawText.trim().take(3500)
        val prompt = buildString {
            appendLine("Extract structured job application fields from this shared job URL, snippet, or posting text.")
            appendLine(languageInstruction(userProfile.recommendationLang))
            appendLine("If the text is only a URL (for example from Indeed or LinkedIn), infer the role or portal name from the URL slug if visible, keep unknown fields as empty strings, and preserve the exact URL in applyUrl.")
            appendLine("Shared Job Text / URL:")
            appendLine(cleanText)
        }

        val jsonString = streamStructuredJsonWithFallback(primaryImportModel, fallbackImportModel, prompt)
        val root = JSONObject(jsonString)
        val fallbackUrl = URL_REGEX.find(cleanText)?.value.orEmpty()
        val fallbackEmail = EMAIL_REGEX.find(cleanText)?.value.orEmpty()
        return ParsedJobImport(
            role = root.optString("role").trim().ifBlank { "Sales Specialist" }.take(120),
            company = root.optString("company").trim().take(120),
            city = root.optString("city").trim().take(80),
            hrEmail = root.optString("hrEmail").trim().ifBlank { fallbackEmail }.take(200),
            applyUrl = root.optString("applyUrl").trim().ifBlank { fallbackUrl }.take(1000),
            notes = root.optString("notes").trim().take(1000)
        )
    }

    private suspend fun streamStructuredJsonWithFallback(
        primary: GenerativeModel,
        fallback: GenerativeModel,
        prompt: String
    ): String {
        val jsonString = runWithFallback(primary = primary, fallback = fallback) { model ->
            val buffer = StringBuilder()
            model.generateContentStream(prompt).collect { chunk ->
                buffer.append(chunk.text.orEmpty())
            }
            buffer.toString()
        }
        if (jsonString.isBlank()) {
            throw IllegalStateException("أعاد النموذج استجابة فارغة.")
        }
        return jsonString
    }

    private suspend fun streamTextWithFallback(
        prompt: String,
        onStartAttempt: () -> Unit,
        onAccumulatedText: (String) -> Unit
    ): String = runWithFallback(
        primary = primaryTextModel,
        fallback = fallbackTextModel
    ) { model ->
        onStartAttempt()
        val accumulated = StringBuilder()
        model.generateContentStream(prompt).collect { chunk ->
            val delta = chunk.text
            if (!delta.isNullOrEmpty()) {
                accumulated.append(delta)
                onAccumulatedText(accumulated.toString())
            }
        }
        accumulated.toString()
    }
}
