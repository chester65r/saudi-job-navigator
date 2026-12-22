package com.example.ui

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.ai.AiStreamState
import com.example.ai.JobIntelligenceRouter
import com.example.ai.InterviewPrepState
import com.example.ai.JobImportParseState
import com.example.ai.JobMatchState
import com.example.ai.PipelineCoachState
import com.example.ai.SearchRecommendationState
import com.example.data.ApplicationStatus
import com.example.data.FirestoreRepository
import com.example.data.JobApplication
import com.example.data.JobSearchClient
import com.example.data.LiveJobFeedState
import com.example.data.LiveJobListing
import com.example.data.UserProfileDoc
import com.example.domain.ApplicationNudge
import com.example.domain.DailyGoalProgress
import com.example.domain.JobNavigatorCatalog
import com.example.domain.JobScreening
import com.example.domain.NudgeEvaluator
import com.example.domain.PipelineInsights
import com.example.domain.RecommendationLanguage
import com.example.domain.UserProfile
import com.google.firebase.firestore.FirebaseFirestoreException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

sealed interface UiState<out T> {
    data object Loading : UiState<Nothing>
    data class Success<T>(val data: T) : UiState<T>
    data class Error(val message: String) : UiState<Nothing>
}

data class SearchConfigState(
    val selectedSourceIds: List<String> = JobNavigatorCatalog.primarySources.map { it.id },
    val selectedRoles: List<String> = listOf("Sales Specialist", "Business Development Executive"),
    val extraRoles: List<String> = emptyList(),
    val selectedCityId: String = "all"
)

data class PendingPortalReturn(
    val role: String,
    val sourceName: String,
    val url: String,
    val isQueueStep: Boolean = false,
    val queueAppId: String? = null
)

enum class QueueItemStatus(val label: String) {
    PENDING_AI("بانتظار التجهيز"),
    PREPARING("جارٍ تجهيز الرسالة…"),
    READY("جاهز للتقديم"),
    SUBMITTED("تم التقديم ✓"),
    SKIPPED("تم التخطي")
}

data class BatchQueueItem(
    val application: JobApplication,
    val tailoredLetter: String = "",
    val status: QueueItemStatus = QueueItemStatus.PENDING_AI,
    val error: String? = null
)

