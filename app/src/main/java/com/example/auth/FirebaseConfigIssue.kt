package com.example.auth

internal const val FIREBASE_PLACEHOLDER_MARKER = "ci-placeholder"

enum class FirebaseConfigIssue {
    PLACEHOLDER_UI_ONLY,
    MISSING_CONFIGURATION,
    MISSING_GOOGLE_WEB_CLIENT
}

/** Pure runtime check; the build-time JSON validator performs deeper checks. */
fun detectFirebaseConfigIssue(
    projectId: String?,
    webClientId: String?
): FirebaseConfigIssue? {
    val values = listOf(projectId, webClientId)
    if (values.any { value ->
            value?.contains(FIREBASE_PLACEHOLDER_MARKER, ignoreCase = true) == true
        }
    ) {
        return FirebaseConfigIssue.PLACEHOLDER_UI_ONLY
    }
    if (projectId.isNullOrBlank()) return FirebaseConfigIssue.MISSING_CONFIGURATION
    if (webClientId.isNullOrBlank()) return FirebaseConfigIssue.MISSING_GOOGLE_WEB_CLIENT
    return null
}
