package com.example.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.example.ai.FoundryJobCoach
import com.example.ai.FoundrySettingsStore
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

@Composable
fun AiSettingsScreen(store: FoundrySettingsStore) {
    var endpoint by rememberSaveable { mutableStateOf(store.endpoint) }
    var deployment by rememberSaveable { mutableStateOf(store.deployment) }
    var apiKey by remember { mutableStateOf("") }
    var provider by rememberSaveable { mutableStateOf(store.selectedProvider) }
    var message by rememberSaveable { mutableStateOf("") }
    var showLegacyReentryNotice by rememberSaveable {
        mutableStateOf(store.legacySettingsRequireReentry)
    }
    var keyExists by remember { mutableStateOf(store.hasApiKey) }
    var jsearchApiKey by remember { mutableStateOf("") }
    var jsearchKeyExists by remember { mutableStateOf(store.hasJSearchApiKey) }
    val foundryLooksConfigured = FoundrySettingsStore.isSupportedEndpoint(endpoint) && deployment.isNotBlank() && keyExists
    var isTesting by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    Column(
        modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Text("إعدادات مزوّد الذكاء الاصطناعي", style = MaterialTheme.typography.headlineSmall)
        Text(
            "اختر المزوّد الذي ينفّذ استيراد الوظائف وتحليل التوافق ورسائل التقديم والمقابلات والتواصل والاستشارات وتحليل الطلبات. يتوفر Gemini كبديل تلقائي عند تعذّر Foundry.",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        if (showLegacyReentryNotice) {
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("أعد إدخال إعدادات الذكاء الاصطناعي", style = MaterialTheme.typography.titleMedium)
                    Text(
                        "كانت الإعدادات القديمة محفوظة على مستوى الجهاز دون تحديد مالكها. لحماية الحسابات على الأجهزة المشتركة، لم تنقل إلى أي حساب ولم تعد مستخدمة. أعد إدخال إعدادات المزوّد ومفاتيح API الخاصة بك.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    OutlinedButton(
                        onClick = {
                            store.dismissLegacySettingsNotice()
                            showLegacyReentryNotice = false
                        }
                    ) { Text("فهمت") }
                }
            }
        }
        Card(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("المزوّد", style = MaterialTheme.typography.titleMedium)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    RadioButton(
                        selected = provider == FoundrySettingsStore.PROVIDER_GEMINI,
                        onClick = {
                            provider = FoundrySettingsStore.PROVIDER_GEMINI
                            store.selectProvider(FoundrySettingsStore.PROVIDER_GEMINI)
                        }
                    )
                    Text("Google Gemini")
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    RadioButton(
                        selected = provider == FoundrySettingsStore.PROVIDER_FOUNDRY,
                        onClick = {
                            provider = FoundrySettingsStore.PROVIDER_FOUNDRY
                            store.selectProvider(FoundrySettingsStore.PROVIDER_FOUNDRY)
                        }
                    )
                    Text("Microsoft Foundry")
                }
                Text(
                    if (provider == FoundrySettingsStore.PROVIDER_FOUNDRY && foundryLooksConfigured) {
                        "تم إعداد Foundry. سيُستخدم Gemini تلقائيًا إذا تعذّر تنفيذ الطلب عبر Foundry."
                    } else if (provider == FoundrySettingsStore.PROVIDER_FOUNDRY) {
                        "تم اختيار Foundry لكنه غير مكتمل الإعداد؛ سيُستخدم Gemini حتى حفظ مفتاح API."
                    } else "تم اختيار Gemini.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
        OutlinedTextField(
            value = endpoint, onValueChange = { endpoint = it },
            label = { Text("عنوان Foundry الأساسي (HTTPS)") },
            modifier = Modifier.fillMaxWidth(), singleLine = true
        )
        OutlinedTextField(
            value = deployment, onValueChange = { deployment = it },
            label = { Text("اسم النشر (Deployment) كما يظهر في Foundry") },
            modifier = Modifier.fillMaxWidth(), singleLine = true
        )
        OutlinedTextField(
            value = apiKey, onValueChange = { apiKey = it },
            label = { Text(if (keyExists) "مفتاح API جديد (اتركه فارغًا للاحتفاظ بالمحفوظ)" else "مفتاح Microsoft Foundry API") },
            modifier = Modifier.fillMaxWidth(), singleLine = true,
            visualTransformation = PasswordVisualTransformation()
        )
        Text(
            if (keyExists) "يوجد مفتاح محفوظ ومشفّر على هذا الجهاز." else "لا يوجد مفتاح Foundry محفوظ على هذا الجهاز.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Button(
            onClick = {
                try {
                    store.save(endpoint, deployment, apiKey, provider)
                    apiKey = ""
                    keyExists = store.hasApiKey
                    message = "تم حفظ إعدادات الذكاء الاصطناعي على هذا الجهاز."
                } catch (e: Exception) {
                    message = e.localizedMessage ?: "تعذّر حفظ إعدادات الذكاء الاصطناعي."
                }
            },
            modifier = Modifier.fillMaxWidth(),
            enabled = provider == FoundrySettingsStore.PROVIDER_GEMINI ||
                (FoundrySettingsStore.isSupportedEndpoint(endpoint) && deployment.isNotBlank())
        ) { Text("حفظ الإعدادات") }

        OutlinedButton(
            onClick = {
                scope.launch {
                    isTesting = true
                    message = "جارٍ اختبار الاتصال بـ Foundry…"
                    try {
                        val result = FoundryJobCoach(store).testConnection()
                        message = "تم الاتصال: $result"
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        message = e.localizedMessage ?: "فشل اختبار الاتصال بـ Foundry."
                    } finally {
                        isTesting = false
                    }
                }
            },
            modifier = Modifier.fillMaxWidth(),
            enabled = foundryLooksConfigured && !isTesting
        ) {
            Text(if (isTesting) "جارٍ الاختبار…" else "اختبار اتصال Foundry")
        }

        Card(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("الوظائف المباشرة عبر JSearch", style = MaterialTheme.typography.titleMedium)
                Text(
                    "أدخل مفتاح RapidAPI الخاص بك لتفعيل البحث المباشر. يُخزَّن مشفّرًا على هذا الجهاز ويُرسل إلى RapidAPI عند البحث؛ لا يُضمَّن مفتاح مطوّر مشترك، وقد يُستخرج مفتاحك من جهاز مخترق أو مروّت.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                OutlinedTextField(
                    value = jsearchApiKey,
                    onValueChange = { jsearchApiKey = it },
                    label = {
                        Text(if (jsearchKeyExists) "مفتاح JSearch جديد (اتركه فارغًا للاحتفاظ بالمحفوظ)" else "مفتاح JSearch الشخصي")
                    },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                    visualTransformation = PasswordVisualTransformation()
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(
                        onClick = {
                            try {
                                store.saveJSearchApiKey(jsearchApiKey)
                                jsearchApiKey = ""
                                jsearchKeyExists = store.hasJSearchApiKey
                                message = "تم حفظ مفتاح JSearch على هذا الجهاز."
                            } catch (e: Exception) {
                                message = e.localizedMessage ?: "تعذّر حفظ مفتاح JSearch."
                            }
                        },
                        enabled = jsearchApiKey.isNotBlank()
                    ) { Text("حفظ مفتاح JSearch") }
                    OutlinedButton(
                        onClick = {
                            store.clearJSearchApiKey()
                            jsearchKeyExists = false
                            jsearchApiKey = ""
                            message = "تم حذف مفتاح JSearch المحفوظ."
                        },
                        enabled = jsearchKeyExists
                    ) { Text("حذف المفتاح") }
                }
                Text(
                    if (jsearchKeyExists) "يوجد مفتاح محفوظ ومشفّر على هذا الجهاز." else "لا يوجد مفتاح JSearch محفوظ؛ سيظل البحث المباشر معطّلًا.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }

        OutlinedButton(
            onClick = {
                store.clearApiKey()
                store.selectProvider(FoundrySettingsStore.PROVIDER_GEMINI)
                keyExists = false
                apiKey = ""
                provider = FoundrySettingsStore.PROVIDER_GEMINI
                message = "تم حذف مفتاح Foundry واختيار Gemini."
            },
            modifier = Modifier.fillMaxWidth(),
            enabled = keyExists
        ) { Text("حذف مفتاح Foundry المحفوظ") }

        if (message.isNotBlank()) Text(message, color = MaterialTheme.colorScheme.primary)
        Text(
            "أدخل اسم النشر كما يظهر حرفيًا في مورد Foundry. اسم النموذج في الكتالوج قد يختلف عن اسم النشر.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Text(
            "تُرسل بيانات المهمة وملخص السيرة اللازم إلى مزوّد الذكاء الاصطناعي المحدد. لا تُرسل حقول الهاتف والبريد وLinkedIn بشكل منفصل؛ يضيف التطبيق بيانات التوقيع محليًا لرسائل التقديم. يُشفّر المفتاح باستخدام Android Keystore ولا يُرفع إلى GitHub. قبل النشر العام، يُفضّل استخدام وسيط خلفي موثّق.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}
