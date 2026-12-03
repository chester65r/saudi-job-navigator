# وظيفتي — Saudi Job Navigator (Android)

Saudi Job Navigator is a native Android application written in Kotlin and Jetpack Compose. It helps a signed-in user search Saudi job portals, import job listings, prepare application material, and track application progress.

## Current architecture

- **Android:** Kotlin, Jetpack Compose, Navigation Compose, AndroidX lifecycle and Credential Manager.
- **Authentication and data:** Firebase Authentication and user-scoped Cloud Firestore documents.
- **AI:** A shared provider router can use Microsoft Foundry or Firebase AI Logic / Gemini for job import, job matching, cover letters, outreach, career advice, interview preparation, search recommendations, and application-pipeline analysis. If Foundry is selected but a request fails, Gemini is used as fallback.
- **Live listings:** Optional JSearch integration. The app also supports portal deep links, manual job import, and exact-URL duplicate protection in the user-scoped application repository.
- **Local AI credentials:** The Foundry API key is encrypted with Android Keystore and stays on the device. Separate phone, email, and LinkedIn profile fields are not added to routine AI prompts; the app appends the saved contact signature locally to cover letters. The job context and CV summary needed for a requested task are still sent to the selected provider. For a publicly distributed product, use an authenticated server-side proxy instead of shipping a provider key in a mobile client.

## AI provider setup

1. Open the **AI** tab in the app.
2. Choose Google Gemini or Microsoft Foundry.
3. For Foundry, keep the prefilled resource endpoint or replace it with your Foundry HTTPS endpoint, then enter the exact deployment name configured in that resource.
4. Enter the Foundry API key and save. The key is encrypted with an Android Keystore AES-GCM key; it is never stored in the repository.
5. If a Foundry request fails, the same task automatically falls back to Gemini.

The resource endpoint is prefilled from the previous Velocity Agent implementation. The deployment field is intentionally blank: enter the exact deployment name shown in your Foundry resource. A model catalog name and a deployment name are not necessarily identical.

## Build requirements

- JDK 17
- Android SDK 36
- Gradle wrapper 9.3.1
- Android Gradle Plugin 9.1.1
- Kotlin Gradle Plugin 2.4.21

### Firebase

The Firebase Google Services plugin expects `app/google-services.json`. Download the configuration for application ID `com.aistudio.saudijobnav.qxkmtp` from the Firebase Console and place it at `app/google-services.json`. It is intentionally ignored by Git.

The GitHub Actions build can use the `GOOGLE_SERVICES_JSON_B64` repository secret. When absent, CI generates a temporary placeholder config for compile checks only; that placeholder cannot authenticate to Firebase.

### JSearch (optional)

The optional JSearch key can be supplied through the existing Secrets Gradle Plugin configuration. Keep local `.env` files out of Git.

### Release signing

Debug builds use Gradle's standard local debug signing configuration. Release builds are signed only when all of these Gradle properties or environment variables are provided:

- `RELEASE_STORE_FILE`
- `RELEASE_STORE_PASSWORD`
- `RELEASE_KEY_ALIAS`
- `RELEASE_KEY_PASSWORD`

Do not commit a keystore or its passwords. Without release signing values, the release APK is unsigned and is not ready for installation.

## Safe application workflow

The application prepares content and opens the official application destination. It does not silently submit job applications. Review generated answers and confirm each application yourself.

## Development notes

- Keep personal contact details in the user's private profile, not in source code.
- Never commit API keys, Firebase configuration, signing keys, or local environment files.
- Generated Gradle caches and build outputs are ignored.
