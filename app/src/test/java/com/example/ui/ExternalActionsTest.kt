package com.example.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ExternalActionsTest {
    @Test
    fun copyIntentIdentityIsStableButSeparatesPrivateContent() {
        val alice = ExternalActions.copyIntentId("Contact", "alice@example.invalid")
        assertEquals(alice, ExternalActions.copyIntentId("Contact", "alice@example.invalid"))
        assertNotEquals(alice, ExternalActions.copyIntentId("Contact", "bob@example.invalid"))
        assertNotEquals(alice, ExternalActions.copyIntentId("Letter", "alice@example.invalid"))
        assertTrue(alice.matches(Regex("[0-9a-f]{64}")))
        assertFalse(alice.contains("alice"))
    }
}
