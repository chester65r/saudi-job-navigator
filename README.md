
# Dawam — Saudi Job Navigator

> English first, followed by the full Arabic guide / النسخة العربية الكاملة في الأسفل.

---

## English

Dawam contains two related implementations: a native Android application written in Kotlin and Jetpack Compose, and the Dawam web application documented below. They share product goals and design tokens but currently use different authentication/database backends; they are not represented as already unified. The native app helps a signed-in user search Saudi job portals, import job listings, prepare application material, and track application progress.

See the [phased delivery checklist](docs/dawam-rollout.md) for exactly what is implemented, tested, externally configured, and still pending. Follow the [Firebase Android setup guide](docs/firebase-android-setup.md) before requesting a login-capable APK.

### Current architecture

- **Android:** Kotlin, Jetpack Compose, Navigation Compose, AndroidX lifecycle and Credential Manager.
- **Authentication and data:** Firebase Authentication and user-scoped Cloud Firestore documents.
- **AI:** A shared provider router can use Microsoft Foundry or Firebase AI Logic / Gemini for job import, job matching, cover letters, outreach, career advice, interview preparation, search recommendations, and application-pipeline analysis. If Foundry is selected but a request fails, Gemini is used as fallback.
- **Live listings:** Optional JSearch integration. The app also supports portal deep links, manual job import, and exact-URL duplicate protection in the user-scoped application repository.
- **Local AI credentials:** The Foundry API key is encrypted with Android Keystore and stays on the device. Separate phone, email, and LinkedIn profile fields are not added to routine AI prompts; the app appends the saved contact signature locally to cover letters. The job context and CV summary needed for a requested task are still sent to the selected provider. For a publicly distributed product, use an authenticated server-side proxy instead of shipping a provider key in a mobile client.

### AI provider setup

1. Open the **AI** tab in the app.
2. Choose Google Gemini or Microsoft Foundry.
3. For Foundry, enter your own HTTPS resource endpoint ending in `.openai.azure.com` or `.services.ai.azure.com`, then enter the exact deployment name configured in that resource.
4. Enter the Foundry API key and save. The key is encrypted with an Android Keystore AES-GCM key; it is never stored in the repository.
5. If a Foundry request fails, the same task automatically falls back to Gemini.

The resource endpoint and deployment fields are intentionally blank: enter the endpoint and exact deployment name shown in your Foundry resource. No legacy endpoint or credentials are embedded, and a model catalog name and deployment name are not necessarily identical.

### Build requirements

- JDK 17
- Android SDK 36
- Gradle wrapper 9.3.1
- Android Gradle Plugin 9.1.1
- Kotlin Gradle Plugin 2.4.21

#### Firebase

The Firebase Google Services plugin expects `app/google-services.json`. Download the configuration for application ID `com.aistudio.saudijobnav.qxkmtp` from the Firebase Console and place it at `app/google-services.json`. It is intentionally ignored by Git.

The GitHub Actions build can use the `GOOGLE_SERVICES_JSON_B64` repository secret. When absent, CI generates a temporary placeholder config for compile checks only; that placeholder cannot authenticate to Firebase. Run `npm run check:firebase` to validate the package and web OAuth client structure without printing API keys or client IDs. Structural validation does not replace a real device OAuth/Firestore test.

Remote Firebase-connected preview builds also require a stable PKCS#12 preview certificate and its private Preview environment values. The builder reports the certificate fingerprints and refuses an unstable connected remote build. See the setup guide for the one-time uninstall required when replacing the old ephemerally signed UI-only APK.

#### JSearch (optional)

Configure live JSearch access in **AI → JSearch** using your own RapidAPI key. The key is encrypted with Android Keystore and stored only on that device; no developer/shared JSearch key is compiled into the APK. The key is sent to RapidAPI when you request live listings and can be extracted from a compromised or rooted device while the app is in use. For a broadly distributed product, prefer an authenticated server-side proxy with per-user rate limits.

