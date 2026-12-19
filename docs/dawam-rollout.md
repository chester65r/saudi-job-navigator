# Dawam phased delivery and verification checklist

Last updated: 2026-12-19

Active branch: `arena/7cfef839-saudi-job-navigator`

Selected order: **native APK first, then web/shared features, with tests after every phase**.

## Status meanings

- **[x] Local:** implemented and checked locally or in the stated CI job. This does not imply a device, OAuth, hosted-data, or production test.
- **[x] Remote:** implemented and checked in the stated remote builder. This does not imply independent artifact retrieval, a device, OAuth, hosted-data, or production test.
- **[ ] Pending:** not implemented, not configured, or not verified.
- **[ ] External:** requires the user’s account, Console configuration, secret, backend, or physical device.

No item below may be described as an end-to-end success until its explicit acceptance evidence exists. Connected apps and available SDKs are not evidence of a working in-app integration.

## Phase 0 — Baseline and safety

- [x] Local: separate native Firebase and web Better Auth/PostgreSQL architectures identified; neither is represented as already unified.
- [x] Local: earlier web baseline passed 116 tests, typecheck, lint, 31 Python tests, auth invariant, and both PGlite modes.
- [x] Local: user-reviewed/user-submitted application workflow and default-deny Firestore ownership rules preserved.
- [x] Local: triaged the push warning against `f7997c2`: both `npm audit` and `npm audit --omit=dev` report 0 vulnerabilities after this PR's dependency updates and overrides. The warning described the default branch, not a new audit finding on this branch.
- [ ] Pending: independently enumerate and remediate the 30 reported default-branch dependency vulnerabilities (1 critical, 20 high, 5 moderate, 4 low). The Dependabot alert API returned HTTP 403 to this integration, so the current-branch clean audit does not prove those default-branch alerts are resolved.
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
- [x] Remote: commit `32a82451078286cc2e0910e87881a504e3eba292` completed Gradle compilation, `testDebugUnitTest`, APK assembly, zipalign, and `apksigner` certificate verification in placeholder deployment `dpl_B4poE3jkUFbwUyoXgzgsmcr1x6AX` (45/45 tasks, `BUILD SUCCESSFUL`). This was a UI-only placeholder build, not independent artifact retrieval or a device test.
- [ ] Pending: compile and run native JVM tests for the latest Firestore URL-deduplication, legacy-LinkedIn, Foundry legacy-cleanup/AI Settings, and follow-up auth/runner edits. The sandbox has no Java runtime. Remote `a283b14` passed Gradle `testDebugUnitTest` and APK assembly, but predates `dd890af`; `npm run check:native-design` is not Kotlin compilation, an Android Keystore/SharedPreferences test, or a device test.
- [ ] Pending: align the remaining job/results/applications/profile/AI screens and launcher artwork; central token changes are not represented as a screen-by-screen visual review.
- [ ] External: physical-device rendering check in Arabic and English, light and dark modes, at phone and large-font sizes.

## Phase 2 — Real native authentication and private synchronization

Follow [the Firebase setup guide](firebase-android-setup.md).

