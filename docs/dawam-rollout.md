# Dawam phased delivery and verification checklist

Last updated: 2026-12-19

Active branch: `arena/7cfef839-saudi-job-navigator`

Selected order: **native APK first, then web/shared features, with tests after every phase**.

## Status meanings

- **[x] Local:** implemented and checked locally or in the stated CI job. This does not imply a device, OAuth, hosted-data, or production test.
- **[ ] Pending:** not implemented, not configured, or not verified.
- **[ ] External:** requires the user’s account, Console configuration, secret, backend, or physical device.

No item below may be described as an end-to-end success until its explicit acceptance evidence exists. Connected apps and available SDKs are not evidence of a working in-app integration.

## Phase 0 — Baseline and safety

- [x] Local: separate native Firebase and web Better Auth/PostgreSQL architectures identified; neither is represented as already unified.
- [x] Local: earlier web baseline passed 116 tests, typecheck, lint, 31 Python tests, auth invariant, and both PGlite modes.
- [x] Local: user-reviewed/user-submitted application workflow and default-deny Firestore ownership rules preserved.
- [ ] Pending: triage the 30 reported default-branch dependency vulnerabilities (1 critical, 20 high, 5 moderate, 4 low).
- [ ] External: rotate historical preview OAuth credentials outside this repository.
- [ ] Pending: actual Docker image build and container smoke test.

## Phase 1 — Native foundation and Dawam UI (current)

- [x] Local: central light/dark colors match `src/styles.css`; `npm run check:native-design` compares the actual files.
- [x] Local: square default Material shapes, blue selection accent, Dawam wordmark/brand label, and explicit Latin/Arabic font families added with font licenses.
- [x] Local: sign-in screen aligned to the web gate’s simple card structure; Arabic UI retains IBM Plex Sans Arabic and Latin branding uses Barlow.
- [x] Local: placeholder/missing Firebase configuration now has an explicit error and cannot open a cached private workspace.
- [x] Local: version advanced to `1.2.0` (`versionCode 3`) so this candidate is newer than the previous `1.1.0` (`2`).
- [x] Local: Firebase JSON validator tests and native design parser tests added; typecheck and ESLint passed after the edits.
- [x] Local: final `npm test` run reported 324 tests: 316 passed, 8 skipped for absent `.grok` fixtures, 0 failed. Separate Python (31/31), auth invariant, both PGlite modes, native token parity, XML/font checks, and the web production build also passed. Hosted migration was skipped because `DATABASE_URL` is unset.
- [ ] Pending: Gradle compilation, all native JVM tests, APK assembly, and signature verification for this exact change set.
- [ ] Pending: align the remaining job/results/applications/profile/AI screens and launcher artwork; central token changes are not represented as a screen-by-screen visual review.
- [ ] External: physical-device rendering check in Arabic and English, light and dark modes, at phone and large-font sizes.

## Phase 2 — Real native authentication and private synchronization

Follow [the Firebase setup guide](firebase-android-setup.md).

- [ ] External: Firebase project and Android app registered for `com.aistudio.saudijobnav.qxkmtp`.
- [ ] External: stable preview PKCS#12 keystore stored only in Preview environment settings; its SHA-1 registered in Firebase/Google.
- [ ] External: Google provider enabled and refreshed `google-services.json` supplied through the private Preview environment or ignored local file.
- [ ] Pending: real config passes `npm run check:firebase`; connected remote build runs without placeholder mode and reports stable signing.
- [ ] Pending: official Firestore emulator suite passes for this change set.
- [ ] External: exact named Firestore database created and `firestore.rules` published; open/test-mode rules are not accepted.
- [ ] External: App Check debug token registered if enforcement requires it; release reCAPTCHA configuration remains a separate release gate.
- [ ] External: real native Credential Manager Google sign-in, cancellation, sign-out, and repeat sign-in tested on a physical device. No WebView OAuth substitute.
- [ ] External: profile/application create, read, update, delete, restart persistence, and hosted Firebase Console data verified.
- [ ] External: second-account cross-user read/write denial verified on hosted Firestore.

## Phase 3 — Web authentication and hosted private data

