package com.example.domain

import java.net.URI

/** Shared client-side validation; server/Firestore rules remain the authority. */
object WebUrlValidator {
    private fun isPublicHostname(hostname: String): Boolean {
        val host = hostname.lowercase()
        if (host.isEmpty() || host.length > 253 || !host.contains('.')) return false
        val labels = host.split('.')
        return labels.all { label ->
            label.length in 1..63 &&
                label.first().isLetterOrDigit() &&
                label.last().isLetterOrDigit() &&
                label.all { it.isLetterOrDigit() || it == '-' } &&
                label.all { it.code < 128 }
        } && labels.last().first().isLetter()
    }

    /** Normalize a legacy profile URL that may omit its scheme. */
    fun normalizeLegacyHttps(value: String, maxLength: Int = 2_048): String? {
        val trimmed = value.trim()
        if (trimmed.isEmpty()) return null
        val candidate = if (trimmed.contains("://")) trimmed else "https://$trimmed"
        return normalizeHttps(candidate, maxLength)
    }

    fun normalizeHttps(value: String, maxLength: Int = 2_048): String? {
        val trimmed = value.trim()
        if (maxLength <= 0 || trimmed.isEmpty() || trimmed.length > maxLength) return null
        return try {
            val uri = URI(trimmed)
            val host = uri.host
            if (!uri.scheme.equals("https", ignoreCase = true) ||
                host.isNullOrBlank() ||
                !isPublicHostname(host) ||
                uri.userInfo != null ||
                (uri.port != -1 && uri.port != 443)
            ) {
                null
            } else {
                // Rebuild from raw components so existing percent escapes are not
                // encoded twice. Lowercase scheme/host to match Firestore rules and
                // give equivalent URLs the same deterministic application ID.
                val normalized = URI(uri.normalize().toASCIIString())
                val normalizedHost = host.lowercase()
                val result = buildString {
                    append("https://")
                    append(normalizedHost)
                    if (normalized.port != -1) append(":").append(normalized.port)
                    append(normalized.rawPath.orEmpty())
                    if (normalized.rawQuery != null) append("?").append(normalized.rawQuery)
                    if (normalized.rawFragment != null) append("#").append(normalized.rawFragment)
                }
                result.takeIf { it.length <= maxLength }
            }
        } catch (_: Exception) {
            null
        }
    }
}