- [ ] External: Firebase project and Android app registered for `com.aistudio.saudijobnav.qxkmtp`. User reports project `dawam-android` and the correct app registration; Console state has not been independently verified.
- [x] Remote: `a283b14` deployment `dpl_BTEyqwjy4zUDkzpiitD6E6Q5sGix` decoded the Preview Firebase/signing values together, passed structural Firebase validation, and reported stable preview signing. Its APK certificate SHA-1 was `1bee8ea92ed98d72a9bbe80fdcb9ffef6260f4a1`. This does not independently verify Firebase/Google Console registration or hosted OAuth.
- [ ] External: stable preview PKCS#12 keystore remains stored only in Preview environment settings; its SHA-1 must remain registered in Firebase/Google. Vercel metadata confirms all four signing variables are Preview-only and the three secrets are sensitive. The restored keystore’s SHA-1 matches the original, and the user reports registering it.
- [x] Remote: `a283b14` supplied and structurally validated real `google-services.json` metadata for project `dawam-android`, the expected package, OAuth client types 1 and 3, an API key, and a mobile SDK app ID; the build was not placeholder mode.
- [ ] External: Google provider enablement, refreshed Console configuration, and real device sign-in remain unverified. Phone-side metadata checks and a remote structural build are not live OAuth evidence.
- [x] Remote: the later valid real-config build superseded malformed-Base64 preview `dpl_AbJdZpcQtFBtnR4EpbTcrBcKRqRn`; no placeholder fallback or secret inspection was used.
- [ ] Pending: repeat the real-config structural build and stable-signing check on the latest head (`56b8c71` and its documentation follow-up).
- [ ] Pending: official Firestore emulator suite passes for this change set. The first real-config attempt stopped before emulator startup because `firebase-tools@16.0.1` requires Java 25+ while JDK 17 was selected; `dd890af` adds a pinned JDK 25 runner, but no emulator result exists yet.
- [ ] External: exact named Firestore database created and `firestore.rules` published; open/test-mode rules are not accepted. **Blocked:** only `(default)` exists, and the Console requests Blaze/billing before adding the required named database. No billing change or default-database substitution has been made.
- [ ] External: App Check debug token registered if enforcement requires it; release reCAPTCHA configuration remains a separate release gate.
- [ ] External: real native Credential Manager Google sign-in, cancellation, sign-out, and repeat sign-in tested on a physical device. No WebView OAuth substitute.
- [ ] External: profile/application create, read, update, delete, restart persistence, and hosted Firebase Console data verified.
- [ ] External: second-account cross-user read/write denial verified on hosted Firestore.

## Phase 3 — Web authentication and hosted private data

