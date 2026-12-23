package com.example.ui

import com.example.ai.JobIntelligenceRouter
import com.example.data.ApplicationStatus
import com.example.data.FirestoreRepository
import com.example.data.JobApplication
import com.example.data.JobSearchClient
import com.example.data.LiveJobFeedState
import com.example.data.LiveJobListing
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class MainViewModelTest {
    private val dispatcher = UnconfinedTestDispatcher()
    private val applications = MutableStateFlow<List<JobApplication>>(emptyList())
    private val repository = mockk<FirestoreRepository>()
    private val search = mockk<JobSearchClient>()

    @Before
    fun setUp() {
        Dispatchers.setMain(dispatcher)
        every { repository.observeApplications("user-1") } returns applications
        every { repository.observeUserProfile("user-1") } returns flowOf(null)
        coEvery { repository.ensureUserProfile(any(), any()) } returns Result.success(Unit)
        coEvery { repository.updateCustomRoles(any()) } returns Result.success(Unit)
    }

    @After
    fun tearDown() = Dispatchers.resetMain()

    private fun TestScope.viewModel() = MainViewModel(
        repository = repository,
        currentUserId = "user-1",
        userDisplayName = "Test User",
        userEmail = "test@example.com",
        jobIntelligence = mockk<JobIntelligenceRouter>(),
        jobSearchClient = search
    ).also { model -> backgroundScope.launch(dispatcher) { model.applicationsState.collect {} } }

    private fun listing(id: String, company: String, title: String) = LiveJobListing(
        jobId = id,
        title = title,
        company = company,
        city = "Riyadh",
        applyUrl = "https://example.com/jobs/$id",
        employerEmail = "",
        descriptionSnippet = "",
        postedAt = ""
    )

    private val tracked = JobApplication(
        id = "a1",
        userId = "user-1",
        role = "Sales Manager",
        company = "Example Inc",
        url = "https://example.com/jobs/tracked",
        status = ApplicationStatus.APPLIED.key
    )

    @Test
    fun liveFeedHidesJobsAlreadyTracked() = runTest(dispatcher) {
        applications.value = listOf(tracked)
        val fresh = listing("fresh", "Example Inc", "Account Executive")
        coEvery { search.fetchSaudiJobs(any(), any()) } returns LiveJobFeedState.Success(
            listOf(
                listing("tracked", "Renamed Employer", "Renamed title"),
                listing("other", "EXAMPLE, INC.", "Sales-Manager"),
                fresh
            )
        )
        val model = viewModel()
        model.fetchLiveSaudiJobs()
        assertEquals(LiveJobFeedState.Success(listOf(fresh)), model.liveJobFeedState.value)
    }

    @Test
    fun liveFeedWaitsForApplicationsStillLoading() = runTest(dispatcher) {
        val loading = MutableSharedFlow<List<JobApplication>>()
        every { repository.observeApplications("user-1") } returns loading
        coEvery { search.fetchSaudiJobs(any(), any()) } returns
            LiveJobFeedState.Success(listOf(listing("tracked", "Any", "Any")))
        val model = viewModel()
        model.fetchLiveSaudiJobs()
        assertEquals(LiveJobFeedState.Loading, model.liveJobFeedState.value)
        loading.emit(listOf(tracked))
        assertEquals(LiveJobFeedState.Success(emptyList()), model.liveJobFeedState.value)
    }

    @Test
    fun liveFeedKeepsJobsFromUnnamedEmployers() = runTest(dispatcher) {
        applications.value = listOf(tracked.copy(company = JobSearchClient.UNNAMED_COMPANY))
        val unnamed = listing("new", JobSearchClient.UNNAMED_COMPANY, "Sales Manager")
        coEvery { search.fetchSaudiJobs(any(), any()) } returns LiveJobFeedState.Success(listOf(unnamed))
        val model = viewModel()
        model.fetchLiveSaudiJobs()
        assertEquals(LiveJobFeedState.Success(listOf(unnamed)), model.liveJobFeedState.value)
    }

    @Test
    fun newSearchReplacesOneStillLoading() = runTest(dispatcher) {
        val slow = CompletableDeferred<LiveJobFeedState>()
        coEvery { search.fetchSaudiJobs(any(), any()) } coAnswers { slow.await() } andThen
            LiveJobFeedState.MissingApiKey
        val model = viewModel()
        model.fetchLiveSaudiJobs()
        assertEquals(LiveJobFeedState.Loading, model.liveJobFeedState.value)
        model.fetchLiveSaudiJobs()
        slow.complete(LiveJobFeedState.Error("late"))
        assertEquals(LiveJobFeedState.MissingApiKey, model.liveJobFeedState.value)
    }

    @Test
    fun failedStatusChangeIsReportedAndCanBeDismissed() = runTest(dispatcher) {
        coEvery { repository.updateApplicationStatus("a1", ApplicationStatus.OFFER) } returns
            Result.failure(IllegalStateException("offline"))
        val model = viewModel()
        model.updateApplicationStatus(tracked, ApplicationStatus.OFFER)
        assertEquals("offline", model.mutationError.value)
        model.clearMutationError()
        assertNull(model.mutationError.value)
    }

    @Test
    fun returningFromAPortalMarksTheTrackedJobOnlyAfterConfirmation() = runTest(dispatcher) {
        applications.value = listOf(tracked)
        coEvery { repository.updateApplicationStatus(any(), any()) } returns Result.success(Unit)
        val model = viewModel()
        model.recordPortalOpened("Sales Manager", "Indeed", tracked.url)
        model.onAppResumed()
        val prompt = checkNotNull(model.activeReturnPrompt.value)
        coVerify(exactly = 0) { repository.updateApplicationStatus(any(), any()) }

        model.confirmReturnApplied(prompt)
        coVerify(exactly = 1) { repository.updateApplicationStatus("a1", ApplicationStatus.APPLIED) }
        assertNull(model.activeReturnPrompt.value)
    }

    @Test
    fun unchangedOrUnsavedApplicationsAreNotWritten() = runTest(dispatcher) {
        val model = viewModel()
        model.updateApplicationNotes(tracked, "  ")
        model.updateApplicationContact(tracked, " ", "")
        model.updateApplicationStatus(tracked.copy(id = ""), ApplicationStatus.OFFER)
        coVerify(exactly = 0) { repository.updateApplicationNotes(any(), any()) }
        coVerify(exactly = 0) { repository.updateApplicationContact(any(), any(), any()) }
        coVerify(exactly = 0) { repository.updateApplicationStatus(any(), any()) }
    }

    @Test
    fun customRoleIsTrimmedSelectedAndSaved() = runTest(dispatcher) {
        val model = viewModel()
        model.addCustomRole("  Trade Marketing Lead  ")
        model.addCustomRole("   ")
        assertTrue("Trade Marketing Lead" in model.searchConfig.value.selectedRoles)
        coVerify(exactly = 1) { repository.updateCustomRoles(listOf("Trade Marketing Lead")) }
    }
}
