
# وظيفتي — Saudi Job Navigator (Android)

> English first, followed by the full Arabic guide / النسخة العربية الكاملة في الأسفل.

---

## English

Saudi Job Navigator is a native Android application written in Kotlin and Jetpack Compose. It helps a signed-in user search Saudi job portals, import job listings, prepare application material, and track application progress.

### Current architecture

- **Android:** Kotlin, Jetpack Compose, Navigation Compose, AndroidX lifecycle and Credential Manager.
- **Authentication and data:** Firebase Authentication and user-scoped Cloud Firestore documents.
- **AI:** A shared provider router can use Microsoft Foundry or Firebase AI Logic / Gemini for job import, job matching, cover letters, outreach, career advice, interview preparation, search recommendations, and application-pipeline analysis. If Foundry is selected but a request fails, Gemini is used as fallback.
- **Live listings:** Optional JSearch integration. The app also supports portal deep links, manual job import, and exact-URL duplicate protection in the user-scoped application repository.
- **Local AI credentials:** The Foundry API key is encrypted with Android Keystore and stays on the device. Separate phone, email, and LinkedIn profile fields are not added to routine AI prompts; the app appends the saved contact signature locally to cover letters. The job context and CV summary needed for a requested task are still sent to the selected provider. For a publicly distributed product, use an authenticated server-side proxy instead of shipping a provider key in a mobile client.

### AI provider setup

1. Open the **AI** tab in the app.
2. Choose Google Gemini or Microsoft Foundry.
3. For Foundry, keep the prefilled resource endpoint or replace it with your Foundry HTTPS endpoint, then enter the exact deployment name configured in that resource.
4. Enter the Foundry API key and save. The key is encrypted with an Android Keystore AES-GCM key; it is never stored in the repository.
5. If a Foundry request fails, the same task automatically falls back to Gemini.

The resource endpoint is prefilled from the previous Velocity Agent implementation. The deployment field is intentionally blank: enter the exact deployment name shown in your Foundry resource. A model catalog name and a deployment name are not necessarily identical.

### Build requirements

- JDK 17
- Android SDK 36
- Gradle wrapper 9.3.1
- Android Gradle Plugin 9.1.1
- Kotlin Gradle Plugin 2.4.21

#### Firebase

The Firebase Google Services plugin expects `app/google-services.json`. Download the configuration for application ID `com.aistudio.saudijobnav.qxkmtp` from the Firebase Console and place it at `app/google-services.json`. It is intentionally ignored by Git.

The GitHub Actions build can use the `GOOGLE_SERVICES_JSON_B64` repository secret. When absent, CI generates a temporary placeholder config for compile checks only; that placeholder cannot authenticate to Firebase.

#### JSearch (optional)

Configure live JSearch access in **AI → JSearch** using your own RapidAPI key. The key is encrypted with Android Keystore and stored only on that device; no developer/shared JSearch key is compiled into the APK. The key is sent to RapidAPI when you request live listings and can be extracted from a compromised or rooted device while the app is in use. For a broadly distributed product, prefer an authenticated server-side proxy with per-user rate limits.

#### Release signing

Debug builds use Gradle's standard local debug signing configuration. Release builds are signed only when all of these Gradle properties or environment variables are provided:

- `RELEASE_STORE_FILE`
- `RELEASE_STORE_PASSWORD`
- `RELEASE_KEY_ALIAS`
- `RELEASE_KEY_PASSWORD`

Do not commit a keystore or its passwords. Without release signing values, the release APK is unsigned and is not ready for installation.

### Web Application (Dawam / TanStack Start)