- [x] Local: shared path-based preview hosts remain UI-previewable but are denied for auth APIs, popup OAuth, server-function identity resolution, bearer storage, and development fallback. E2B auth requires the exact derived sandbox host and matching connection/forwarded hosts; proxy trust is explicit rather than inferred from `E2B_SANDBOX`. Canonical default-port/trailing-dot handoffs cover the dispatcher, direct popup calls, and direct session verification. OAuth `state` and `oauth_state` cookies use `__Host-` names.
- [x] Local: `dd890af` and `6ffae23` fail closed for bare, embedded, malformed, and wildcard-port host patterns (`*`, `*:443`, `*.example.org:*`, and related forms), with direct regressions in addition to the shared-parent-wildcard and real Better Auth origin tests.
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
| Current Phase 1 edits | `npm test`: 316 passed / 8 skipped / 0 failed (324 total); Python 31/31; typecheck; ESLint; auth invariant; both PGlite modes; native design/XML/font checks; `npm run build` | Passed locally. Web build emitted existing module-directive warnings; hosted migration skipped with no `DATABASE_URL` | Firestore emulator, real OAuth, hosted data, connectors, independent checksum, and physical device |
| `32a82451078286cc2e0910e87881a504e3eba292` remote placeholder build | Vercel `dpl_B4poE3jkUFbwUyoXgzgsmcr1x6AX`; `ALLOW_PLACEHOLDER_FIREBASE=true bash scripts/build-android-preview.sh` | `BUILD SUCCESSFUL`; 45/45 tasks; version `1.2.0` (`3`); APK SHA-256 `840a4498e7851c6ef06927745d260739888fc47d46cc302bdd9544e6816bae9c`; builder certificate SHA-1 `dd35b3185c2d0d52329e5b0b586d6ab0b2e323f6` | Placeholder Firebase only; ephemeral builder signing is not the new stable preview identity; no independent download, installation, Arabic rendering, real OAuth/Firestore/App Check, or connected-device evidence |
| Current security/review edits (working tree) | `npm test`: 326 passed / 8 skipped / 0 failed (334 total); Python 31/31; typecheck; ESLint; auth invariant; both PGlite modes; native-design check; `npm run build`. Live curl probes: shared auth 403, wrong/mismatched sandbox hosts 403, exact matching sandbox host 200/`null`; shared career RPC 403 versus loopback signed-out 401 | Web checks and targeted origin guards passed. Firestore URL lookup duplication was consolidated and legacy scheme-less LinkedIn normalization received a JVM test | No Java runtime was available, so the latest Kotlin edits have not been compiled or run locally. No real OAuth, hosted data, Firestore emulator, independent APK, physical-device, or production result |
| Current auth/native remediation (`f7997c2` local validation) | `npm test`: scripts 203 passed / 8 skipped, TypeScript 143 passed (346 passed / 8 skipped / 0 failed; 354 total); Python 31/31; typecheck; ESLint; auth invariant; native-design; both PGlite modes (`crossUserChecks:true` for auth-on); `npm run build`; `git diff --check`; sensitive-environment-value scan of 13 built client files found none. Live probes: loopback 200/`null`; public-only, mismatched forwarded, attacker, and ambiguous numeric Hosts 403; matching public and trailing-dot public 200/`null`; shared career RPC 403 versus loopback signed-out 401; shared auth status 403 | Web checks and real-module Better Auth dispatcher/direct-popup/direct-session/OAuth-state regressions passed. Unowned device-wide Foundry material is no longer imported into the first UID; cleanup has retry handling, AI Settings has a re-entry notice, and decrypt failures preserve ciphertext. Hosted migration skipped with no `DATABASE_URL`; PGlite emitted a non-fatal WebSocket port-in-use warning | No Java runtime is available locally, so the latest Kotlin and Compose edits were not compiled or run locally. No real OAuth, hosted data, Firestore emulator, independent APK, physical-device, or production result |
| `f7997c2` post-push resume | `npm audit` and `npm audit --omit=dev`: 0 vulnerabilities. Vercel web deployments `dpl_A2kPrTLzz8EVVPK54AkpQenQkEFT` and `dpl_B69vTKuXTpfs8ei7sERdofg1AgwE`: READY for `f7997c2`; their HTTP endpoints are Vercel-SSO protected. Android preview `dpl_AbJdZpcQtFBtnR4EpbTcrBcKRqRn`: ERROR before Gradle after `base64: invalid input` while decoding `GOOGLE_SERVICES_JSON_B64`. Required Actions runs `50468570797` and `50468570825`: failed on attempt 2 with empty step lists before runner assignment; Gitar classifies Azure `BlobNotFound` infrastructure. Gitar and SonarCloud pass; Strix review remained pending at this checkpoint | Confirms the pushed web artifact and clean current-branch dependency audit. Gitar reported no commits after `f7997c2`, so its stale legacy-settings finding could not receive a fresh review yet | No Kotlin compilation/APK, real Firebase configuration validation, hosted OAuth/database/Firestore/App Check, independent artifact download, physical-device test, or production approval. Default-branch Dependabot alerts remain separately unverified because the alert API returned HTTP 403 |
| Firebase/preview setup checkpoint | Vercel Preview metadata for four signing values plus `GOOGLE_SERVICES_JSON_B64`; user-reported Console steps; phone-side non-secret JSON metadata checks | All five variables have the intended Preview targets and sensitive types where required. Restored keystore SHA-1 matches `1B:EE:8E:A9:2E:D9:8D:72:A9:BB:E8:0F:DC:B9:FF:EF:62:60:F4:A1` | This was an earlier checkpoint; later `a283b14` tested the values together structurally. Required named Firestore database is blocked by Blaze/billing; only `(default)` exists. No live OAuth, Firestore, App Check, or device result |
| `e5b07848c79762df65e0f3b13be11e58c5151811` auth fix | `npm test`: scripts 203 passed / 8 skipped, TypeScript 148 passed (351 passed / 8 skipped / 0 failed; 359 total); Python 31/31; typecheck; ESLint; auth/native-design; both PGlite modes; disposable PostgreSQL 18.4; `npm run build`; `git diff --check` | Shared-preview wildcard/origin/base-URL regressions and local web checks passed. Build transformed 1,931 client and 336 SSR modules; migration skipped with no `DATABASE_URL` | No current-head real-config Android/Firestore result, hosted OAuth/PostgreSQL, browser E2E, independent APK, physical device, or production approval |
| `a283b14ffa2b61cc0a9aed3ffd5611233ff09500` real-config remote build | Vercel `dpl_BTEyqwjy4zUDkzpiitD6E6Q5sGix`; explicit install/native-design/web-build/Android/Firestore command | Android Gradle `BUILD SUCCESSFUL` (45/45 tasks), including `testDebugUnitTest` and `assembleDebug`; real package `com.aistudio.saudijobnav.qxkmtp`, version `1.2.0` (`3`); APK SHA-256 `c1f908feb8061d160064d2239a42786d7c929ac12f0b5524709b7a3465cd2006`; signing SHA-1 `1bee8ea92ed98d72a9bbe80fdcb9ffef6260f4a1`. Deployment terminal state is `ERROR`: Firestore stopped before startup because Firebase Tools 16 requires Java 25+ and the command selected JDK 17 | This predates `e5b0784`/`dd890af`; no emulator test, independent APK download/checksum, device install, live OAuth/Firestore/App Check, or hosted PostgreSQL result |
| `dd890af0857564804b2675b6020824f4bc6bc7ee` follow-up | `npm test`: scripts 203 passed / 8 skipped, TypeScript 149 passed (352 passed / 8 skipped / 0 failed; 360 total); Python 31/31; typecheck; ESLint; auth/native-design; both PGlite modes; disposable PostgreSQL 18.4; `npm run build`; `git diff --check`; `bash -n` for both shell runners | Bare/embedded/malformed wildcard regressions passed. Added pinned Temurin 25.0.5.1 Firestore runner (SHA-256 `760f91b22c3efc9bd1b64ff950598231be82928cc807e30691a0e7a2995a62c0`) and optional `RUN_FIRESTORE_TESTS=true` builder integration; CI keeps Android on JDK 17 and selects JDK 25 for Firestore. Stub smoke tests verified JDK selection/rejection only | No actual JDK download or Firestore emulator execution in the sandbox; no latest-head remote APK, hosted OAuth/database, browser E2E, independent artifact, device, or production result |
| `6ffae23f30e85a9a0e0acce5d2ba81273eeb52eb` wildcard-port follow-up | Same full local command set as `dd890af`: 360 tests total (352 passed / 8 skipped / 0 failed), Python 31/31, typecheck, ESLint, auth/native-design, both PGlite modes, disposable PostgreSQL 18.4, production build, and diff checks | Whole-pattern parser wrapping now rejects malformed wildcard ports as well as bare/embedded forms; valid unrelated `*.example.org:443` remains allowed and shared `*.grok.mil:443` is rejected. Deployment `dpl_CrRhe2qqFhU2jajcqi9LgH144gz3` for the prior head was deliberately canceled when this superseding fix was made | No real-config Android/Firestore result; the subsequent automatic web result is recorded at `108d5e0` below. No actual Firestore emulator, hosted OAuth/database, browser E2E, independent artifact, device, or production result |
| `108d5e0bccb4618ef2f3de2601729466492f92b9` automatic web deployment | Vercel `dpl_8FwKTKeA5B5dWk7xga4zwefvveAj`; normal automatic install/build command | READY/STAGED for the documentation head containing `6ffae23`; remote Nitro selected `nodejs24.x` and the client build transformed 1,931 modules. The separate explicit full deployment `dpl_3VVLryRdSEdbFTnAs8qZyUarfSmN` was canceled during dependency installation when reviewer fixes superseded it | Automatic deployment did not run Android or Firestore. Hosted endpoints remain Vercel-SSO protected; no hosted auth, latest-script APK/emulator, independent artifact, device, or production result |
| `56b8c71c7ea60096b294e85bf99d318f3025de25` builder review fixes | Same full local command set: 360 tests total (352 passed / 8 skipped / 0 failed), Python 31/31, typecheck, ESLint, auth/native-design, both PGlite modes, disposable PostgreSQL 18.4, production build, shell syntax, and diff checks | `RUN_FIRESTORE_TESTS` is validated before any build work. JDK extraction uses a PID-specific staging directory and renames only after successful extraction. Stub tests confirmed early rejection, failed-extraction cleanup/retry, and successful rename; no real JDK or emulator ran | No terminal remote result for this head; no actual Firestore emulator, hosted OAuth/database, browser E2E, independent artifact, device, or production result |

Update this table after every phase with the exact command, commit, pass/fail counts, artifact digest, and remaining limitations.
