plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.google.services)
}

val releaseStoreFile = providers.gradleProperty("RELEASE_STORE_FILE")
    .orElse(providers.environmentVariable("RELEASE_STORE_FILE")).orNull
val releaseStorePassword = providers.gradleProperty("RELEASE_STORE_PASSWORD")
    .orElse(providers.environmentVariable("RELEASE_STORE_PASSWORD")).orNull
val releaseKeyAlias = providers.gradleProperty("RELEASE_KEY_ALIAS")
    .orElse(providers.environmentVariable("RELEASE_KEY_ALIAS")).orNull
val releaseKeyPassword = providers.gradleProperty("RELEASE_KEY_PASSWORD")
    .orElse(providers.environmentVariable("RELEASE_KEY_PASSWORD")).orNull
val releaseSigningReady = listOf(
    releaseStoreFile, releaseStorePassword, releaseKeyAlias, releaseKeyPassword
).all { !it.isNullOrBlank() }

// Optional stable signing for remote preview builds. The preview script can
// decode PREVIEW_KEYSTORE_B64 into these values without logging the key material.
val previewStoreFile = providers.gradleProperty("PREVIEW_STORE_FILE")
    .orElse(providers.environmentVariable("PREVIEW_STORE_FILE")).orNull
val previewStorePassword = providers.gradleProperty("PREVIEW_STORE_PASSWORD")
    .orElse(providers.environmentVariable("PREVIEW_STORE_PASSWORD")).orNull
val previewKeyAlias = providers.gradleProperty("PREVIEW_KEY_ALIAS")
    .orElse(providers.environmentVariable("PREVIEW_KEY_ALIAS")).orNull
val previewKeyPassword = providers.gradleProperty("PREVIEW_KEY_PASSWORD")
    .orElse(providers.environmentVariable("PREVIEW_KEY_PASSWORD")).orNull
val previewSigningValues = listOf(
    previewStoreFile, previewStorePassword, previewKeyAlias, previewKeyPassword
)
val previewSigningRequested = previewSigningValues.any { !it.isNullOrBlank() }
val previewSigningReady = previewSigningValues.all { !it.isNullOrBlank() }
require(!previewSigningRequested || previewSigningReady) {
    "PREVIEW_STORE_FILE, PREVIEW_STORE_PASSWORD, PREVIEW_KEY_ALIAS, and PREVIEW_KEY_PASSWORD must be supplied together."
}

android {
    namespace = "com.example"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.aistudio.saudijobnav.qxkmtp"
        minSdk = 24
        targetSdk = 36
        versionCode = 4
        versionName = "1.3.0"
    }

    signingConfigs {
        if (previewSigningReady) {
            create("preview") {
                storeFile = file(checkNotNull(previewStoreFile))
                storeType = "PKCS12"
                storePassword = checkNotNull(previewStorePassword)
                keyAlias = checkNotNull(previewKeyAlias)
                keyPassword = checkNotNull(previewKeyPassword)
            }
        }
        if (releaseSigningReady) {
            create("release") {
                storeFile = file(checkNotNull(releaseStoreFile))
                storePassword = checkNotNull(releaseStorePassword)
                keyAlias = checkNotNull(releaseKeyAlias)
                keyPassword = checkNotNull(releaseKeyPassword)
            }
        }
    }

    buildTypes {
        debug {
            // Local builds keep Gradle's standard debug keystore. Remote preview
            // builds can opt into a stable, privately supplied preview key.
            if (previewSigningReady) {
                signingConfig = signingConfigs.getByName("preview")
            }
        }
        release {
            isMinifyEnabled = false
            if (releaseSigningReady) {
                signingConfig = signingConfigs.getByName("release")
            }
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    testOptions {
        // android.util.Log and similar calls return defaults in JVM unit tests.
        unitTests.isReturnDefaultValues = true
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.browser)
    implementation(libs.androidx.annotation)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.activity.compose)
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.ui)
    implementation(libs.androidx.ui.graphics)
    implementation(libs.androidx.ui.tooling.preview)
    implementation(libs.androidx.material3)
    implementation(libs.androidx.material.icons.extended)
    implementation(libs.androidx.navigation.compose)
    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.firestore)
    implementation(libs.firebase.auth)
    implementation(libs.firebase.ai)
    implementation(libs.firebase.appcheck.recaptcha)
    implementation(libs.firebase.appcheck.debug)
    implementation(libs.androidx.credentials)
    implementation(libs.androidx.credentials.play.services)
    implementation(libs.googleid)
    implementation(libs.kotlinx.coroutines.play.services)
    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.mockk)
    debugImplementation(libs.androidx.ui.tooling)
}
