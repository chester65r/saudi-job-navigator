package com.example.auth

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class FirebaseConfigIssueTest {
    @Test
    fun `real project and web client are accepted structurally`() {
        assertNull(detectFirebaseConfigIssue("real-project", "real-web-client"))
    }

    @Test
    fun `placeholder project is explicitly UI only`() {
        assertEquals(
            FirebaseConfigIssue.PLACEHOLDER_UI_ONLY,
            detectFirebaseConfigIssue("ci-placeholder", "placeholder-web-client")
        )
    }

    @Test
    fun `placeholder web client cannot be mistaken for a real login configuration`() {
        assertEquals(
            FirebaseConfigIssue.PLACEHOLDER_UI_ONLY,
            detectFirebaseConfigIssue("real-project", "123-CI-PLACEHOLDER.apps.googleusercontent.com")
        )
    }

    @Test
    fun `missing project is reported`() {
        assertEquals(
            FirebaseConfigIssue.MISSING_CONFIGURATION,
            detectFirebaseConfigIssue(null, "real-web-client")
        )
    }

    @Test
    fun `missing Google web client is reported separately`() {
        assertEquals(
            FirebaseConfigIssue.MISSING_GOOGLE_WEB_CLIENT,
            detectFirebaseConfigIssue("real-project", " ")
        )
    }
}