#### Release signing

Local debug builds use Gradle's standard local debug signing configuration. Remote connected previews can use the stable `PREVIEW_STORE_FILE` / `PREVIEW_KEYSTORE_B64` flow documented in the Firebase guide; preview signing is not production signing. Release builds are signed only when all of these Gradle properties or environment variables are provided:

- `RELEASE_STORE_FILE`
- `RELEASE_STORE_PASSWORD`
- `RELEASE_KEY_ALIAS`
- `RELEASE_KEY_PASSWORD`

Do not commit a keystore or its passwords. Without release signing values, the release APK is unsigned and is not ready for installation.

### Web Application (Dawam / TanStack Start)

- **Frontend & Server:** React 19, TanStack Start, Vite, Tailwind CSS (`src/components/dawam-app.tsx`).
- **Database & Auth:** PostgreSQL (via `DATABASE_URL`) or embedded PGlite in local dev, with Better Auth (`src/lib/auth/server.ts`, supporting Grok broker OAuth or standalone `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`) and migrations in `migrations/`.
- **Internal AI Analysis:** `src/lib/ai-analyzer.ts` and `src/lib/assist.ts` try Vercel AI Gateway (`AI_GATEWAY_API_KEY`, `google/gemini-2.5-flash`), then Google Gemini (`GEMINI_API_KEY`), then xAI (`XAI_API_KEY`). Without a key, job/pipeline analysis is deterministic and local, and drafting is unavailable. Live job search (`src/lib/live-jobs.ts`) still needs `XAI_API_KEY`.
- **Career-Ops Integration:** `src/lib/chimera-client.ts` connects the web UI to `chimera_api.py` (`CHIMERA_API_URL`, `CHIMERA_API_TOKEN`) and persists applications/evaluations via `src/lib/career-server.ts`.
- **Commands:** Node.js 24.12+ is required. Run `npm run dev`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, or build standalone via `Dockerfile`.

#### Web auth and deployment

1. Start from `.env.example`. Set a random `BETTER_AUTH_SECRET`, `VITE_AUTH_ENABLED=true`, a real database, and either the Grok broker credentials or standalone Google credentials. Auth-disabled mode is local-only: setting `DATABASE_URL` while auth is disabled fails closed instead of sharing a development identity. The development identity is also forbidden on shared preview origins, regardless of the build flag.
2. Set `BETTER_AUTH_URL` to the public app origin, optionally including a mount such as `https://jobs.example.com/saudi`. A full URL ending in `/api/auth` is also accepted. Register the resulting `<mount>/api/auth/callback/<provider>` URL with the provider. For a custom-mounted browser build, set `VITE_AUTH_BASE_URL` to the same-origin full auth endpoint.
3. `preview.grok.genai.mil`, `preview.grok.mil`, and `preview.grokgsac.com` remain available for **UI path previews only**. Their path prefixes can be shared by multiple apps, so `/api/auth`, popup OAuth, server-function session resolution, bearer storage, and the development fallback are denied there. Use a dedicated HTTPS app origin for sign-in.
4. Additional callback hosts use `BETTER_AUTH_ALLOWED_HOSTS`. E2B auth defaults to the exact `8080-<E2B_SANDBOX_ID>.e2b.app` host when that server metadata is present; wildcard preview hosts are not enabled by default, and a different sandbox host fails closed. If a proxy strips the mount, it must supply the validated `X-Forwarded-Prefix`. Unknown prefixes are not guessed.
5. Set `AUTH_TRUST_PROXY_HEADERS=true` only when a trusted reverse proxy supplies both `X-Forwarded-Host` and `X-Forwarded-Proto` and preserves the same public `Host` (apart from a default port). Mismatched connection/forwarded hosts are rejected. Trust is never inferred from `E2B_SANDBOX` or other platform metadata. Without an explicitly trusted proxy, forwarded-header auth requests are rejected and preview OAuth may be unavailable; do not enable this setting merely to make a preview work.
6. Session and both OAuth state storage cookies (`state` and `oauth_state`) use `__Host-` names with Secure, `Path=/`, and no Domain attribute. Apply migrations with `npm run db:migrate`. Migration discovery is intentionally non-recursive, so auth deployments need the top-level `migrations/0001_auth.sql` as well as the later top-level migrations.

