package com.example.ui

import android.app.PendingIntent
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.net.Uri
import android.os.Bundle
import android.widget.Toast
import androidx.browser.customtabs.CustomTabColorSchemeParams
import androidx.browser.customtabs.CustomTabsClient
import androidx.browser.customtabs.CustomTabsIntent
import androidx.browser.customtabs.CustomTabsService
import androidx.browser.customtabs.CustomTabsServiceConnection
import androidx.browser.customtabs.CustomTabsSession
import androidx.core.content.ContextCompat
import com.example.R
import com.example.domain.UserProfile
import com.example.domain.WebUrlValidator
import java.security.MessageDigest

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

    fun openInAppBrowser(
        context: Context,
        url: String,
        coverLetterToAttach: String? = null,
        userProfile: UserProfile? = null
    ) {
        val trimmed = WebUrlValidator.normalizeHttps(url)
        if (trimmed == null) {
            Toast.makeText(context, context.getString(R.string.invalid_url_error), Toast.LENGTH_SHORT).show()
            return
        }
        try {
            val builder = CustomTabsIntent.Builder(customTabsSession)
                .setDefaultColorSchemeParams(
                    CustomTabColorSchemeParams.Builder()
                        .setToolbarColor(0xFF1B4D3E.toInt())
                        .setNavigationBarColor(0xFF1B4D3E.toInt())
                        .build()
                )
                .setShowTitle(true)
                .setUrlBarHidingEnabled(false)
                .setShareState(CustomTabsIntent.SHARE_STATE_ON)

            if (!coverLetterToAttach.isNullOrBlank()) {
                val pendingIntent = createCopyPendingIntent(
                    context = context,
                    requestCode = 100,
                    label = "Cover Letter",
                    text = coverLetterToAttach
                )
                val iconBitmap = createCopyIconBitmap(context)
                if (iconBitmap != null) {
                    builder.setActionButton(
                        iconBitmap,
                        context.getString(R.string.copy_cover_letter),
                        pendingIntent,
                        true
                    )
                }
            }

            if (userProfile != null) {
                val contactText = listOf(userProfile.email, userProfile.phone)
                    .filter { it.isNotBlank() }
                    .joinToString(" | ")
                if (contactText.isNotEmpty()) {
                    builder.addMenuItem(
                        context.getString(R.string.custom_tab_copy_contact),
                        createCopyPendingIntent(
                            context = context,
                            requestCode = 101,
                            label = "بيانات التواصل",
                            text = contactText
                        )
                    )
                }
                if (userProfile.linkedin.isNotBlank()) {
                    builder.addMenuItem(
                        context.getString(R.string.custom_tab_copy_linkedin),
                        createCopyPendingIntent(
                            context = context,
                            requestCode = 102,
                            label = "LinkedIn",
                            text = userProfile.linkedin
                        )
                    )
                }
                if (userProfile.cvSummary.isNotBlank()) {
                    builder.addMenuItem(
                        context.getString(R.string.custom_tab_copy_cv),
                        createCopyPendingIntent(
                            context = context,
                            requestCode = 103,
                            label = "ملخص السيرة",
                            text = userProfile.cvSummary
                        )
                    )
                }
            }

            val customTabsIntent = builder.build()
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

    private fun createCopyPendingIntent(
        context: Context,
        requestCode: Int,
        label: String,
        text: String
    ): PendingIntent {
        val copyIntent = Intent(context, CopyCoverLetterReceiver::class.java).apply {
            // PendingIntent identity ignores extras. Include a digest in the data
            // URI so one account cannot replace another account's open-tab action
            // through FLAG_UPDATE_CURRENT and a reused request code.
            data = Uri.parse("dawam://copy/${copyIntentId(label, text)}")
            putExtra(CopyCoverLetterReceiver.EXTRA_COPY_LABEL, label)
            putExtra(CopyCoverLetterReceiver.EXTRA_COPY_TEXT, text)
        }
        return PendingIntent.getBroadcast(
            context,
            requestCode,
            copyIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun createCopyIconBitmap(context: Context): Bitmap? {
        val drawable = ContextCompat.getDrawable(context, android.R.drawable.ic_menu_edit) ?: return null
        val width = drawable.intrinsicWidth.coerceAtLeast(24)
        val height = drawable.intrinsicHeight.coerceAtLeast(24)
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        drawable.setBounds(0, 0, canvas.width, canvas.height)
        drawable.setTint(0xFFFFFFFF.toInt())
        drawable.draw(canvas)
        return bitmap
    }

    internal fun copyIntentId(label: String, text: String): String {
        val input = label.toByteArray(Charsets.UTF_8) + byteArrayOf(0) + text.toByteArray(Charsets.UTF_8)
        return MessageDigest.getInstance("SHA-256")
            .digest(input)
            .joinToString("") { "%02x".format(it.toInt() and 0xff) }
    }
}
