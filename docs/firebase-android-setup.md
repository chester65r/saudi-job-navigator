# Dawam Android: Firebase and preview-signing setup

Last updated: 2026-12-19.

This guide is for the native package `com.aistudio.saudijobnav.qxkmtp`. It configures real Google sign-in and private Firestore synchronization. A placeholder build can verify UI/compilation only; it cannot authenticate or synchronize data.

## What you need to configure

- A Firebase/Google Cloud project that you own.
- The Android app registration for `com.aistudio.saudijobnav.qxkmtp`.
- The SHA-1 fingerprint of the **exact certificate** that will sign the APK.
- Google as a Firebase Authentication provider.
- A freshly downloaded `google-services.json` containing a web OAuth client (`client_type: 3`).
- The existing named Firestore database and the repository's security rules.
- For remote Vercel preview rebuilds, one stable PKCS#12 preview keystore and its private environment values.

Do not paste keystore files, keystore passwords, OAuth client secrets, App Check debug tokens, or the contents of `google-services.json` into chat. Do not commit them to Git.

## 1. Create or select the Firebase project

1. Open [Firebase Console](https://console.firebase.google.com/) with the Google account that should own the project.
2. Create a project, or select the existing project intended for Dawam.
3. Open **Project settings → General → Your apps**.
4. If the Android app is not registered, choose **Add app → Android**:
   - Android package name: `com.aistudio.saudijobnav.qxkmtp`
   - App nickname: `Dawam Android`
   - Do not use a different package name; the build validator rejects mismatches.
5. Keep the project ID handy. It is setup metadata, not a password.

Official references: [Add Firebase to Android](https://firebase.google.com/docs/android/setup) and [Google sign-in on Android](https://firebase.google.com/docs/auth/android/google-signin).

## 2. Use one stable APK certificate

Google sign-in registers a package name together with a certificate fingerprint. A remote builder that generates a new debug certificate each time will therefore break OAuth after a rebuild.

### Remote Vercel preview builds (the current handoff route)

Create a dedicated **preview-only** PKCS#12 keystore on your own computer. This is not a Play Store release key.

```bash
keytool -genkeypair -v \
  -keystore dawam-preview.p12 \
  -storetype PKCS12 \
  -alias dawam-preview \
  -keyalg RSA -keysize 2048 -validity 10000

keytool -list -v \
  -keystore dawam-preview.p12 \
  -alias dawam-preview
```

Choose a strong unique store password and key password. Copy the **SHA-1** fingerprint from the second command into Firebase as described in step 3. Keep the keystore and passwords private.

In the Vercel project’s **Settings → Environment Variables**, add these for **Preview** only (not Production):

| Name | Value |
| --- | --- |
| `PREVIEW_KEYSTORE_B64` | Base64 of `dawam-preview.p12` |
| `PREVIEW_STORE_PASSWORD` | The PKCS#12 store password |
| `PREVIEW_KEY_ALIAS` | `dawam-preview` |
| `PREVIEW_KEY_PASSWORD` | The private-key password |
| `GOOGLE_SERVICES_JSON_B64` | Base64 of the refreshed `google-services.json` from step 4 |

On Linux, base64 can be produced with `base64 -w 0 dawam-preview.p12`; on macOS use `base64 -i dawam-preview.p12`. Enter the resulting values directly into Vercel’s sensitive environment-variable fields rather than sending them in chat.

The builder refuses a remote Firebase-connected build without all four stable-signing values. It reports the resulting certificate SHA-1/SHA-256 and deletes its temporary decoded keystore after the build.

### Local Android builds

A local debug build can instead use Android Studio’s normal `~/.android/debug.keystore`. Build once, then report the actual APK certificate:

```bash
./gradlew :app:assembleDebug
"$ANDROID_HOME/build-tools/36.1.0/apksigner" verify --print-certs \
  app/build/outputs/apk/debug/app-debug.apk
```

Register that SHA-1 in Firebase. Use the same local debug keystore for subsequent builds.

### First stable-signed installation

The old UI-only candidate was signed by a remote ephemeral debug certificate. Android will reject a different certificate as an update. Back up anything you entered locally, uninstall the old UI-only Dawam preview **once**, and then install the first stable-signed build. Subsequent builds must reuse the same preview keystore. No cloud data can be assumed to exist from the placeholder build because its login and Firestore were nonfunctional.

## 3. Register the certificate and enable Google

1. In **Firebase Console → Project settings → General → Your apps → Dawam Android**, add the stable certificate’s **SHA-1** under **SHA certificate fingerprints**. SHA-256 can also be recorded, but SHA-1 is required by the documented Firebase Android Google flow.
2. Open **Authentication → Sign-in method**.
3. Enable **Google**, choose the project support email, and save.
4. Download the **updated** `google-services.json` after enabling Google and adding the certificate.
5. Ensure the downloaded file is the one used for `GOOGLE_SERVICES_JSON_B64` (or place it at `app/google-services.json` for a local build).

Credential Manager uses the **web/server OAuth client ID**, not the Android OAuth client ID. The Google Services plugin generates `default_web_client_id` from the refreshed file.

Validate locally when the file is available:

```bash
npm run check:firebase
```

The validator prints only non-secret setup metadata. A passing structural check does not prove that the provider, certificate, or callback works on a device.

## 4. Create Firestore with private rules

1. Open **Databases & Storage → Firestore → Add database**.
2. Use Standard edition, Native mode, and a region appropriate for your users.
3. Use the existing database ID exactly:

   ```text
   ai-studio-android-saudijob-c8d6354d-e920-430c-873f-9a50422df2e0
   ```

   Android reads this from `firebase_applet_config.xml`, and `firebase.json` deploy target uses the same ID. **Do not substitute `(default)` without changing and testing both configurations.**
4. Do **not** use open/test-mode rules. Start in production/locked mode, then publish the contents of `firestore.rules` to this selected database in **Firestore → Rules**.
5. If you use Firebase CLI instead, select the intended project alias and run `firebase deploy --only firestore`. Review the target project and named database before deploying.

The rules default-deny unmatched access and scope profiles/applications to `request.auth.uid`. Run the official emulator suite after any rules change:

```bash
npm run test:firestore
```

`firebase-tools@16.0.1` requires **Java 25 or newer**. The Android preview builder intentionally uses JDK 17 for Gradle, so do not reuse that `JAVA_HOME` for this command. On Linux x86_64, the reproducible pinned-runner alternative downloads and verifies Temurin 25.0.5.1 before starting the emulator:

```bash
bash scripts/test-firestore-with-jdk25.sh
# Or run the APK build and then the emulator suite in one preview build:
RUN_FIRESTORE_TESTS=true bash scripts/build-android-preview.sh
```

`firestore.test.cjs` refuses a missing or `(default)` database, reads the exact ID from `firebase.json`, verifies that it matches Android's `firestore_database_id`, selects it explicitly with modular `getFirestore(app, databaseId)`, and clears that same named database. The run must confirm that the emulator accepts this named target and applies rules there: owner operations must succeed while unauthenticated and cross-user operations fail, so an implicitly created open-rules database cannot produce a false pass. Seed data uses the raw string `owner`, which the modular SDK passes through verbatim as the emulator's rules-bypass credential; an object mock token would instead represent an ordinary user. A result from the older `RulesTestContext.firestore()` helper is not sufficient: `@firebase/rules-unit-testing@6.0.0` uses the compat default database and hardcodes `(default)` in `clearFirestore()`.

Both tool runners default to `${XDG_CACHE_HOME:-$HOME/.cache}/dawam-android-builder`, force mode `0700`, and reject symlinks or directories owned by another user. If overriding `ANDROID_BUILD_WORK_DIR`, choose a private current-user directory rather than a shared `/tmp` path.

The emulator uses the local demo project; it does not test hosted Firestore, OAuth, App Check, or a physical device.

Official references: [manage databases](https://firebase.google.com/docs/firestore/manage-databases) and [Firestore security rules](https://firebase.google.com/docs/firestore/security/get-started).

## 5. App Check for the debug APK

The native debug build uses Firebase App Check’s debug provider; release builds use the reCAPTCHA provider. If App Check enforcement is enabled for Firestore or Firebase AI, register the debug APK’s App Check debug token in **Firebase Console → App Check** before testing those products. Read the token from the device’s official SDK logs and keep it private.

Do not respond to App Check failures by opening Firestore rules or disabling authentication. The repository’s ownership rules must remain enabled. Release reCAPTCHA configuration must also belong to the same Firebase project before a production release.

## 6. Rebuild and verify in order

1. Confirm the Preview environment values are saved and the real config passes `npm run check:firebase`.
2. Request a new preview build **without** `ALLOW_PLACEHOLDER_FIREBASE`.
3. Confirm build metadata says a real Firebase mode, version `1.3.0` (`versionCode 4`) or later, and stable preview signing.
4. Register the reported SHA-1 if it differs from the fingerprint already registered; investigation is required if it changes unexpectedly between builds.
5. Download the APK through the Vercel-login route and independently compare its SHA-256 with the published `.sha256` file:

   ```bash
   sha256sum -c dawam-debug.apk.sha256
   ```

6. Install on a physical Android 7.0+ device with Google Play services. Record the exact result; a successful remote build is not a device-install test.
7. Test a real Google account sign-in, sign-out, and sign-in again. Then create/edit/delete a profile and application, restart the app, and verify private cloud persistence.
8. With a second test account, verify that it cannot read or modify the first account’s documents. Test hosted data in Firebase Console as well as in the app.

Only after those steps should the checklist mark real OAuth, private synchronization, independent checksum verification, and physical installation as complete.