- [ ] External: Better Auth Google or Grok provider configured with the exact deployed callback URL.
- [ ] External: real hosted PostgreSQL selected, migrations applied, and backups/retention reviewed.
- [ ] Pending: real provider callback and account-link test; manual signed-cookie fixtures are not accepted as OAuth evidence.
- [ ] Pending: hosted cross-user workspace isolation and sign-out/session-expiry tests with real accounts.
- [ ] Pending: deployment fails closed when auth/database configuration is absent; no shared development identity in a deployed private workspace.

## Phase 4 — Shared native/web feature parity

- [ ] Pending: publish a feature matrix and align job search/import, exact-URL duplicate handling, tracking/statuses, profiles, cover letters, and application preparation.
- [ ] Pending: align remaining native screens and navigation with the current Dawam web interaction model without dropping native-only functionality silently.
- [ ] Pending: verify every prepared application remains user-reviewed and user-submitted on the official site; no silent submission, CAPTCHA bypass, or broad accessibility automation.
- [ ] Pending: test shared behavior with English/Arabic content, invalid HTTPS URLs, untrusted job text, empty states, and process restart.

## Phase 5 — AI and live job data

- [ ] External: Firebase AI/Gemini project configuration and a real native request tested; failures remain visible and do not invent candidate facts.
- [ ] External: optional Microsoft Foundry endpoint, exact deployment, and device-local key tested; fallback behavior verified.
- [ ] External: optional JSearch/RapidAPI key configured on device and live Saudi results tested; keyless import/browser flow remains available.
- [ ] Pending: web Gemini/xAI/deterministic analyzer paths tested with untrusted job-posting input and provider failures.
- [ ] Pending: verify contact fields are not added to routine AI prompts and generated letters never invent qualifications, metrics, or contact details.

## Phase 6 — Connectors and external tools

- [ ] External: Gmail draft/follow-up integration tested with real OAuth scopes and explicit user confirmation.
- [ ] External: Google Calendar integration tested with real OAuth scopes and explicit user confirmation before creating/changing events.
- [ ] Pending: Career Ops/Chimera backend URL/token provider connected to an intentional screen and tested; the existing native client alone is not an integration.
- [ ] Pending: Grok PWA manifest/install/head/extension behavior tested in the deployed web app; PWA code is not an APK or native-theme synchronization mechanism.
- [ ] Pending: review the connected-app catalog (Google Docs, Drive, Notion, Linear, Supabase, Vercel, plus Gmail/Calendar above), define the desired in-app use and acceptance test for each requested integration, then implement only with its required account/backend configuration. A connector being enabled in Arena is not completion.

## Phase 7 — Independent handoff and release acceptance

- [ ] Pending: independently download the exact APK through the chosen Vercel-login route and match its SHA-256 to the builder’s `.sha256` file.
- [ ] External: install that exact checksum-verified APK on a physical device; confirm package, new version code, and new Dawam UI.
- [ ] External: complete the real native OAuth/Firestore tests in Phase 2 on that installed artifact.
- [ ] Pending: complete hosted web OAuth/PostgreSQL verification in Phase 3.
- [ ] External: production release signing, App Check, Play requirements, backup/retention, and rollback plan reviewed separately. Preview signing is not production signing.
- [ ] Pending: explicit approval before any production deployment. Do not alter the existing production deployment `dpl_2qzqBpzS5KgGgMhT7G3FtgKcVu3B` as part of preview work.

## Verification log

| Change set | Evidence | Result | Not proven |
| --- | --- | --- | --- |
| Previous web baseline | `npm test`, typecheck, lint, Python, auth invariant, PGlite | Passed as recorded in the session baseline | APK, real OAuth, hosted data, connectors, physical device |
| Current Phase 1 edits | `npm test`: 316 passed / 8 skipped / 0 failed (324 total); Python 31/31; typecheck; ESLint; auth invariant; both PGlite modes; native design/XML/font checks; `npm run build` | Passed locally. Web build emitted existing module-directive warnings; hosted migration skipped with no `DATABASE_URL` | Gradle/APK, Firestore emulator, real OAuth, hosted data, connectors, independent checksum, and physical device |

Update this table after every phase with the exact command, commit, pass/fail counts, artifact digest, and remaining limitations.