Dummy provider values are useful only for testing URL generation; they do not verify a real OAuth callback or provider-issued account link. The disposable PostgreSQL/browser suites use manually created users and signed session cookies to verify session enforcement and per-user isolation; they are not OAuth tests. Never commit real provider or database credentials.

### Career Operations evaluation (`chimera_api.py` / `career_ops_engine.py`)

The Python Career Operations Engine and local ingestion pipeline are deterministic screening and record-keeping components; they do not submit applications or contact employers. `PATH_A_AUTO` means eligibility checks passed only. Every external action still requires explicit user approval and a separate confirmation record.

Target roles, excluded employers, blocked domains and claim checks are personal, so they are not in this repository. Copy `career_ops_policy.example.json` to a private location, fill it in, and set `CAREER_OPS_POLICY_PATH` to it. Without a policy the engine still runs, but it never returns `PATH_A_AUTO`; an unreadable or misspelled policy is an error rather than being ignored.

Run the regression suite with:

```bash
python3 -m unittest -v test_career_ops.py test_chimera_job_pipeline.py test_chimera_api.py
```

The optional HTTP evaluation API binds to `127.0.0.1` by default, exposes only `/health` and authenticated `/career/evaluate`, and requires a `CHIMERA_API_TOKEN` of at least 32 characters. Generate and provide the token through a secret manager or secure local environment; never commit it. The included server is plain HTTP and is not suitable for direct remote exposure. Remote use requires a properly configured HTTPS-terminating reverse proxy, network controls, and secret provisioning. The Android client class is not yet connected to a screen or given a production token provider/backend URL.

The ingestion pipeline uses the Career Operations database directly and keeps rejected or invalid listings out of the jobs table. Its batch idempotency keys are durable; an interrupted batch is intentionally left marked for operator review rather than replayed automatically. Optional CHIMERA orchestration runtime modules are not included, so this is not a verified end-to-end CHIMERA OS integration.

### Safe application workflow

The Android application prepares content and opens the official application destination. It does not silently submit job applications. Review generated answers and confirm each application yourself.

### Development notes

- Run web unit tests, lint, and type checking with `npm test`, `npm run lint`, and `npm run typecheck`.
- Run `npm run check:native-design` to compare native and web design tokens and verify bundled font/license contracts. Run `npm run check:firebase` when the real ignored Firebase file is present.
- Run both embedded-database modes with `npm run check:pglite`.
- Run the disposable real-PostgreSQL suite with `npm run check:postgres`. It creates and removes its own cluster; no external database is read or modified.
- Install Playwright Chromium with `npx playwright install chromium`, then run `npm run check:postgres:browser` and `npm run test:e2e`. The first command additionally checks signed-in Alice/Bob workspace isolation in Chromium using manual fixtures, not Google OAuth. `CHROME_PATH` can select an existing Chromium binary.
- Run the Firestore rules suite with `npm ci && npm run test:firestore` (requires JDK 17 for the official emulator).
- Run Android checks with `./gradlew :app:testDebugUnitTest :app:assembleDebug`.
- On a Linux x86_64 builder, `bash scripts/build-android-preview.sh` runs the debug tests, assembles and signature-checks an APK, and writes it to the ignored `artifacts/` directory. Provide the real `app/google-services.json` or `GOOGLE_SERVICES_JSON_B64`. `ALLOW_PLACEHOLDER_FIREBASE=true` explicitly creates a UI-only debug build; placeholder Firebase sign-in and Firestore do not work. The script refuses production deployments.
- Build the standalone Node image with `docker build -t dawam-local .`. For an explicit local demo only, run `docker run --rm -p 8080:8080 -e VITE_AUTH_ENABLED=false dawam-local`; do not expose auth-disabled mode as a multi-user deployment. The image uses Nitro's `node-server` preset and installs production dependencies for its startup migrator.
- Keep personal contact details in the user's private profile, not in source code.
- Never commit API keys, Firebase configuration, signing keys, or local environment files.
- Generated Gradle caches and build outputs are ignored.

