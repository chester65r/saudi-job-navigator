package com.example

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.WorkHistory
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.WorkHistory
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.credentials.CredentialManager
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.ViewModelProvider.AndroidViewModelFactory.Companion.APPLICATION_KEY
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.example.ai.configureAppCheck
import com.example.ai.FoundryJobCoach
import com.example.ai.FoundrySettingsStore
import com.example.ai.GeminiJobCoach
import com.example.ai.JobIntelligenceRouter
import com.example.auth.authStateFlow
import com.example.auth.firebaseConfigIssue
import com.example.auth.signOut
import com.example.data.FirestoreRepository
import com.example.data.JobSearchClient
import com.example.domain.JobNavigatorCatalog
import com.example.ui.ExternalActions
import com.example.ui.MainViewModel
import com.example.ui.UiState
import com.example.ui.components.BatchApplyQueueSheet
import com.example.ui.components.PortalReturnDialog
import com.example.ui.components.SmartJobImportSheet
import com.example.ui.screens.AiSettingsScreen
import com.example.ui.screens.ApplicationsScreen
import com.example.ui.screens.AuthScreen
import com.example.ui.screens.ProfileScreen
import com.example.ui.screens.ResultsScreen
import com.example.ui.screens.StartScreen
import com.example.ui.theme.DawamTheme
import com.google.firebase.Firebase
import com.google.firebase.auth.auth
import com.google.firebase.firestore.FirebaseFirestore
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

private const val ROUTE_START = "start"
private const val ROUTE_RESULTS = "results"
private const val ROUTE_APPLICATIONS = "applications"
private const val ROUTE_PROFILE = "profile"
private const val ROUTE_AI_SETTINGS = "ai_settings"

private data class NavTab(
    val route: String,
    val labelRes: Int,
    val selectedIcon: ImageVector,
    val unselectedIcon: ImageVector,
    val testTag: String
)

private val NAV_TABS = listOf(
    NavTab(
        route = ROUTE_START,
        labelRes = R.string.nav_search,
        selectedIcon = Icons.Filled.Search,
        unselectedIcon = Icons.Outlined.Search,
        testTag = "nav_tab_search"
    ),
    NavTab(
        route = ROUTE_APPLICATIONS,
        labelRes = R.string.nav_applications,
        selectedIcon = Icons.Filled.WorkHistory,
        unselectedIcon = Icons.Outlined.WorkHistory,
        testTag = "nav_tab_applications"
    ),
    NavTab(
        route = ROUTE_PROFILE,
        labelRes = R.string.nav_profile,
        selectedIcon = Icons.Filled.Person,
        unselectedIcon = Icons.Outlined.Person,
        testTag = "nav_tab_profile"
    ),
    NavTab(
        route = ROUTE_AI_SETTINGS,
        labelRes = R.string.nav_ai_settings,
        selectedIcon = Icons.Filled.Settings,
        unselectedIcon = Icons.Outlined.Settings,
        testTag = "nav_tab_ai_settings"
    )
)

class MainActivity : ComponentActivity() {
    private val sharedJobText = MutableStateFlow<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        configureAppCheck(this)
        extractSharedText(intent)
        enableEdgeToEdge()

