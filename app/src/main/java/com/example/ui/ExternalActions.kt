package com.example.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.widget.Toast
import androidx.browser.customtabs.CustomTabColorSchemeParams
import androidx.browser.customtabs.CustomTabsClient
import androidx.browser.customtabs.CustomTabsIntent
import androidx.browser.customtabs.CustomTabsService
import androidx.browser.customtabs.CustomTabsServiceConnection
import androidx.browser.customtabs.CustomTabsSession
import com.example.R
import com.example.domain.WebUrlValidator

object ExternalActions {
    private var customTabsClient: CustomTabsClient? = null
    private var customTabsSession: CustomTabsSession? = null
    private var serviceConnection: CustomTabsServiceConnection? = null

    fun warmupBrowser(context: Context, prefetchUrls: List<String> = emptyList()) {
        val appContext = context.applicationContext
        val packageName = CustomTabsClient.getPackageName(appContext, null) ?: return

        val existingSession = customTabsSession
        if (existingSession != null) {
            prefetchWithSession(existingSession, prefetchUrls)
            return
        }

        if (serviceConnection != null) return
        val connection = object : CustomTabsServiceConnection() {
            override fun onCustomTabsServiceConnected(name: ComponentName, client: CustomTabsClient) {
                customTabsClient = client
                client.warmup(0L)
                val session = client.newSession(null)
                customTabsSession = session
                if (session != null) {
                    prefetchWithSession(session, prefetchUrls)
                }
            }

            override fun onServiceDisconnected(name: ComponentName) {
                customTabsClient = null
                customTabsSession = null
                serviceConnection = null
            }
        }
        serviceConnection = connection
        try {
            CustomTabsClient.bindCustomTabsService(appContext, packageName, connection)
        } catch (_: Exception) {
            serviceConnection = null
        }
    }

    private fun prefetchWithSession(session: CustomTabsSession, urls: List<String>) {
        val cleaned = urls.mapNotNull { WebUrlValidator.normalizeHttps(it) }.distinct().take(5)
        if (cleaned.isEmpty()) return
        val primary = Uri.parse(cleaned.first())
        val extras = cleaned.drop(1).map { url ->
            Bundle().apply {
                putParcelable(CustomTabsService.KEY_URL, Uri.parse(url))
            }
        }
        try {
            session.mayLaunchUrl(primary, null, extras.ifEmpty { null })
        } catch (_: Exception) {
            // Ignore prefetch failure on unsupported browsers
        }
    }

    fun openUrl(context: Context, url: String) {
        val trimmed = WebUrlValidator.normalizeHttps(url)
        if (trimmed == null) {
            Toast.makeText(context, context.getString(R.string.invalid_url_error), Toast.LENGTH_SHORT).show()
            return
        }
        try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(trimmed)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
        } catch (_: Exception) {
            Toast.makeText(
                context,
                context.getString(R.string.no_browser_error),
                Toast.LENGTH_SHORT
            ).show()
        }
    }

    fun openInAppBrowser(context: Context, url: String) {
        val trimmed = WebUrlValidator.normalizeHttps(url)
        if (trimmed == null) {
            Toast.makeText(context, context.getString(R.string.invalid_url_error), Toast.LENGTH_SHORT).show()
            return
        }
        try {
            val builder = CustomTabsIntent.Builder(customTabsSession)
                .setDefaultColorSchemeParams(
                    CustomTabColorSchemeParams.Builder()
                        .setToolbarColor(0xFF121212.toInt())
                        .setNavigationBarColor(0xFF000000.toInt())
                        .build()
                )
                .setShowTitle(true)
                .setUrlBarHidingEnabled(false)
                .setShareState(CustomTabsIntent.SHARE_STATE_ON)

            val customTabsIntent = builder.build()
            val browserPackage = CustomTabsClient.getPackageName(context, null)
            if (browserPackage == null) {
                // Never attach private copy actions to an implicit external intent.
                openUrl(context, trimmed)
                return
            }
            customTabsIntent.intent.setPackage(browserPackage)
            customTabsIntent.launchUrl(context, Uri.parse(trimmed))
        } catch (_: Exception) {
            openUrl(context, trimmed)
        }
    }

    fun shareText(context: Context, subject: String, text: String) {
        if (text.isBlank()) return
        try {
            val sendIntent = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_SUBJECT, subject)
                putExtra(Intent.EXTRA_TEXT, text)
            }
            context.startActivity(Intent.createChooser(sendIntent, subject))
        } catch (_: Exception) {
            copyToClipboard(context, subject, text)
            Toast.makeText(context, context.getString(R.string.copied_check), Toast.LENGTH_SHORT).show()
        }
    }

    fun copyToClipboard(context: Context, label: String, text: String) {
        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        clipboard?.setPrimaryClip(ClipData.newPlainText(label, text))
    }
}