---

## العربية

دوام (Dawam) يتضمن تطبيق أندرويد أصليًا مكتوبًا بلغة Kotlin مع Jetpack Compose، وتطبيق ويب موضحًا في القسم الإنجليزي. يشتركان في أهداف المنتج ورموز التصميم لكنهما يستخدمان حاليًا مصادقة وقاعدتي بيانات مختلفتين، ولا يُقدَّمان على أنهما موحّدان بالفعل. يساعد تطبيق أندرويد المستخدم المسجّل الدخول على البحث في بوابات التوظيف السعودية، واستيراد إعلانات الوظائف، وتجهيز مواد التقديم، ومتابعة حالة كل طلب.

### البنية الحالية

- **أندرويد:** Kotlin وJetpack Compose وNavigation Compose ومكتبات AndroidX وCredential Manager.
- **المصادقة والبيانات:** Firebase Authentication ومستندات Firestore خاصة بكل مستخدم.
- **الذكاء الاصطناعي:** موجّه مزوّدين مشترك يمكنه استخدام Microsoft Foundry أو Firebase AI Logic / Gemini لاستيراد الوظائف، وتحليل التوافق، وكتابة رسائل التقديم، ورسائل التواصل، والنصائح المهنية، وتحضير المقابلات، وتوصيات البحث، وتحليل مسار الطلبات. إذا فشل طلب Foundry فسيُستخدم Gemini تلقائيًا كبديل.
- **الوظائف الحية:** تكامل اختياري مع JSearch. كما يدعم التطبيق روابط البوابات العميقة، والاستيراد اليدوي، وحماية من التكرار عبر رابط الوظيفة بالضبط داخل سجل الطلبات الخاص بالمستخدم.
- **مفاتيح الذكاء الاصطناعي المحلية:** مفتاح Foundry مشفّر بمفتاح Android Keystore ويبقى على الجهاز فقط. حقول الهاتف والبريد ولينكدإن لا تُضاف إلى طلبات الذكاء الاصطناعي الروتينية؛ يضيف التطبيق توقيع التواصل المحفوظ محليًا إلى رسائل التقديم. سياق الوظيفة وملخص السيرة المطلوبان للمهمة يُرسلان للمزوّد المختار. عند التوزيع العام للمنتج، استخدم وسيطًا (proxy) من جانب الخادم بدلًا من تضمين مفتاح المزوّد في تطبيق الجوال.

### إعداد مزوّد الذكاء الاصطناعي

1. افتح تبويب **AI** داخل التطبيق.
2. اختر Google Gemini أو Microsoft Foundry.
3. بالنسبة لـ Foundry، أدخل نقطة نهاية HTTPS الخاصة بموردك والمنتهية بـ `.openai.azure.com` أو `.services.ai.azure.com`، ثم أدخل اسم النشر (Deployment) المضبوط في ذلك المورد بالضبط.
4. أدخل مفتاح Foundry API واحفظه. يُشفَّر المفتاح بمفتاح AES-GCM من Android Keystore ولا يُخزَّن في المستودع أبدًا.
5. إذا فشل طلب Foundry، تنتقل المهمة نفسها تلقائيًا إلى Gemini.