- **Frontend & Server:** React 19, TanStack Start, Vite, Tailwind CSS (`src/components/dawam-app.tsx`).
- **Database & Auth:** PostgreSQL (via `DATABASE_URL`) or embedded PGlite in local dev, with Better Auth (`src/lib/auth/server.ts`, supporting Grok broker OAuth or standalone `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`) and migrations in `migrations/`.
- **Internal AI Analysis:** `src/lib/ai-analyzer.ts` and `src/lib/assist.ts` support Google Gemini (`GEMINI_API_KEY`), xAI (`XAI_API_KEY`), and deterministic local job/pipeline analysis when no external key is set.
- **Career-Ops Integration:** `src/lib/chimera-client.ts` connects the web UI to `chimera_api.py` (`CHIMERA_API_URL`, `CHIMERA_API_TOKEN`) and persists applications/evaluations via `src/lib/career-server.ts`.
- **Commands:** `npm run dev`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, or build standalone via `Dockerfile`.

### Career Operations evaluation (`chimera_api.py` / `career_ops_engine.py`)

The Python Career Operations Engine and local ingestion pipeline are deterministic screening and record-keeping components; they do not submit applications or contact employers. `PATH_A_AUTO` means eligibility checks passed only. Every external action still requires explicit user approval and a separate confirmation record.

Run the regression suite with:

```bash
python3 -m unittest -v test_career_ops.py test_chimera_job_pipeline.py test_chimera_api.py
```

The optional HTTP evaluation API binds to `127.0.0.1` by default, exposes only `/health` and authenticated `/career/evaluate`, and requires a `CHIMERA_API_TOKEN` of at least 32 characters. Generate and provide the token through a secret manager or secure local environment; never commit it. The included server is plain HTTP and is not suitable for direct remote exposure. Remote use requires a properly configured HTTPS-terminating reverse proxy, network controls, and secret provisioning. The Android client class is not yet connected to a screen or given a production token provider/backend URL.

The ingestion pipeline uses the Career Operations database directly and keeps rejected or invalid listings out of the jobs table. Its batch idempotency keys are durable; an interrupted batch is intentionally left marked for operator review rather than replayed automatically. Optional CHIMERA orchestration runtime modules are not included, so this is not a verified end-to-end CHIMERA OS integration.

### Safe application workflow

The Android application prepares content and opens the official application destination. It does not silently submit job applications. Review generated answers and confirm each application yourself.

### Development notes

- Run the Firestore rules suite with `npm ci && npm run test:firestore` (requires JDK 17 for the emulator).
- Run Android checks with `./gradlew :app:testDebugUnitTest :app:assembleDebug`.
- Keep personal contact details in the user's private profile, not in source code.
- Never commit API keys, Firebase configuration, signing keys, or local environment files.
- Generated Gradle caches and build outputs are ignored.

---

## العربية

وظيفتي (Saudi Job Navigator) هو تطبيق أندرويد أصيغ مكتوب بلغة Kotlin مع Jetpack Compose. يساعد المستخدم المسجّل الدخول على البحث في بوابات التوظيف السعودية، واستيراد إعلانات الوظائف، وتجهيز مواد التقديم، ومتابعة حالة كل طلب.

### البنية الحالية

- **أندرويد:** Kotlin وJetpack Compose وNavigation Compose ومكتبات AndroidX وCredential Manager.
- **المصادقة والبيانات:** Firebase Authentication ومستندات Firestore خاصة بكل مستخدم.
- **الذكاء الاصطناعي:** موجّه مزوّدين مشترك يمكنه استخدام Microsoft Foundry أو Firebase AI Logic / Gemini لاستيراد الوظائف، وتحليل التوافق، وكتابة رسائل التقديم، ورسائل التواصل، والنصائح المهنية، وتحضير المقابلات، وتوصيات البحث، وتحليل مسار الطلبات. إذا فشل طلب Foundry فسيُستخدم Gemini تلقائيًا كبديل.
- **الوظائف الحية:** تكامل اختياري مع JSearch. كما يدعم التطبيق روابط البوابات العميقة، والاستيراد اليدوي، وحماية من التكرار عبر رابط الوظيفة بالضبط داخل سجل الطلبات الخاص بالمستخدم.
- **مفاتيح الذكاء الاصطناعي المحلية:** مفتاح Foundry مشفّر بمفتاح Android Keystore ويبقى على الجهاز فقط. حقول الهاتف والبريد ولينكدإن لا تُضاف إلى طلبات الذكاء الاصطناعي الروتينية؛ يضيف التطبيق توقيع التواصل المحفوظ محليًا إلى رسائل التقديم. سياق الوظيفة وملخص السيرة المطلوبان للمهمة يُرسلان للمزوّد المختار. عند التوزيع العام للمنتج، استخدم وسيطًا (proxy) من جانب الخادم بدلًا من تضمين مفتاح المزوّد في تطبيق الجوال.