class MainViewModel(
    private val repository: FirestoreRepository,
    private val currentUserId: String,
    private val userDisplayName: String,
    private val userEmail: String,
    private val jobIntelligence: JobIntelligenceRouter,
    private val jobSearchClient: JobSearchClient = JobSearchClient()
) : ViewModel() {

    private val _searchConfig = MutableStateFlow(SearchConfigState())
    val searchConfig: StateFlow<SearchConfigState> = _searchConfig.asStateFlow()

    private val _doneTaskKeys = MutableStateFlow<Set<String>>(emptySet())
    val doneTaskKeys: StateFlow<Set<String>> = _doneTaskKeys.asStateFlow()

    private val _mutationError = MutableStateFlow<String?>(null)
    val mutationError: StateFlow<String?> = _mutationError.asStateFlow()

    private val _coverLetterAiState = MutableStateFlow<AiStreamState>(AiStreamState.Idle)
    val coverLetterAiState: StateFlow<AiStreamState> = _coverLetterAiState.asStateFlow()

    private val _coachAdviceState = MutableStateFlow<AiStreamState>(AiStreamState.Idle)
    val coachAdviceState: StateFlow<AiStreamState> = _coachAdviceState.asStateFlow()

    private val _interviewPrepState = MutableStateFlow<InterviewPrepState>(InterviewPrepState.Idle)
    val interviewPrepState: StateFlow<InterviewPrepState> = _interviewPrepState.asStateFlow()

    private val _outreachAiStates = MutableStateFlow<Map<String, AiStreamState>>(emptyMap())
    val outreachAiStates: StateFlow<Map<String, AiStreamState>> = _outreachAiStates.asStateFlow()

    private val _searchRecState = MutableStateFlow<SearchRecommendationState>(SearchRecommendationState.Idle)
    val searchRecState: StateFlow<SearchRecommendationState> = _searchRecState.asStateFlow()

    private val _jobMatchState = MutableStateFlow<JobMatchState>(JobMatchState.Idle)
    val jobMatchState: StateFlow<JobMatchState> = _jobMatchState.asStateFlow()

    private val _pipelineCoachState = MutableStateFlow<PipelineCoachState>(PipelineCoachState.Idle)
    val pipelineCoachState: StateFlow<PipelineCoachState> = _pipelineCoachState.asStateFlow()

    private val _pendingPortalReturn = MutableStateFlow<PendingPortalReturn?>(null)
    private val _activeReturnPrompt = MutableStateFlow<PendingPortalReturn?>(null)
    val activeReturnPrompt: StateFlow<PendingPortalReturn?> = _activeReturnPrompt.asStateFlow()

    private val _showImportSheet = MutableStateFlow(false)
    val showImportSheet: StateFlow<Boolean> = _showImportSheet.asStateFlow()

    private val _importInputText = MutableStateFlow("")
    val importInputText: StateFlow<String> = _importInputText.asStateFlow()

    private val _jobImportParseState = MutableStateFlow<JobImportParseState>(JobImportParseState.Idle)
    val jobImportParseState: StateFlow<JobImportParseState> = _jobImportParseState.asStateFlow()

    private val _liveJobFeedState = MutableStateFlow<LiveJobFeedState>(LiveJobFeedState.Idle)
    val liveJobFeedState: StateFlow<LiveJobFeedState> = _liveJobFeedState.asStateFlow()

    private val _batchQueue = MutableStateFlow<List<BatchQueueItem>>(emptyList())
    val batchQueue: StateFlow<List<BatchQueueItem>> = _batchQueue.asStateFlow()

    private val _showBatchQueueSheet = MutableStateFlow(false)
    val showBatchQueueSheet: StateFlow<Boolean> = _showBatchQueueSheet.asStateFlow()

    private val _isPreparingBatch = MutableStateFlow(false)
    val isPreparingBatch: StateFlow<Boolean> = _isPreparingBatch.asStateFlow()

    private val _activeGuidedQueueAppId = MutableStateFlow<String?>(null)
    val activeGuidedQueueAppId: StateFlow<String?> = _activeGuidedQueueAppId.asStateFlow()

    private var coverLetterJob: Job? = null
    private var interviewPrepJob: Job? = null
    private var coachAdviceJob: Job? = null
    private var searchRecJob: Job? = null
    private var jobMatchJob: Job? = null
    private var pipelineCoachJob: Job? = null
    private var jobImportJob: Job? = null
    private var liveFeedJob: Job? = null
    private var batchPrepJob: Job? = null
    private val outreachJobs = mutableMapOf<String, Job>()

    val applicationsState: StateFlow<UiState<List<JobApplication>>> =
        repository.observeApplications(currentUserId)
            .map<List<JobApplication>, UiState<List<JobApplication>>> { UiState.Success(it) }
            .catch { error ->
                val firestoreError = generateSequence(error) { it.cause }
                    .filterIsInstance<FirebaseFirestoreException>()
                    .firstOrNull()
                if (firestoreError == null && error is CancellationException) throw error
                val rootError = firestoreError ?: error
                Log.w(TAG, "Error observing applications", rootError)
                emit(UiState.Error(rootError.localizedMessage ?: "Failed to load applications"))
            }
            .stateIn(
                scope = viewModelScope,
                started = SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS),
                initialValue = UiState.Loading
            )

    val userProfile: StateFlow<UserProfile> =
        repository.observeUserProfile(currentUserId)
            .map { doc ->
                if (doc != null) {
                    UserProfile(
                        name = doc.name.ifBlank { userDisplayName.ifBlank { JobNavigatorCatalog.profile.name } },
                        phone = doc.phone,
                        email = doc.email.ifBlank { userEmail.ifBlank { JobNavigatorCatalog.profile.email } },
                        linkedin = doc.linkedin,
                        city = doc.city.ifBlank { JobNavigatorCatalog.profile.city },
                        cvSummary = doc.cvSummary,
                        dailyGoalTarget = doc.dailyGoalTarget.coerceIn(1, 25),
                        recommendationLang = RecommendationLanguage.fromKey(doc.recommendationLang)
                    )
                } else {
                    defaultProfile()
                }
            }
            .catch { error ->
                val firestoreError = generateSequence(error) { it.cause }
                    .filterIsInstance<FirebaseFirestoreException>()
                    .firstOrNull()
                if (firestoreError == null && error is CancellationException) throw error
                Log.w(TAG, "Error observing user profile", firestoreError ?: error)
                emit(defaultProfile())
            }
            .stateIn(
                scope = viewModelScope,
                started = SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS),
                initialValue = defaultProfile()
            )

    val dailyGoalProgress: StateFlow<DailyGoalProgress> =
        combine(applicationsState, userProfile) { appsState, profile ->
            val apps = (appsState as? UiState.Success)?.data.orEmpty()
            NudgeEvaluator.computeDailyGoal(apps, profile.dailyGoalTarget)
        }.stateIn(
            scope = viewModelScope,
            started = SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS),
            initialValue = DailyGoalProgress(completedToday = 0, target = 5, progressFraction = 0f)
        )

    val applicationNudges: StateFlow<List<ApplicationNudge>> =
        applicationsState.map { state ->
            val apps = (state as? UiState.Success)?.data.orEmpty()
            NudgeEvaluator.evaluateApplicationNudges(apps)
        }.stateIn(
            scope = viewModelScope,
            started = SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS),
            initialValue = emptyList()
        )

    val nudgeByAppId: StateFlow<Map<String, ApplicationNudge>> =
        applicationNudges.map { list ->
            list.associateBy { it.application.id }
        }.stateIn(
            scope = viewModelScope,
            started = SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS),
            initialValue = emptyMap()
        )

    val pipelineInsights: StateFlow<PipelineInsights> =
        applicationsState.map { state ->
            val apps = (state as? UiState.Success)?.data.orEmpty()
            NudgeEvaluator.computePipelineInsights(apps)
        }.stateIn(
            scope = viewModelScope,
            started = SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS),
            initialValue = PipelineInsights()
        )

    init {
        viewModelScope.launch {
            repository.ensureUserProfile(
                defaultName = userDisplayName,
                defaultEmail = userEmail
            )
            repository.observeUserProfile(currentUserId)
                .catch { error ->
                    val firestoreError = generateSequence(error) { it.cause }
                        .filterIsInstance<FirebaseFirestoreException>()
                        .firstOrNull()
                    if (firestoreError == null && error is CancellationException) throw error
                    Log.w(TAG, "Failed to sync custom roles", firestoreError ?: error)
                }
                .collect { doc: UserProfileDoc? ->
                    if (doc != null && doc.customRoles.isNotEmpty()) {
                        _searchConfig.update { state ->
                            val mergedExtra = (state.extraRoles + doc.customRoles).distinct()
                            state.copy(extraRoles = mergedExtra)
                        }
                    }
                }
        }
    }

    private fun defaultProfile(): UserProfile = JobNavigatorCatalog.profile.copy(
        name = userDisplayName.ifBlank { JobNavigatorCatalog.profile.name },
        email = userEmail.ifBlank { JobNavigatorCatalog.profile.email }
    )

    fun clearMutationError() {
        _mutationError.value = null
    }

    fun ensurePrimarySourceSelected(sourceId: String) {
        if (JobNavigatorCatalog.primarySources.none { it.id == sourceId }) return
        _searchConfig.update { state ->
            if (sourceId in state.selectedSourceIds) state
            else state.copy(selectedSourceIds = state.selectedSourceIds + sourceId)
        }
    }

    fun toggleSource(sourceId: String) {
        _searchConfig.update { state ->
            val next = if (sourceId in state.selectedSourceIds) {
                state.selectedSourceIds - sourceId
            } else {
                state.selectedSourceIds + sourceId
            }
            state.copy(selectedSourceIds = next)
        }
    }

    fun toggleAllSources() {
        val allIds = JobNavigatorCatalog.primarySources.map { it.id }
        _searchConfig.update { state ->
            val allSelected = state.selectedSourceIds.size == allIds.size
            state.copy(selectedSourceIds = if (allSelected) emptyList() else allIds)
        }
    }

    fun toggleRole(role: String) {
        _searchConfig.update { state ->
            val next = if (role in state.selectedRoles) {
                state.selectedRoles - role
            } else {
                state.selectedRoles + role
            }
            state.copy(selectedRoles = next)
        }
    }

    fun addCustomRole(rawRole: String) {
        val trimmed = rawRole.trim().take(60)
        if (trimmed.isEmpty()) return
        var updatedExtraRoles: List<String> = emptyList()
        _searchConfig.update { state ->
            val nextExtra = if (
                trimmed !in JobNavigatorCatalog.defaultRoles &&
                trimmed !in JobNavigatorCatalog.suggestedRoles &&
                trimmed !in state.extraRoles
            ) {
                (state.extraRoles + trimmed).take(25)
            } else {
                state.extraRoles
            }
            updatedExtraRoles = nextExtra
            val updatedSelected = if (trimmed !in state.selectedRoles) {
                state.selectedRoles + trimmed
            } else {
                state.selectedRoles
            }
            state.copy(
                extraRoles = nextExtra,
                selectedRoles = updatedSelected
            )
        }
        viewModelScope.launch {
            repository.updateCustomRoles(updatedExtraRoles)
        }
    }

    fun selectCity(cityId: String) {
        _searchConfig.update { it.copy(selectedCityId = cityId) }
    }

    fun resetSessionDoneTasks() {
        _doneTaskKeys.value = emptySet()
    }

    fun markTaskOpened(taskKey: String, role: String, sourceName: String, url: String) {
        _doneTaskKeys.update { it + taskKey }
        recordPortalOpened(role = role, sourceName = sourceName, url = url)
        viewModelScope.launch {
            val result = repository.addIfUrlNotTracked(
                role = role,
                source = sourceName,
                url = url
            )
            result.onFailure { err ->
                _mutationError.value = err.localizedMessage ?: "تعذر حفظ البحث في السحابة"
            }
        }
    }

    fun recordPortalOpened(
        role: String,
        sourceName: String,
        url: String,
        isQueueStep: Boolean = false,
        queueAppId: String? = null
    ) {
        _pendingPortalReturn.value = PendingPortalReturn(
            role = role,
            sourceName = sourceName,
            url = url,
            isQueueStep = isQueueStep,
            queueAppId = queueAppId
        )
    }

    fun onAppResumed() {
        val pending = _pendingPortalReturn.value ?: return
        _pendingPortalReturn.value = null
        _activeReturnPrompt.value = pending
    }

    fun dismissReturnPrompt() {
        _activeReturnPrompt.value = null
    }

    fun confirmReturnApplied(prompt: PendingPortalReturn) {
        _activeReturnPrompt.value = null
        if (prompt.isQueueStep && !prompt.queueAppId.isNullOrBlank()) {
            markGuidedItemSubmitted(prompt.queueAppId)
            return
        }
        viewModelScope.launch {
            val apps = (applicationsState.value as? UiState.Success)?.data.orEmpty()
            val matching = apps.firstOrNull { app ->
                (!prompt.queueAppId.isNullOrBlank() && app.id == prompt.queueAppId) ||
                    (prompt.url.isNotBlank() && app.url.trim() == prompt.url.trim())
            }
            val result = if (matching != null && matching.id.isNotBlank()) {
                repository.updateApplicationStatus(matching.id, ApplicationStatus.APPLIED)
            } else {
                repository.addImportedApplication(
                    company = "",
                    role = prompt.role,
                    email = "",
                    phone = "",
                    url = prompt.url,
                    source = prompt.sourceName,
                    initialStatus = ApplicationStatus.APPLIED
                ).map { }
            }
            result.onFailure { err ->
                _mutationError.value = err.localizedMessage ?: "تعذر تأكيد التقديم"
            }
        }
    }

    fun importFromReturnPrompt(prompt: PendingPortalReturn) {
        _activeReturnPrompt.value = null
        openImportSheet(prefillText = prompt.url)
    }

    fun addManualApplication(
        company: String,
        role: String,
        email: String,
        phone: String,
        url: String
    ) {
        if (company.trim().isEmpty()) return
        viewModelScope.launch {
            val result = repository.addManualApplication(
                company = company,
                role = role,
                email = email,
                phone = phone,
                url = url
            )
            result.onFailure { err ->
                _mutationError.value = err.localizedMessage ?: "تعذر حفظ الطلب"
            }
        }
    }

    fun updateApplicationStatus(application: JobApplication, newStatus: ApplicationStatus) {
        if (application.id.isBlank()) return
        viewModelScope.launch {
            val result = repository.updateApplicationStatus(application.id, newStatus)
            result.onFailure { err ->
                _mutationError.value = err.localizedMessage ?: "تعذر تحديث الحالة"
            }
        }
    }

    fun updateApplicationContact(application: JobApplication, email: String, phone: String) {
        if (application.id.isBlank()) return
        val cleanEmail = email.trim()
        val cleanPhone = phone.trim()
        if (cleanEmail == application.email && cleanPhone == application.phone) return
        viewModelScope.launch {
            val result = repository.updateApplicationContact(application.id, cleanEmail, cleanPhone)
            result.onFailure { err ->
                _mutationError.value = err.localizedMessage ?: "تعذر تحديث بيانات التواصل"
            }
        }
    }

    fun updateApplicationNotes(application: JobApplication, notes: String) {
        if (application.id.isBlank()) return
        val cleanNotes = notes.trim().take(1000)
        if (cleanNotes == application.notes) return
        viewModelScope.launch {
            val result = repository.updateApplicationNotes(application.id, cleanNotes)
            result.onFailure { err ->
                _mutationError.value = err.localizedMessage ?: "تعذر حفظ الملاحظات"
            }
        }
    }

    fun queueSearchTask(role: String, sourceName: String, url: String) {
        viewModelScope.launch {
            val existing = (applicationsState.value as? UiState.Success)?.data.orEmpty()
                .firstOrNull { it.url.trim() == url.trim() && it.id.isNotBlank() }
            if (existing != null) {
                enqueueApplication(existing)
                return@launch
            }
            val result = repository.addImportedApplication(
                company = "",
                role = role,
                email = "",
                phone = "",
                url = url,
                source = sourceName,
                notes = "",
                initialStatus = ApplicationStatus.OPENED
            )
            result.onSuccess { docId ->
                enqueueApplication(
                    JobApplication(
                        id = docId,
                        userId = currentUserId,
                        role = role,
                        source = sourceName,
                        company = "",
                        url = url,
                        status = ApplicationStatus.OPENED.key
                    )
                )
            }.onFailure { err ->
                _mutationError.value = err.localizedMessage ?: "تعذر إضافة البحث للطابور"
            }
        }
    }

    fun queueAllSearchTasks(tasks: List<Triple<String, String, String>>) {
        if (tasks.isEmpty()) return
        viewModelScope.launch {
            val existingByUrl = (applicationsState.value as? UiState.Success)?.data.orEmpty()
                .filter { it.url.isNotBlank() && it.id.isNotBlank() }
                .associateBy { it.url.trim() }

            val remainingSlots = (10 - _batchQueue.value.size).coerceAtLeast(0)
            if (remainingSlots == 0) return@launch
            for ((role, sourceName, url) in tasks.take(remainingSlots)) {
                if (_batchQueue.value.size >= 10) break
                val trimmedUrl = url.trim()
                val existing = existingByUrl[trimmedUrl]
                if (existing != null) {
                    enqueueApplication(existing)
                } else {
                    val result = repository.addImportedApplication(
                        company = "",
                        role = role,
                        email = "",
                        phone = "",
                        url = trimmedUrl,
                        source = sourceName,
                        notes = "",
                        initialStatus = ApplicationStatus.OPENED
                    )
                    result.onSuccess { docId ->
                        enqueueApplication(
                            JobApplication(
                                id = docId,
                                userId = currentUserId,
                                role = role,
                                source = sourceName,
                                company = "",
                                url = trimmedUrl,
                                status = ApplicationStatus.OPENED.key
                            )
                        )
                    }.onFailure { err ->
                        _mutationError.value = err.localizedMessage ?: "تعذر إضافة البحث للطابور"
                    }
                }
            }
        }
    }

    fun markContactedIfNeeded(application: JobApplication) {
        val current = application.statusEnum
        if (current == ApplicationStatus.OPENED || current == ApplicationStatus.APPLIED) {
            updateApplicationStatus(application, ApplicationStatus.CONTACTED)
        }
    }

    fun deleteApplication(id: String) {
        if (id.isBlank()) return
        viewModelScope.launch {
            val result = repository.deleteApplication(id)
            result.onFailure { err ->
                _mutationError.value = err.localizedMessage ?: "تعذر حذف الطلب"
            }
        }
    }

    fun saveUserProfile(
        name: String,
        phone: String,
        email: String,
        linkedin: String,
        city: String,
        cvSummary: String,
        dailyGoalTarget: Int,
        recommendationLang: RecommendationLanguage
    ) {
        viewModelScope.launch {
            val result = repository.updateUserProfile(
                name = name,
                phone = phone,
                email = email,
                linkedin = linkedin,
                city = city,
                cvSummary = cvSummary,
                dailyGoalTarget = dailyGoalTarget,
                recommendationLang = recommendationLang.key
            )
            result.onFailure { err ->
                _mutationError.value = err.localizedMessage ?: "تعذر حفظ الملف الشخصي"
            }
        }
    }

    fun setRecommendationLanguage(language: RecommendationLanguage) {
        viewModelScope.launch {
            val result = repository.updateRecommendationLanguage(language.key)
            result.onFailure { err ->
                _mutationError.value = err.localizedMessage ?: "تعذر حفظ لغة التوصيات"
            }
        }
    }

    fun generateSmartCoverLetter(
        role: String,
        company: String,
        tailoredInsights: String? = null
    ) {
        coverLetterJob?.cancel()
        coverLetterJob = viewModelScope.launch {
            _coverLetterAiState.value = AiStreamState.Loading
            try {
                val fullText = jobIntelligence.streamCoverLetter(
                    role = role,
                    company = company,
                    userProfile = userProfile.value,
                    tailoredInsights = tailoredInsights,
                    onStartAttempt = { _coverLetterAiState.value = AiStreamState.Loading },
                    onAccumulatedText = { partial ->
                        _coverLetterAiState.value = AiStreamState.Streaming(partial)
                    }
                )
                if (fullText.isNotBlank()) {
                    _coverLetterAiState.value = AiStreamState.Success(fullText)
                } else {
                    _coverLetterAiState.value = AiStreamState.Error("أعاد النموذج استجابة فارغة.")
                }
            } catch (e: TimeoutCancellationException) {
                Log.e(TAG, "Cover letter generation timed out", e)
                _coverLetterAiState.value = AiStreamState.Error("انتهت مهلة التوليد. يرجى المحاولة مرة أخرى.")
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.e(TAG, "Cover letter generation failed", e)
                _coverLetterAiState.value = AiStreamState.Error(
                    e.localizedMessage ?: "تعذر توليد رسالة التقديم عبر Gemini."
                )
            }
        }
    }

    fun resetCoverLetterAi() {
        coverLetterJob?.cancel()
        _coverLetterAiState.value = AiStreamState.Idle
    }

    fun generateInterviewPrep(role: String, company: String) {
        interviewPrepJob?.cancel()
        interviewPrepJob = viewModelScope.launch {
            _interviewPrepState.value = InterviewPrepState.Loading
            try {
                val result = jobIntelligence.generateInterviewPrep(
                    role = role,
                    company = company,
                    userProfile = userProfile.value
                )
                _interviewPrepState.value = InterviewPrepState.Success(result)
            } catch (e: TimeoutCancellationException) {
                Log.e(TAG, "Interview prep generation timed out", e)
                _interviewPrepState.value = InterviewPrepState.Error("انتهت مهلة تحضير المقابلة. يرجى المحاولة مرة أخرى.")
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.e(TAG, "Interview prep generation failed", e)
                _interviewPrepState.value = InterviewPrepState.Error(
                    e.localizedMessage ?: "تعذر تحضير أسئلة المقابلة."
                )
            }
        }
    }

    fun askCareerCoach(question: String) {
        val cleanQuestion = question.trim()
        if (cleanQuestion.isEmpty()) return
        coachAdviceJob?.cancel()
        coachAdviceJob = viewModelScope.launch {
            _coachAdviceState.value = AiStreamState.Loading
            try {
                val fullText = jobIntelligence.streamCareerAdvice(
                    question = cleanQuestion,
                    userProfile = userProfile.value,
                    onStartAttempt = { _coachAdviceState.value = AiStreamState.Loading },
                    onAccumulatedText = { partial ->
                        _coachAdviceState.value = AiStreamState.Streaming(partial)
                    }
                )
                if (fullText.isNotBlank()) {
                    _coachAdviceState.value = AiStreamState.Success(fullText)
                } else {
                    _coachAdviceState.value = AiStreamState.Error("أعاد المساعد استجابة فارغة.")
                }
            } catch (e: TimeoutCancellationException) {
                Log.e(TAG, "Career coach request timed out", e)
                _coachAdviceState.value = AiStreamState.Error("انتهت مهلة الاستجابة. يرجى المحاولة مرة أخرى.")
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.e(TAG, "Career coach request failed", e)
                _coachAdviceState.value = AiStreamState.Error(
                    e.localizedMessage ?: "تعذر الحصول على رد من المساعد الذكي."
                )
            }
        }
    }

    fun generateOutreachMessage(app: JobApplication, isFollowUp: Boolean = false) {
        val appId = app.id
        if (appId.isBlank()) return
        outreachJobs[appId]?.cancel()
        outreachJobs[appId] = viewModelScope.launch {
            _outreachAiStates.update { it + (appId to AiStreamState.Loading) }
            try {
                val fullText = jobIntelligence.streamOutreachMessage(
                    role = app.role,
                    company = app.company,
                    source = app.source,
                    userProfile = userProfile.value,
                    isFollowUp = isFollowUp,
                    onStartAttempt = {
                        _outreachAiStates.update { it + (appId to AiStreamState.Loading) }
                    },
                    onAccumulatedText = { partial ->
                        _outreachAiStates.update { it + (appId to AiStreamState.Streaming(partial)) }
                    }
                )
                if (fullText.isNotBlank()) {
                    _outreachAiStates.update { it + (appId to AiStreamState.Success(fullText)) }
                } else {
                    _outreachAiStates.update {
                        it + (appId to AiStreamState.Error("أعاد النموذج نصًا فارغًا."))
                    }
                }
            } catch (e: TimeoutCancellationException) {
                Log.e(TAG, "Outreach message generation timed out for $appId", e)
                _outreachAiStates.update {
                    it + (appId to AiStreamState.Error("انتهت مهلة التوليد. يرجى المحاولة مجددًا."))
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.e(TAG, "Outreach message generation failed for $appId", e)
                _outreachAiStates.update {
                    it + (appId to AiStreamState.Error(e.localizedMessage ?: "تعذر صياغة الرسالة الذكية."))
                }
            }
        }
    }

    fun generateSearchRecommendations() {
        searchRecJob?.cancel()
        searchRecJob = viewModelScope.launch {
            _searchRecState.value = SearchRecommendationState.Loading
            try {
                val apps = (applicationsState.value as? UiState.Success)?.data.orEmpty()
                val result = jobIntelligence.generateSearchRecommendations(
                    userProfile = userProfile.value,
                    selectedRoles = searchConfig.value.selectedRoles,
                    selectedCityId = searchConfig.value.selectedCityId,
                    completedToday = dailyGoalProgress.value.completedToday,
                    applications = apps
                )
                _searchRecState.value = SearchRecommendationState.Success(result)
            } catch (e: TimeoutCancellationException) {
                Log.e(TAG, "Search recommendations timed out", e)
                _searchRecState.value = SearchRecommendationState.Error("انتهت مهلة التوصيات. يرجى المحاولة مرة أخرى.")
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.e(TAG, "Search recommendations failed", e)
                _searchRecState.value = SearchRecommendationState.Error(
                    e.localizedMessage ?: "تعذر توليد التوصيات الذكية."
                )
            }
        }
    }

    fun analyzeJobMatch(jobDescription: String, targetRole: String?) {
        val cleanJd = jobDescription.trim()
        if (cleanJd.isEmpty()) return
        jobMatchJob?.cancel()
        jobMatchJob = viewModelScope.launch {
            _jobMatchState.value = JobMatchState.Loading
            try {
                val result = jobIntelligence.analyzeJobMatch(
                    jobDescription = cleanJd,
                    targetRole = targetRole,
                    profile = userProfile.value
                )
                _jobMatchState.value = JobMatchState.Success(result)
            } catch (e: TimeoutCancellationException) {
                Log.e(TAG, "Job match analysis timed out", e)
                _jobMatchState.value = JobMatchState.Error("انتهت مهلة تحليل التوافق. يرجى المحاولة مرة أخرى.")
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.e(TAG, "Job match analysis failed", e)
                _jobMatchState.value = JobMatchState.Error(
                    e.localizedMessage ?: "تعذر تحليل التوافق مع الوظيفة."
                )
            }
        }
    }

    fun analyzePipeline() {
        pipelineCoachJob?.cancel()
        pipelineCoachJob = viewModelScope.launch {
            _pipelineCoachState.value = PipelineCoachState.Loading
            try {
                val apps = (applicationsState.value as? UiState.Success)?.data.orEmpty()
                val result = jobIntelligence.analyzePipeline(
                    userProfile = userProfile.value,
                    applications = apps
                )
                _pipelineCoachState.value = PipelineCoachState.Success(result)
            } catch (e: TimeoutCancellationException) {
                Log.e(TAG, "Pipeline analysis timed out", e)
                _pipelineCoachState.value = PipelineCoachState.Error("انتهت مهلة تحليل الطلبات. يرجى المحاولة مرة أخرى.")
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.e(TAG, "Pipeline analysis failed", e)
                _pipelineCoachState.value = PipelineCoachState.Error(
                    e.localizedMessage ?: "تعذر تحليل مسار الطلبات."
                )
            }
        }
    }

    fun onSharedTextReceived(sharedText: String) {
        val clean = sharedText.trim()
        if (clean.isEmpty()) return
        openImportSheet(prefillText = clean)
        parseImportText(clean)
    }

    fun openImportSheet(prefillText: String = "") {
        _importInputText.value = prefillText
        _jobImportParseState.value = JobImportParseState.Idle
        _showImportSheet.value = true
    }

    fun closeImportSheet() {
        _showImportSheet.value = false
    }

    fun updateImportInputText(text: String) {
        _importInputText.value = text
    }

    fun parseImportText(rawText: String = _importInputText.value) {
        val clean = rawText.trim()
        if (clean.isEmpty()) return
        jobImportJob?.cancel()
        jobImportJob = viewModelScope.launch {
            _jobImportParseState.value = JobImportParseState.Loading
            try {
                val parsed = jobIntelligence.parseSharedJob(
                    rawText = clean,
                    profile = userProfile.value
                )
                _jobImportParseState.value = JobImportParseState.Success(parsed)
            } catch (e: TimeoutCancellationException) {
                Log.e(TAG, "Job import parsing timed out", e)
                _jobImportParseState.value = JobImportParseState.Error("انتهت مهلة استخراج بيانات الوظيفة.")
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.e(TAG, "Job import parsing failed", e)
                _jobImportParseState.value = JobImportParseState.Error(
                    e.localizedMessage ?: "تعذر استخراج بيانات الوظيفة."
                )
            }
        }
    }

    fun saveImportedJob(
        role: String,
        company: String,
        email: String,
        phone: String,
        url: String,
        notes: String,
        addToQueue: Boolean
    ) {
        val cleanRole = role.trim().ifBlank { "Sales Specialist" }
        val cleanCompany = company.trim()
        val cleanUrl = url.trim()
        val cleanEmail = email.trim()
        val cleanPhone = phone.trim()
        val cleanNotes = notes.trim()
        val sourceLabel = inferSourceFromUrl(cleanUrl)
        val initialStatus = if (addToQueue) ApplicationStatus.OPENED else ApplicationStatus.APPLIED

        viewModelScope.launch {
            val result = repository.addImportedApplication(
                company = cleanCompany,
                role = cleanRole,
                email = cleanEmail,
                phone = cleanPhone,
                url = cleanUrl,
                source = sourceLabel,
                notes = cleanNotes,
                initialStatus = initialStatus
            )
            result.onSuccess { docId ->
                _showImportSheet.value = false
                if (addToQueue) {
                    val queuedApp = JobApplication(
                        id = docId,
                        userId = currentUserId,
                        role = cleanRole,
                        source = sourceLabel,
                        company = cleanCompany,
                        url = cleanUrl,
                        email = cleanEmail,
                        phone = cleanPhone,
                        status = initialStatus.key,
                        notes = cleanNotes
                    )
                    enqueueApplication(queuedApp)
                    _showBatchQueueSheet.value = true
                }
            }.onFailure { err ->
                _mutationError.value = err.localizedMessage ?: "تعذر حفظ الوظيفة المستوردة"
            }
        }
    }

    fun fetchLiveSaudiJobs() {
        liveFeedJob?.cancel()
        liveFeedJob = viewModelScope.launch {
            _liveJobFeedState.value = LiveJobFeedState.Loading
            val fetched = jobSearchClient.fetchSaudiJobs(
                roles = searchConfig.value.selectedRoles,
                cityId = searchConfig.value.selectedCityId
            )
            _liveJobFeedState.value = if (fetched is LiveJobFeedState.Success) {
                LiveJobFeedState.Success(withoutTrackedJobs(fetched.jobs))
            } else {
                fetched
            }
        }
    }

    /** Applied once per search, so results do not move while the user reads them. */
    private suspend fun withoutTrackedJobs(jobs: List<LiveJobListing>): List<LiveJobListing> {
        fun key(company: String, title: String) =
            if (company == JobSearchClient.UNNAMED_COMPANY) "" else JobScreening.duplicateKey(company, title)

        // Right after launch the saved applications may still be loading.
        val saved = withTimeoutOrNull(APPLICATIONS_WAIT_MILLIS) {
            applicationsState.first { it !is UiState.Loading }
        }
        val tracked = (saved as? UiState.Success)?.data.orEmpty()
        val urls = tracked.map { it.url.trim().trimEnd('/') }.filter { it.isNotEmpty() }.toSet()
        val keys = tracked.map { key(it.company, it.role) }.filter { it.isNotEmpty() }.toSet()
        return jobs.filterNot { job ->
            job.applyUrl.trim().trimEnd('/') in urls || key(job.company, job.title) in keys
        }
    }

    fun saveLiveJob(listing: LiveJobListing, addToQueue: Boolean) {
        viewModelScope.launch {
            val initialStatus = if (addToQueue) ApplicationStatus.OPENED else ApplicationStatus.APPLIED
            val result = repository.addImportedApplication(
                company = listing.company,
                role = listing.title,
                email = listing.employerEmail,
                phone = "",
                url = listing.applyUrl,
                source = "JSearch مباشر",
                notes = listing.descriptionSnippet,
                initialStatus = initialStatus
            )
            result.onSuccess { docId ->
                if (addToQueue) {
                    val app = JobApplication(
                        id = docId,
                        userId = currentUserId,
                        role = listing.title,
                        source = "JSearch مباشر",
                        company = listing.company,
                        url = listing.applyUrl,
                        email = listing.employerEmail,
                        phone = "",
                        status = initialStatus.key,
                        notes = listing.descriptionSnippet
                    )
                    enqueueApplication(app)
                    _showBatchQueueSheet.value = true
                }
            }.onFailure { err ->
                _mutationError.value = err.localizedMessage ?: "تعذر حفظ الوظيفة"
            }
        }
    }

    fun openBatchQueueSheet() {
        _showBatchQueueSheet.value = true
    }

    fun closeBatchQueueSheet() {
        _showBatchQueueSheet.value = false
    }

    fun enqueueApplication(app: JobApplication) {
        if (app.id.isBlank()) return
        _batchQueue.update { current ->
            if (current.any { it.application.id == app.id }) current
            else current + BatchQueueItem(application = app)
        }
    }

    fun enqueueAllOpened() {
        val apps = (applicationsState.value as? UiState.Success)?.data.orEmpty()
        val openedApps = apps.filter { it.statusEnum == ApplicationStatus.OPENED && it.id.isNotBlank() }
        _batchQueue.update { current ->
            val existingIds = current.map { it.application.id }.toSet()
            val additions = openedApps
                .filter { it.id !in existingIds }
                .take((10 - current.size).coerceAtLeast(0))
                .map { BatchQueueItem(application = it) }
            current + additions
        }
    }

    fun removeFromQueue(appId: String) {
        _batchQueue.update { current -> current.filterNot { it.application.id == appId } }
        if (_activeGuidedQueueAppId.value == appId) {
            _activeGuidedQueueAppId.value = null
        }
    }

    fun prepareBatchApplyQueue() {
        if (_batchQueue.value.isEmpty()) return
        batchPrepJob?.cancel()
        batchPrepJob = viewModelScope.launch {
            _isPreparingBatch.value = true
            try {
                val snapshot = _batchQueue.value
                for (item in snapshot) {
                    val app = item.application
                    if (item.status == QueueItemStatus.READY || item.status == QueueItemStatus.SUBMITTED) {
                        continue
                    }
                    _batchQueue.update { list ->
                        list.map {
                            if (it.application.id == app.id) {
                                it.copy(status = QueueItemStatus.PREPARING, error = null)
                            } else it
                        }
                    }
                    try {
                        val letter = jobIntelligence.streamCoverLetter(
                            role = app.role,
                            company = app.company.ifBlank { null },
                            userProfile = userProfile.value,
                            tailoredInsights = app.notes.takeIf { it.isNotBlank() },
                            onStartAttempt = {},
                            onAccumulatedText = {}
                        )
                        val cleanLetter = letter.ifBlank {
                            JobNavigatorCatalog.coverLetter(
                                role = app.role,
                                company = app.company.ifBlank { null },
                                userProfile = userProfile.value
                            )
                        }
                        _batchQueue.update { list ->
                            list.map {
                                if (it.application.id == app.id) {
                                    it.copy(
                                        tailoredLetter = cleanLetter,
                                        status = QueueItemStatus.READY,
                                        error = null
                                    )
                                } else it
                            }
                        }
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        Log.w(TAG, "Batch letter generation failed for ${app.id}", e)
                        _batchQueue.update { list ->
                            list.map {
                                if (it.application.id == app.id) {
                                    it.copy(
                                        status = QueueItemStatus.PENDING_AI,
                                        error = e.localizedMessage ?: "تعذر التوليد"
                                    )
                                } else it
                            }
                        }
                    }
                }
                if (_activeGuidedQueueAppId.value == null) {
                    _activeGuidedQueueAppId.value = _batchQueue.value
                        .firstOrNull { it.status == QueueItemStatus.READY || it.status == QueueItemStatus.PENDING_AI }
                        ?.application?.id
                }
            } finally {
                _isPreparingBatch.value = false
            }
        }
    }

    fun startGuidedStepFor(appId: String) {
        _activeGuidedQueueAppId.value = appId
    }

    fun startNextGuidedStep() {
        val next = _batchQueue.value.firstOrNull {
            it.status == QueueItemStatus.READY || it.status == QueueItemStatus.PENDING_AI
        }
        _activeGuidedQueueAppId.value = next?.application?.id
    }

    fun markGuidedItemSubmitted(appId: String) {
        _batchQueue.update { list ->
            list.map {
                if (it.application.id == appId) it.copy(status = QueueItemStatus.SUBMITTED) else it
            }
        }
        viewModelScope.launch {
            val result = repository.updateApplicationStatus(appId, ApplicationStatus.APPLIED)
            result.onFailure { err ->
                _mutationError.value = err.localizedMessage ?: "تعذر تحديث حالة الطلب"
            }
        }
        val next = _batchQueue.value.firstOrNull {
            it.application.id != appId &&
                (it.status == QueueItemStatus.READY || it.status == QueueItemStatus.PENDING_AI)
        }
        _activeGuidedQueueAppId.value = next?.application?.id
    }

    fun skipGuidedItem(appId: String) {
        _batchQueue.update { list ->
            list.map {
                if (it.application.id == appId) it.copy(status = QueueItemStatus.SKIPPED) else it
            }
        }
        val next = _batchQueue.value.firstOrNull {
            it.application.id != appId &&
                (it.status == QueueItemStatus.READY || it.status == QueueItemStatus.PENDING_AI)
        }
        _activeGuidedQueueAppId.value = next?.application?.id
    }

    private fun inferSourceFromUrl(url: String): String {
        val lower = url.lowercase()
        return when {
            "indeed" in lower -> "Indeed"
            "linkedin" in lower -> "LinkedIn"
            "bayt" in lower -> "Bayt"
            "gulftalent" in lower -> "GulfTalent"
            "naukrigulf" in lower -> "Naukri Gulf"
            "naukri" in lower -> "Naukri"
            "jadarat" in lower -> "جدارات"
            else -> "استيراد ذكي"
        }
    }

    private companion object {
        const val TAG = "MainViewModel"
        const val STOP_TIMEOUT_MILLIS = 5000L
        const val APPLICATIONS_WAIT_MILLIS = 5_000L
    }
}