حقل نقطة النهاية وحقل النشر فارغان عمدًا: أدخل نقطة النهاية واسم النشر الظاهرين في مورد Foundry لديك بالضبط. لا توجد نقطة نهاية قديمة أو بيانات اعتماد مضمّنة، واسم النموذج في الكتالوج واسم النشر ليسا بالضرورة متطابقين.

### متطلبات البناء

- JDK 17
- حزمة Android SDK 36
- غلاف Gradle 9.3.1
- إضافة Android Gradle Plugin 9.1.1
- إضافة Kotlin Gradle Plugin 2.4.21

#### Firebase

تتوقع إضافة Google Services وجود الملف `app/google-services.json`. نزّل إعدادات معرّف التطبيق `com.aistudio.saudijobnav.qxkmtp` من Firebase Console وضعها في `app/google-services.json`. الملف مستثنى من Git عمدًا.

يمكن لإجراء البناء على GitHub Actions استخدام سر المستودع `GOOGLE_SERVICES_JSON_B64`. وعند غيابه، يُنشئ CI إعدادات مؤقتة للتحقق من الترجمة فقط، ولا يمكنها المصادقة على Firebase.

#### JSearch (اختياري)

فعّل الوصول الحي إلى JSearch من **AI → JSearch** باستخدام مفتاح RapidAPI الخاص بك. يُشفَّر المفتاح بـ Android Keystore ويُخزَّن على ذلك الجهاز فقط؛ لا يوجد مفتاح تطوير/مشترك مضمّن في حزمة APK. يُرسَل المفتاح إلى RapidAPI عند طلب الوظائف الحية، ويمكن استخراجه من جهاز مخترق أو فيه صلاحيات جذر أثناء الاستخدام. عند التوزيع الواسع، يُفضَّل وسيط من جانب الخادم مصادق مع حدود طلب لكل مستخدم.

#### توقيع إصدار Release

بناءات Debug تستخدم إعداد توقيع Gradle المحلي القياسي. أما بناءات Release فلن تكون موقّعة إلا عند توفير جميع خصائص Gradle أو متغيرات البيئة التالية:

- `RELEASE_STORE_FILE`
- `RELEASE_STORE_PASSWORD`
- `RELEASE_KEY_ALIAS`
- `RELEASE_KEY_PASSWORD`

لا ترفع ملف keystore أو كلمات المرور الخاصة به إلى المستودع. بدون قيم التوقيع، تكون حزمة release غير موقّعة وغير جاهزة للتثبيت.

### تقييم Career Operations (تجريبي، غير مربوط بواجهة التطبيق)

محرك Career Operations بلغة Python ومسار الاستيعاب المحلي مكوّنات حتمية للفرز وحفظ السجلات؛ فهي لا تقدّم الطلبات ولا تتصل بأصحاب العمل. `PATH_A_AUTO` تعني فقط أن فحوصات الأهلية قد نجحت. وكل إجراء خارجي ما زال يتطلب موافقة صريحة من المستخدم وسجل تأكيد منفصلًا.

قوائم المسميات المستهدفة وأصحاب العمل المستبعدين والنطاقات المحظورة شخصية، لذلك ليست في هذا المستودع. انسخ `career_ops_policy.example.json` إلى مكان خاص واملأه، ثم اضبط `CAREER_OPS_POLICY_PATH` على مساره. بدون هذا الملف لا يعيد المحرك `PATH_A_AUTO` أبدًا.

شغّل حزمة اختبارات الانحدار بالأمر:

```bash
python3 -m unittest -v test_career_ops.py test_chimera_job_pipeline.py test_chimera_api.py
```

