package com.example.ai

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class FoundrySettingsStoreTest {
    @Test
    fun preferencesAreNamespacedByUserWithoutExposingTheUid() {
        val alice = FoundrySettingsStore.namespaceFor("alice")
        assertEquals(alice, FoundrySettingsStore.namespaceFor("alice"))
        assertNotEquals(alice, FoundrySettingsStore.namespaceFor("bob"))
        assertEquals(32, alice.length)
        assertFalseContainsUid(alice)
    }

    private fun assertFalseContainsUid(namespace: String) {
        org.junit.Assert.assertFalse(namespace.contains("alice"))
    }

    @Test(expected = IllegalArgumentException::class)
    fun blankUserIsRejected() {
        FoundrySettingsStore.namespaceFor(" ")
    }

    @Test
    fun foundryEndpointsRequireTheExactHttpsProviderBoundary() {
        assertEquals("", FoundrySettingsStore.DEFAULT_ENDPOINT)
        assertTrue(FoundrySettingsStore.isSupportedEndpoint("https://example.openai.azure.com/openai/v1"))
        assertTrue(FoundrySettingsStore.isSupportedEndpoint("https://example.services.ai.azure.com:443/openai/v1"))
        for (value in listOf(
            "",
            "http://example.openai.azure.com/openai/v1",
            "https://openai.azure.com/openai/v1",
            "https://example.openai.azure.com.evil.invalid/openai/v1",
            "https://user@example.openai.azure.com/openai/v1",
            "https://example.openai.azure.com:444/openai/v1",
            "https://example.openai.azure.com/openai/v1?api-key=secret"
        )) {
            assertFalse(value, FoundrySettingsStore.isSupportedEndpoint(value))
        }
    }
}