### إعداد مزوّد الذكاء الاصطناعي

1. افتح تبويب **AI** داخل التطبيق.
2. اختر Google Gemini أو Microsoft Foundry.
3. بالنسبة لـ Foundry، أبقِ نقطة النهاية المعبّأة مسبقًا أو استبدلها بنقطة نهاية HTTPS الخاصة بموردك، ثم أدخل اسم النشر (Deployment) الضبط في ذلك المورد بالضبط.
4. أدخل مفتاح Foundry API واحفظه. يُشفَّر المفتاح بمفتاح AES-GCM من Android Keystore ولا يُخزَّن في المستودع أبدًا.
5. إذا فشل طلب Foundry، تنتقل المهمة نفسها تلقائيًا إلى Gemini.

نقطة النهاية معبّأة مسبقًا من تنفيذ Velocity Agent السابق. حقل النشر فارغ عمدًا: أدخل اسم النشر الظاهر في مورد Foundry لديك بالضبط؛ اسم النموذج في الكتالوج واسم النشر ليسا بالضرورة متطابقين.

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

شغّل حزمة اختبارات الانحدار بالأمر:

```bash
python3 -m unittest -v test_career_ops.py test_chimera_job_pipeline.py test_chimera_api.py
```

واجهة التقييم HTTP الاختيارية ترتبط بـ `127.0.0.1` افتراضيًا، وتكشف فقط المسارين `/health` و`/career/evaluate` المحمي بالمصادقة، وتتطلب رمز `CHIMERA_API_TOKEN` بطول 32 محرفًا على الأقل. أنشئ الرمز ومرّره عبر مدير أسرار أو بيئة محلية آمنة، ولا ترفعه أبدًا إلى المستودع. الخادم المرفق هو HTTP صريح وغير مناسب للتعريض عن بُعد مباشرة؛ الاستخدام عن بُعد يتطلب وسيط HTTPS عكسيًا مضبوطًا، وضوابط شبكة، وتوفيرًا آمنًا للأسرار. فئة عميل أندرويد غير مربوطة بعد بأي شاشة ولا تتوفر لها قيم رمز/رابط خادم للإنتاج.

مسار الاستيعاب يستخدم قاعدة بيانات Career Operations مباشرة ويحفظ القوائم المرفوضة أو غير الصالحة بعيدًا عن جدول الوظائف. مفاتيح الجَمع (Idempotency) للدفعات دائمة؛ الدفعة المتقطعة تُترك عمدًا للمراجعة اليدوية ولا تُعاد تلقائيًا. وحدات التشغيل الاختيارية لـ CHIMERA OS غير مضمّنة، لذا فهذا ليس تكاملًا شاملًا موثقًا معها.

### سير عمل التقديم الآمن

يجهّز التطبيق المحتوى ويفتح جهة التقديم الرسمية فقط؛ فهو لا يقدّم طلبات التوظيف بصمت. راجع الإجابات المولّدة وأكّد كل طلب بنفسك.

### ملاحظات التطوير

- شغّل اختبارات قواعد Firestore بأمر `npm ci && npm run test:firestore` (يتطلب JDK 17 للمحاكي).
- شغّل فحوصات أندرويد بأمر `./gradlew :app:testDebugUnitTest :app:assembleDebug`.
- أبقِ بيانات التواصل الشخصية في ملف المستخدم الخاص، وليس في الشيفرة المصدرية.
- لا ترفع أبدًا مفاتيح API أو إعدادات Firebase أو مفاتيح التوقيع أو ملفات البيئة المحلية.
- ذاكرة Gradle المؤقتة ومخرجات البناء مستثناة من المستودع.