واجهة التقييم HTTP الاختيارية ترتبط بـ `127.0.0.1` افتراضيًا، وتكشف فقط المسارين `/health` و`/career/evaluate` المحمي بالمصادقة، وتتطلب رمز `CHIMERA_API_TOKEN` بطول 32 محرفًا على الأقل. أنشئ الرمز ومرّره عبر مدير أسرار أو بيئة محلية آمنة، ولا ترفعه أبدًا إلى المستودع. الخادم المرفق هو HTTP صريح وغير مناسب للتعريض عن بُعد مباشرة؛ الاستخدام عن بُعد يتطلب وسيط HTTPS عكسيًا مضبوطًا، وضوابط شبكة، وتوفيرًا آمنًا للأسرار. فئة عميل أندرويد غير مربوطة بعد بأي شاشة ولا تتوفر لها قيم رمز/رابط خادم للإنتاج.

مسار الاستيعاب يستخدم قاعدة بيانات Career Operations مباشرة ويحفظ القوائم المرفوضة أو غير الصالحة بعيدًا عن جدول الوظائف. مفاتيح الجَمع (Idempotency) للدفعات دائمة؛ الدفعة المتقطعة تُترك عمدًا للمراجعة اليدوية ولا تُعاد تلقائيًا. وحدات التشغيل الاختيارية لـ CHIMERA OS غير مضمّنة، لذا فهذا ليس تكاملًا شاملًا موثقًا معها.

### سير عمل التقديم الآمن

يجهّز التطبيق المحتوى ويفتح جهة التقديم الرسمية فقط؛ فهو لا يقدّم طلبات التوظيف بصمت. راجع الإجابات المولّدة وأكّد كل طلب بنفسك.

### ملاحظات التطوير

- شغّل اختبارات الويب وفحص الأنواع بأوامر `npm test` و`npm run lint` و`npm run typecheck`.
- شغّل وضعي قاعدة البيانات المضمّنة بأمر `npm run check:pglite`.
- شغّل مجموعة PostgreSQL الحقيقية المؤقتة بأمر `npm run check:postgres`. تنشئ المجموعة ثم تحذفها ولا تقرأ أي قاعدة خارجية أو تعدّلها.
- ثبّت Chromium بأمر `npx playwright install chromium`، ثم شغّل `npm run check:postgres:browser` و`npm run test:e2e`. يتحقّق الأمر الأول أيضاً في المتصفح من عزل ملفي Alice وBob بجلسات اختبار موقّعة يدوياً، وليس عبر Google OAuth.
- شغّل اختبارات قواعد Firestore بأمر `npm ci && npm run test:firestore` (يتطلب JDK 17 للمحاكي الرسمي).
- شغّل فحوصات أندرويد بأمر `./gradlew :app:testDebugUnitTest :app:assembleDebug`.
- على بيئة بناء Linux x86_64 يشغّل الأمر `bash scripts/build-android-preview.sh` اختبارات debug وينشئ APK ويتحقّق من توقيعه داخل مجلد `artifacts/` المتجاهل. قدّم ملف `app/google-services.json` الحقيقي أو `GOOGLE_SERVICES_JSON_B64`. ويُنشئ `ALLOW_PLACEHOLDER_FIREBASE=true` نسخة debug للواجهة فقط؛ ولا يعمل تسجيل الدخول أو Firestore بالإعدادات المؤقتة. يرفض السكربت deployments الخاصة بالإنتاج.
- ابنِ صورة Node المستقلة بأمر `docker build -t dawam-local .`. وللعرض المحلي الصريح فقط شغّلها بأمر `docker run --rm -p 8080:8080 -e VITE_AUTH_ENABLED=false dawam-local`؛ لا تكشف وضع المصادقة المعطّل كتطبيق متعدد المستخدمين. تستخدم الصورة إعداد Nitro ‏`node-server` وتثبّت اعتماديات التشغيل لترحيل قاعدة البيانات عند البدء.
- أبقِ بيانات التواصل الشخصية في ملف المستخدم الخاص، وليس في الشيفرة المصدرية.
- لا ترفع أبدًا مفاتيح API أو إعدادات Firebase أو مفاتيح التوقيع أو ملفات البيئة المحلية.
- ذاكرة Gradle المؤقتة ومخرجات البناء مستثناة من المستودع.