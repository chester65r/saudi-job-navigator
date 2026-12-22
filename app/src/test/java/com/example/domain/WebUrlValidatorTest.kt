package com.example.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class WebUrlValidatorTest {
    @Test
    fun acceptsNormalHttpsUrls() {
        assertEquals(
            "https://sa.indeed.com/jobs/123",
            WebUrlValidator.normalizeHttps(" https://sa.indeed.com/jobs/123 ")
        )
        assertEquals(
            "https://example.com:443/jobs",
            WebUrlValidator.normalizeHttps("https://example.com:443/jobs")
        )
    }

    @Test
    fun rejectsUnsafeSchemesCredentialsPortsAndLookalikes() {
        for (value in listOf(
            "javascript:alert(1)",
            "intent://evil/#Intent;end",
            "http://example.com/job",
            "https://user:pass@example.com/job",
            "https://example.com:8443/job",
            "https://example..com/job",
            "https://-example.com/job",
            "https://example-.com/job",
            "https://localhost/job",
            "https://127.0.0.1/job",
            "https://[::1]/job",
            "https:///missing-host",
            "not a url"
        )) {
            assertNull(value, WebUrlValidator.normalizeHttps(value))
        }
    }

    @Test
    fun normalizesSchemeHostAndDotSegmentsWithoutDoubleEncoding() {
        assertEquals(
            "https://example.com/jobs/123?title=Sales%20Specialist#details",
            WebUrlValidator.normalizeHttps(
                "HTTPS://EXAMPLE.COM/a/../jobs/123?title=Sales%20Specialist#details"
            )
        )
        assertEquals(
            "https://example.com/%C3%BC",
            WebUrlValidator.normalizeHttps("https://example.com/ü")
        )
    }

    @Test
    fun rejectsOversizedInputAndNormalizedOutputInsteadOfTruncatingThem() {
        assertNull(WebUrlValidator.normalizeHttps("https://example.com/${"x".repeat(3_000)}"))
        assertNull(WebUrlValidator.normalizeHttps("https://example.com/ü", 21))
        assertNull(WebUrlValidator.normalizeHttps("https://example.com", 0))
    }

    @Test
    fun normalizesLegacySchemeLessProfileUrlsWithoutAllowingUnsafeSchemes() {
        assertEquals(
            "https://linkedin.com/in/legacy",
            WebUrlValidator.normalizeLegacyHttps(" linkedin.com/in/legacy ")
        )
        assertEquals(
            "https://example.com/profile",
            WebUrlValidator.normalizeLegacyHttps("https://example.com/profile")
        )
        for (value in listOf(
            "http://example.com/profile",
            "javascript:alert(1)",
            "not a url",
            ""
        )) {
            assertNull(value, WebUrlValidator.normalizeLegacyHttps(value))
        }
    }
}