        setContent {
            DawamTheme {
                CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
                    AppContent(
                        pendingSharedText = sharedJobText.asStateFlow(),
                        onConsumeSharedText = { sharedJobText.value = null }
                    )
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        extractSharedText(intent)
    }

    private fun extractSharedText(intent: Intent?) {
        if (intent?.action != Intent.ACTION_SEND) return
        val type = intent.type.orEmpty()
        if (!type.startsWith("text/")) return
        val subject = intent.getStringExtra(Intent.EXTRA_SUBJECT).orEmpty().trim()
        val extraText = intent.getStringExtra(Intent.EXTRA_TEXT).orEmpty().trim()
        val combined = listOf(subject, extraText).filter { it.isNotEmpty() }.joinToString("\n")
        if (combined.isNotEmpty()) {
            sharedJobText.value = combined.take(20_000)
        }
    }
}

@Composable
private fun AppContent(
    pendingSharedText: StateFlow<String?>,
    onConsumeSharedText: () -> Unit
) {
    val context = LocalContext.current
    val configIssue = remember(context) { firebaseConfigIssue(context) }
    val auth = Firebase.auth
    val currentUser by auth.authStateFlow().collectAsStateWithLifecycle(initialValue = auth.currentUser)
    val user = currentUser
    val previousUserId = remember { mutableStateOf<String?>(user?.uid) }
    val accountChanging = previousUserId.value != user?.uid
    LaunchedEffect(user?.uid) {
        val previous = previousUserId.value
        if (previous != user?.uid) {
            // Text shared under one account must not appear after sign-out, during
            // a direct switch, or when signing in after a signed-out share.
            // Initial delivery while already signed in is preserved.
            onConsumeSharedText()
        }
        previousUserId.value = user?.uid
    }

    if (configIssue != null || user == null) {
        // Never open a private workspace with placeholder or incomplete Firebase
        // configuration, even if an old SDK session is still cached on device.
        AuthScreen(onAuthSuccess = {})
    } else if (accountChanging) {
        // Do not compose the new account's ViewModel with the previous account's
        // still-unconsumed shared text while the clearing effect is pending.
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            CircularProgressIndicator()
        }
    } else {
        val uid = user.uid
        key(uid) {
            val viewModel: MainViewModel = viewModel(
                key = uid,
                factory = viewModelFactory {
                    initializer {
                        val app = checkNotNull(this[APPLICATION_KEY]) {
                            "APPLICATION_KEY missing from CreationExtras"
                        }
                        val databaseId = app.getString(R.string.firestore_database_id)
                        val db = FirebaseFirestore.getInstance(databaseId)
                        val aiSettings = FoundrySettingsStore(app, uid)
                        MainViewModel(
                            repository = FirestoreRepository(db),
                            jobSearchClient = JobSearchClient { aiSettings.readJSearchApiKey() },
                            currentUserId = uid,
                            userDisplayName = user.displayName.orEmpty(),
                            userEmail = user.email.orEmpty(),
                            jobIntelligence = JobIntelligenceRouter(
                                GeminiJobCoach(),
                                FoundryJobCoach(aiSettings),
                                aiSettings
                            )
                        )
                    }
                }
            )
            DawamApp(
                viewModel = viewModel,
                currentUserId = uid,
                pendingSharedText = pendingSharedText,
                onConsumeSharedText = onConsumeSharedText
            )
        }
    }
}

