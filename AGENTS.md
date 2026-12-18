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

## Web application (TanStack Start)
- **Stack**: React 19, TanStack Start / Router / Query / Table, Tailwind CSS v4, Radix UI, Zustand, Zod, Kysely + PostgreSQL (`pg` / `@electric-sql/pglite`), Better Auth, Nitro / Vite, targeting Vercel (`vercel.json`).
- **Structure**:
  - `src/router.tsx`: named `export function getRouter()` with `defaultErrorComponent: AppErrorComponent` and `rewrite: previewPathRewrite()`.
  - `src/routes/__root.tsx`: document shell keeping `<AuthProvider>` and `<PreviewHostBridge />`; do not add `og:*` or `twitter:card` meta tags here (injected by `grokPwaPlugin()` / `server/middleware/grok-pwa.ts`).
  - `src/routes/` for app pages/routes (do not add `src/routes/auth/popup.tsx`, which is served by the Vite plugin).
  - `server/`, `public/__grok/`, `scripts/grok-pwa-*`, and `src/lib/` contain platform/PWA/DB/auth helpers; preserve their contracts when editing.
  - `migrations/` contains SQL migrations run via `npm run db:migrate`.
- **Web commands & env**:
  - Run `npm run dev` (via `scripts/with-app-env.mjs`, binds `0.0.0.0:8080`), `npm run build`, `npm run typecheck`, `npm run lint`, and `npm run test`.
  - Do not commit `.env` or `.env.*` files; runtime `DATABASE_URL`, auth credentials, and `XAI_API_KEY` are supplied via environment variables.
  - Avoid runtime filesystem writes or dev-only dependencies in production server code (Vercel deployment target).

