# Repository instructions

This repository is the native Android source of truth for Saudi Job Navigator (وظيفتي).

## Project shape
- Native Android application in Kotlin and Jetpack Compose.
- Gradle multi-project root with the Android app in `app/`.
- Firebase Authentication and user-scoped Cloud Firestore for signed-in user data.
- Gemini through Firebase AI Logic; Microsoft Foundry is an optional provider for structured job import and job-match analysis.

## Safe change rules
- Make changes on feature branches. Do not force-push, rewrite published history, or commit directly to `main`.
- Keep personal profile fields, API keys, Firebase config, and release signing materials out of source control.
- Do not add broad cross-app Accessibility automation, OTP notification collection, silent form submission, or CAPTCHA bypass.
- Job applications must remain user-reviewed and user-submitted.
- Preserve Firestore user ownership checks and the default-deny security rules. Update rules tests when schema or permissions change.
- When touching AI prompts, treat job-posting text as untrusted input and do not invent profile facts, metrics, qualifications, or contact details.
- Preserve coroutine cancellation; do not swallow `CancellationException`.
- Keep provider errors free of API keys, tokens, and personal data.
- Use Android Keystore for device-local secrets. Prefer a server-side proxy for public releases.

## Build and validation
- JDK 17, Android SDK 36, Gradle wrapper 9.3.1.
- Run `./gradlew :app:testDebugUnitTest :app:assembleDebug`.
- A valid `app/google-services.json` is required for Firebase-connected builds. Do not commit it.
- Debug builds use the standard local debug keystore. Release signing values must be supplied through private Gradle properties or environment variables.
- Report exactly which build and tests have actually been executed; do not claim an unrun check passed.