@Composable
private fun DawamApp(
    viewModel: MainViewModel,
    currentUserId: String,
    pendingSharedText: StateFlow<String?>,
    onConsumeSharedText: () -> Unit
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val scope = rememberCoroutineScope()
    val credentialManager = remember(context) { CredentialManager.create(context) }

    val navController = rememberNavController()
    val backStackEntry by navController.currentBackStackEntryAsState()
    val currentRoute = backStackEntry?.destination?.route

    val searchConfig by viewModel.searchConfig.collectAsStateWithLifecycle()
    val doneTaskKeys by viewModel.doneTaskKeys.collectAsStateWithLifecycle()
    val applicationsState by viewModel.applicationsState.collectAsStateWithLifecycle()
    val userProfile by viewModel.userProfile.collectAsStateWithLifecycle()
    val mutationError by viewModel.mutationError.collectAsStateWithLifecycle()
    val coverLetterAiState by viewModel.coverLetterAiState.collectAsStateWithLifecycle()
    val interviewPrepState by viewModel.interviewPrepState.collectAsStateWithLifecycle()
    val coachAdviceState by viewModel.coachAdviceState.collectAsStateWithLifecycle()
    val outreachAiStates by viewModel.outreachAiStates.collectAsStateWithLifecycle()
    val dailyGoalProgress by viewModel.dailyGoalProgress.collectAsStateWithLifecycle()
    val applicationNudges by viewModel.applicationNudges.collectAsStateWithLifecycle()
    val nudgeByAppId by viewModel.nudgeByAppId.collectAsStateWithLifecycle()
    val pipelineInsights by viewModel.pipelineInsights.collectAsStateWithLifecycle()
    val searchRecState by viewModel.searchRecState.collectAsStateWithLifecycle()
    val jobMatchState by viewModel.jobMatchState.collectAsStateWithLifecycle()
    val pipelineCoachState by viewModel.pipelineCoachState.collectAsStateWithLifecycle()
    val activeReturnPrompt by viewModel.activeReturnPrompt.collectAsStateWithLifecycle()
    val showImportSheet by viewModel.showImportSheet.collectAsStateWithLifecycle()
    val importInputText by viewModel.importInputText.collectAsStateWithLifecycle()
    val jobImportParseState by viewModel.jobImportParseState.collectAsStateWithLifecycle()
    val liveJobFeedState by viewModel.liveJobFeedState.collectAsStateWithLifecycle()
    val batchQueue by viewModel.batchQueue.collectAsStateWithLifecycle()
    val showBatchQueueSheet by viewModel.showBatchQueueSheet.collectAsStateWithLifecycle()
    val isPreparingBatch by viewModel.isPreparingBatch.collectAsStateWithLifecycle()
    val activeGuidedQueueAppId by viewModel.activeGuidedQueueAppId.collectAsStateWithLifecycle()
    val incomingSharedText by pendingSharedText.collectAsStateWithLifecycle()

    val snackbarHostState = remember { SnackbarHostState() }

    LaunchedEffect(incomingSharedText) {
        val shared = incomingSharedText
        if (!shared.isNullOrBlank()) {
            viewModel.onSharedTextReceived(shared)
            onConsumeSharedText()
        }
    }

    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                viewModel.onAppResumed()
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    LaunchedEffect(mutationError) {
        val msg = mutationError
        if (msg != null) {
            snackbarHostState.showSnackbar(msg)
            viewModel.clearMutationError()
        }
    }

    val trackedApplications = (applicationsState as? UiState.Success)?.data.orEmpty()
    val applicationsCount = trackedApplications.size
    val queuedAppIds = remember(batchQueue) { batchQueue.map { it.application.id }.toSet() }

    fun navigateToTab(route: String) {
        navController.navigate(route) {
            popUpTo(navController.graph.findStartDestination().id) {
                saveState = true
            }
            launchSingleTop = true
            restoreState = true
        }
    }

    BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
        val useRail = maxWidth >= 720.dp

        Scaffold(
            contentWindowInsets = WindowInsets.safeDrawing,
            containerColor = MaterialTheme.colorScheme.background,
            snackbarHost = { SnackbarHost(hostState = snackbarHostState) },
            bottomBar = {
                if (!useRail) {
                    NavigationBar(
                        windowInsets = WindowInsets.navigationBars,
                        containerColor = MaterialTheme.colorScheme.surface
                    ) {
                        NAV_TABS.forEach { tab ->
                            val selected = currentRoute == tab.route ||
                                (tab.route == ROUTE_START && currentRoute == ROUTE_RESULTS)
                            NavigationBarItem(
                                selected = selected,
                                onClick = { navigateToTab(tab.route) },
                                modifier = Modifier.testTag(tab.testTag),
                                icon = {
                                    TabIcon(
                                        tab = tab,
                                        selected = selected,
                                        applicationsCount = applicationsCount
                                    )
                                },
                                label = { Text(stringResource(tab.labelRes)) },
                                colors = NavigationBarItemDefaults.colors(
                                    selectedIconColor = MaterialTheme.colorScheme.primary,
                                    selectedTextColor = MaterialTheme.colorScheme.primary,
                                    indicatorColor = MaterialTheme.colorScheme.secondary
                                )
                            )
                        }
                    }
                }
            }
        ) { innerPadding ->
            Row(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding)
            ) {
                if (useRail) {
                    NavigationRail(
                        containerColor = MaterialTheme.colorScheme.surface
                    ) {
                        NAV_TABS.forEach { tab ->
                            val selected = currentRoute == tab.route ||
                                (tab.route == ROUTE_START && currentRoute == ROUTE_RESULTS)
                            NavigationRailItem(
                                selected = selected,
                                onClick = { navigateToTab(tab.route) },
                                modifier = Modifier.testTag(tab.testTag),
                                icon = {
                                    TabIcon(
                                        tab = tab,
                                        selected = selected,
                                        applicationsCount = applicationsCount
                                    )
                                },
                                label = { Text(stringResource(tab.labelRes)) }
                            )
                        }
                    }
                }

                Box(
                    modifier = Modifier.fillMaxSize(),
                    contentAlignment = Alignment.TopCenter
                ) {
                    NavHost(
                        navController = navController,
                        startDestination = ROUTE_START,
                        modifier = Modifier
                            .fillMaxSize()
                            .widthIn(max = 680.dp)
                    ) {
                        composable(ROUTE_START) {
                            StartScreen(
                                state = searchConfig,
                                userName = userProfile.name,
                                queueCount = batchQueue.size,
                                dailyGoal = dailyGoalProgress,
                                pipelineInsights = pipelineInsights,
                                recommendationLang = userProfile.recommendationLang,
                                searchRecState = searchRecState,
                                onSelectLanguage = viewModel::setRecommendationLanguage,
                                onGenerateRecommendations = viewModel::generateSearchRecommendations,
                                onOpenImportSheet = { viewModel.openImportSheet() },
                                onOpenBatchQueue = viewModel::openBatchQueueSheet,
                                onToggleSource = viewModel::toggleSource,
                                onEnsurePrimarySourceSelected = viewModel::ensurePrimarySourceSelected,
                                onToggleAllSources = viewModel::toggleAllSources,
                                onToggleRole = viewModel::toggleRole,
                                onAddCustomRole = viewModel::addCustomRole,
                                onSelectCity = viewModel::selectCity,
                                onStartSearch = {
                                    viewModel.resetSessionDoneTasks()
                                    navController.navigate(ROUTE_RESULTS)
                                }
                            )
                        }

                        composable(ROUTE_RESULTS) {
                            ResultsScreen(
                                config = searchConfig,
                                userProfile = userProfile,
                                doneTaskKeys = doneTaskKeys,
                                liveJobFeedState = liveJobFeedState,
                                queueCount = batchQueue.size,
                                onFetchLiveJobs = viewModel::fetchLiveSaudiJobs,
                                onSaveLiveJob = viewModel::saveLiveJob,
                                onOpenImportSheet = { viewModel.openImportSheet() },
                                onOpenBatchQueue = viewModel::openBatchQueueSheet,
                                onQueueTask = viewModel::queueSearchTask,
                                onQueueAllTasks = viewModel::queueAllSearchTasks,
                                onRecordPortalOpened = { role, source, url ->
                                    viewModel.recordPortalOpened(role, source, url)
                                },
                                onBackToStart = { navController.popBackStack() },
                                onGoToApplications = { navigateToTab(ROUTE_APPLICATIONS) },
                                onTaskOpened = viewModel::markTaskOpened
                            )
                        }

                        composable(ROUTE_APPLICATIONS) {
                            ApplicationsScreen(
                                applicationsState = applicationsState,
                                userProfile = userProfile,
                                outreachAiStates = outreachAiStates,
                                nudges = applicationNudges,
                                nudgeByAppId = nudgeByAppId,
                                pipelineInsights = pipelineInsights,
                                pipelineCoachState = pipelineCoachState,
                                queuedAppIds = queuedAppIds,
                                queueCount = batchQueue.size,
                                onOpenImportSheet = { viewModel.openImportSheet() },
                                onOpenBatchQueue = viewModel::openBatchQueueSheet,
                                onEnqueueApp = { app ->
                                    viewModel.enqueueApplication(app)
                                },
                                onOpenListingInAppBrowser = { app ->
                                    val letter = JobNavigatorCatalog.coverLetter(
                                        role = app.role,
                                        company = app.company.ifBlank { null },
                                        userProfile = userProfile
                                    )
                                    viewModel.recordPortalOpened(
                                        role = app.role,
                                        sourceName = app.company.ifBlank { app.source },
                                        url = app.url,
                                        queueAppId = app.id
                                    )
                                    ExternalActions.openInAppBrowser(
                                        context = context,
                                        url = app.url,
                                        coverLetterToAttach = letter,
                                        userProfile = userProfile
                                    )
                                },
                                onAnalyzePipeline = viewModel::analyzePipeline,
                                onLaunchInterviewPrepForApp = { app ->
                                    viewModel.generateInterviewPrep(app.role, app.company)
                                    navigateToTab(ROUTE_PROFILE)
                                },
                                onGenerateOutreach = viewModel::generateOutreachMessage,
                                onAddManual = viewModel::addManualApplication,
                                onUpdateStatus = viewModel::updateApplicationStatus,
                                onUpdateContact = viewModel::updateApplicationContact,
                                onUpdateNotes = viewModel::updateApplicationNotes,
                                onMarkContacted = viewModel::markContactedIfNeeded,
                                onDelete = viewModel::deleteApplication,
                                onStartSearching = { navigateToTab(ROUTE_START) }
                            )
                        }

                        composable(ROUTE_AI_SETTINGS) {
                            val store = remember(context, currentUserId) {
                                FoundrySettingsStore(context, currentUserId)
                            }
                            AiSettingsScreen(store = store)
                        }

                        composable(ROUTE_PROFILE) {
                            ProfileScreen(
                                userProfile = userProfile,
                                selectedRoles = searchConfig.selectedRoles,
                                trackedApplications = trackedApplications,
                                coverLetterAiState = coverLetterAiState,
                                interviewPrepState = interviewPrepState,
                                coachAdviceState = coachAdviceState,
                                jobMatchState = jobMatchState,
                                onGenerateSmartLetter = viewModel::generateSmartCoverLetter,
                                onGenerateInterviewPrep = viewModel::generateInterviewPrep,
                                onAskCareerCoach = viewModel::askCareerCoach,
                                onAnalyzeJobMatch = viewModel::analyzeJobMatch,
                                onAddSuggestedRole = viewModel::addCustomRole,
                                onSelectLanguage = viewModel::setRecommendationLanguage,
                                onSaveProfile = viewModel::saveUserProfile,
                                onSignOut = {
                                    signOut(
                                        credentialManager = credentialManager,
                                        scope = scope
                                    )
                                }
                            )
                        }
                    }
                }
            }
        }

        val returnPrompt = activeReturnPrompt
        if (returnPrompt != null) {
            PortalReturnDialog(
                prompt = returnPrompt,
                onConfirmApplied = { viewModel.confirmReturnApplied(returnPrompt) },
                onImportJob = { viewModel.importFromReturnPrompt(returnPrompt) },
                onDismiss = viewModel::dismissReturnPrompt
            )
        }

        if (showImportSheet) {
            SmartJobImportSheet(
                rawInputText = importInputText,
                parseState = jobImportParseState,
                onRawInputChange = viewModel::updateImportInputText,
                onParseWithAi = { viewModel.parseImportText() },
                onSaveJob = { role, company, email, phone, url, notes, addToQueue ->
                    viewModel.saveImportedJob(role, company, email, phone, url, notes, addToQueue)
                },
                onDismiss = viewModel::closeImportSheet
            )
        }

        if (showBatchQueueSheet) {
            BatchApplyQueueSheet(
                queue = batchQueue,
                isPreparingBatch = isPreparingBatch,
                activeGuidedAppId = activeGuidedQueueAppId,
                userProfile = userProfile,
                onEnqueueAllOpened = viewModel::enqueueAllOpened,
                onPrepareAll = viewModel::prepareBatchApplyQueue,
                onStartGuidedNext = viewModel::startNextGuidedStep,
                onSelectGuidedItem = viewModel::startGuidedStepFor,
                onRecordPortalOpened = { role, source, url, appId ->
                    viewModel.recordPortalOpened(
                        role = role,
                        sourceName = source,
                        url = url,
                        isQueueStep = true,
                        queueAppId = appId
                    )
                },
                onMarkItemSubmitted = viewModel::markGuidedItemSubmitted,
                onSkipItem = viewModel::skipGuidedItem,
                onRemoveItem = viewModel::removeFromQueue,
                onDismiss = viewModel::closeBatchQueueSheet
            )
        }
    }
}

@Composable
private fun TabIcon(
    tab: NavTab,
    selected: Boolean,
    applicationsCount: Int
) {
    val icon = if (selected) tab.selectedIcon else tab.unselectedIcon
    if (tab.route == ROUTE_APPLICATIONS && applicationsCount > 0) {
        BadgedBox(
            badge = {
                Badge {
                    Text(applicationsCount.coerceAtMost(99).toString())
                }
            }
        ) {
            Icon(imageVector = icon, contentDescription = stringResource(tab.labelRes))
        }
    } else {
        Icon(imageVector = icon, contentDescription = stringResource(tab.labelRes))
    }
}
