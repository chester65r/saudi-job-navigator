#!/usr/bin/env bash
# Build an installable debug APK on a non-production Linux x86_64 builder.
# Real Firebase config: provide GOOGLE_SERVICES_JSON_B64 or app/google-services.json.
# UI-only placeholder builds require ALLOW_PLACEHOLDER_FIREBASE=true.
set -euo pipefail

case "${RUN_FIRESTORE_TESTS:-false}" in
  true|false) ;;
  *)
    echo "RUN_FIRESTORE_TESTS must be true or false." >&2
    exit 2
    ;;
esac

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$ROOT"

if [[ "$(uname -s)" != "Linux" || "$(uname -m)" != "x86_64" ]]; then
  echo "This preview builder supports Linux x86_64 only." >&2
  exit 2
fi
if [[ "${VERCEL_ENV:-}" == "production" || "${VERCEL_TARGET:-}" == "production" ]]; then
  echo "Refusing to run the debug APK builder for a production deployment." >&2
  exit 2
fi

WORK=${ANDROID_BUILD_WORK_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/dawam-android-builder}
# Never execute SDK tools from an external ANDROID_HOME: only this guarded,
# current-user cache is trusted. The script exports it as ANDROID_HOME for Gradle.
SDK_ROOT=$WORK/android-sdk
JDK_HOME=$WORK/jdk-17
GRADLE_HOME=$WORK/gradle-9.3.1
(umask 077; mkdir -p "$WORK")
if [[ -L "$WORK" || ! -d "$WORK" || "$(stat -c '%u' "$WORK")" != "$(id -u)" ]]; then
  echo "Refusing work directory $WORK: it must be a real directory owned by the current user." >&2
  exit 1
fi
chmod 700 "$WORK"
mkdir -p "$SDK_ROOT" "$ROOT/artifacts"

fetch() {
  local url=$1 destination=$2
  curl --fail --location --retry 3 --retry-delay 2 \
    --output "$destination" "$url"
}

verify_sha256() {
  local expected=$1 file=$2
  echo "$expected  $file" | sha256sum --check --status || {
    echo "SHA-256 mismatch for $file" >&2
    exit 1
  }
}

# Pin the build tools to official release artifacts and verify their digests.
JDK_ARCHIVE=$WORK/temurin17.tar.gz
JDK_URL='https://github.com/adoptium/temurin17-binaries/releases/download/jdk-17.0.21.1%2B2/OpenJDK17U-jdk_x64_linux_hotspot_17.0.21.1_2.tar.gz'
JDK_SHA256='0b0ac5eab6db6abaec68c9913bcddb31321e5da411c45073d520d9c125e6f7b4'
if [[ ! -x "$JDK_HOME/bin/javac" ]]; then
  echo "[android] Downloading Temurin JDK 17"
  fetch "$JDK_URL" "$JDK_ARCHIVE"
  verify_sha256 "$JDK_SHA256" "$JDK_ARCHIVE"
  rm -rf "$JDK_HOME"
  mkdir -p "$JDK_HOME"
  tar -xzf "$JDK_ARCHIVE" -C "$JDK_HOME" --strip-components=1
fi
export JAVA_HOME=$JDK_HOME
export PATH="$JAVA_HOME/bin:$PATH"
java -version
javac -version

GRADLE_ARCHIVE=$WORK/gradle-9.3.1-bin.zip
GRADLE_URL='https://github.com/gradle/gradle-distributions/releases/download/v9.3.1/gradle-9.3.1-bin.zip'
GRADLE_SHA256='b266d5ff6b90eada6dc3b20cb090e3731302e553a27c5d3e4df1f0d76beaff06'
if [[ ! -x "$GRADLE_HOME/bin/gradle" ]]; then
  echo "[android] Downloading Gradle 9.3.1"
  fetch "$GRADLE_URL" "$GRADLE_ARCHIVE"
  verify_sha256 "$GRADLE_SHA256" "$GRADLE_ARCHIVE"
  rm -rf "$GRADLE_HOME" "$WORK/gradle-9.3.1-unpacked"
  mkdir -p "$WORK/gradle-9.3.1-unpacked"
  unzip -q "$GRADLE_ARCHIVE" -d "$WORK/gradle-9.3.1-unpacked"
  mv "$WORK/gradle-9.3.1-unpacked/gradle-9.3.1" "$GRADLE_HOME"
fi

CMDLINE_TOOLS_ARCHIVE=$WORK/commandlinetools-linux.zip
CMDLINE_TOOLS_FILENAME='commandlinetools-linux-15859902_latest.zip'
CMDLINE_TOOLS_URL="https://dl.google.com/android/repository/$CMDLINE_TOOLS_FILENAME"
# Independently published by Arm's Android setup guide for this exact archive.
CMDLINE_TOOLS_SHA256='4e4c464f145a7512b57d088ac6c278c03c9eea610886b35a5e0804e74eedf583'
if [[ ! -x "$SDK_ROOT/cmdline-tools/latest/bin/sdkmanager" ]]; then
  echo "[android] Downloading Android command-line tools"
  fetch "$CMDLINE_TOOLS_URL" "$CMDLINE_TOOLS_ARCHIVE"
  echo "[android] Verifying command-line tools SHA-256: $CMDLINE_TOOLS_SHA256"
  verify_sha256 "$CMDLINE_TOOLS_SHA256" "$CMDLINE_TOOLS_ARCHIVE"
  unzip -t "$CMDLINE_TOOLS_ARCHIVE" >/dev/null
  rm -rf "$SDK_ROOT/cmdline-tools/latest" "$WORK/cmdline-tools-unpacked"
  mkdir -p "$SDK_ROOT/cmdline-tools/latest" "$WORK/cmdline-tools-unpacked"
  unzip -q "$CMDLINE_TOOLS_ARCHIVE" -d "$WORK/cmdline-tools-unpacked"
  cp -a "$WORK/cmdline-tools-unpacked/cmdline-tools/." "$SDK_ROOT/cmdline-tools/latest/"
fi
export ANDROID_HOME=$SDK_ROOT
export ANDROID_SDK_ROOT=$SDK_ROOT
export PATH="$SDK_ROOT/cmdline-tools/latest/bin:$SDK_ROOT/platform-tools:$PATH"

if [[ ! -f "$SDK_ROOT/platforms/android-36/android.jar" || ! -x "$SDK_ROOT/build-tools/36.1.0/apksigner" ]]; then
  echo "[android] Accepting SDK licenses and installing API 36"
  # With pipefail, yes normally exits 141 when sdkmanager closes the pipe.
  # Inspect sdkmanager's own status instead of treating that expected SIGPIPE as failure.
  license_status=0
  yes | sdkmanager --licenses >/dev/null || license_status=${PIPESTATUS[1]}
  if (( license_status != 0 )); then
    echo "Android SDK license acceptance failed with status $license_status" >&2
    exit "$license_status"
  fi
  sdkmanager "platform-tools" "platforms;android-36" "build-tools;36.1.0"
fi

CREATED_GOOGLE_SERVICES=""
CREATED_LOCAL_PROPERTIES=""
CREATED_PREVIEW_KEYSTORE=""
cleanup() {
  if [[ -n "$CREATED_PREVIEW_KEYSTORE" ]]; then rm -f "$CREATED_PREVIEW_KEYSTORE"; fi
  if [[ -n "$CREATED_GOOGLE_SERVICES" ]]; then rm -f "$CREATED_GOOGLE_SERVICES"; fi
  if [[ -n "$CREATED_LOCAL_PROPERTIES" ]]; then rm -f "$CREATED_LOCAL_PROPERTIES"; fi
}
trap cleanup EXIT

# Optional stable preview signing. Never print or commit the keystore or its
# passwords. Direct local Gradle builds can instead use PREVIEW_STORE_FILE.
PREVIEW_SIGNING_READY=false
if [[ -n "${PREVIEW_KEYSTORE_B64:-}" ]]; then
  if [[ -z "${PREVIEW_STORE_PASSWORD:-}" || -z "${PREVIEW_KEY_ALIAS:-}" || -z "${PREVIEW_KEY_PASSWORD:-}" ]]; then
    echo "PREVIEW_KEYSTORE_B64 requires PREVIEW_STORE_PASSWORD, PREVIEW_KEY_ALIAS, and PREVIEW_KEY_PASSWORD." >&2
    exit 2
  fi
  CREATED_PREVIEW_KEYSTORE="$WORK/preview-keystore.p12"
  printf '%s' "$PREVIEW_KEYSTORE_B64" | base64 --decode > "$CREATED_PREVIEW_KEYSTORE"
  chmod 600 "$CREATED_PREVIEW_KEYSTORE"
  export PREVIEW_STORE_FILE="$CREATED_PREVIEW_KEYSTORE"
fi
if [[ -n "${PREVIEW_STORE_FILE:-}" || -n "${PREVIEW_STORE_PASSWORD:-}" || -n "${PREVIEW_KEY_ALIAS:-}" || -n "${PREVIEW_KEY_PASSWORD:-}" ]]; then
  if [[ -z "${PREVIEW_STORE_FILE:-}" || -z "${PREVIEW_STORE_PASSWORD:-}" || -z "${PREVIEW_KEY_ALIAS:-}" || -z "${PREVIEW_KEY_PASSWORD:-}" ]]; then
    echo "PREVIEW_STORE_FILE, PREVIEW_STORE_PASSWORD, PREVIEW_KEY_ALIAS, and PREVIEW_KEY_PASSWORD must be supplied together." >&2
    exit 2
  fi
  if [[ ! -f "$PREVIEW_STORE_FILE" ]]; then
    echo "Preview keystore not found: $PREVIEW_STORE_FILE" >&2
    exit 2
  fi
  export PREVIEW_STORE_FILE PREVIEW_STORE_PASSWORD PREVIEW_KEY_ALIAS PREVIEW_KEY_PASSWORD
  PREVIEW_SIGNING_READY=true
fi

GOOGLE_SERVICES="$ROOT/app/google-services.json"
FIREBASE_MODE="existing-file"
if [[ ! -f "$GOOGLE_SERVICES" && -n "${GOOGLE_SERVICES_JSON_B64:-}" ]]; then
  echo "[android] Decoding the provided Firebase Android configuration"
  printf '%s' "$GOOGLE_SERVICES_JSON_B64" | base64 --decode > "$GOOGLE_SERVICES"
  CREATED_GOOGLE_SERVICES=$GOOGLE_SERVICES
  FIREBASE_MODE="provided-secret"
elif [[ ! -f "$GOOGLE_SERVICES" ]]; then
  if [[ "${ALLOW_PLACEHOLDER_FIREBASE:-}" != "true" ]]; then
    echo "Missing app/google-services.json. Provide GOOGLE_SERVICES_JSON_B64, or explicitly set ALLOW_PLACEHOLDER_FIREBASE=true for a UI-only debug build." >&2
    exit 2
  fi
  echo "[android] WARNING: using placeholder Firebase config; sign-in and Firestore will not work"
  cat > "$GOOGLE_SERVICES" <<'JSON'
{
  "project_info": {
    "project_number": "123456789012",
    "project_id": "ci-placeholder",
    "storage_bucket": "ci-placeholder.appspot.com"
  },
  "client": [
    {
      "client_info": {
        "mobilesdk_app_id": "1:123456789012:android:abcdef1234567890",
        "android_client_info": { "package_name": "com.aistudio.saudijobnav.qxkmtp" }
      },
      "oauth_client": [
        {
          "client_id": "123456789012-ci-placeholder.apps.googleusercontent.com",
          "client_type": 3
        }
      ],
      "api_key": [{ "current_key": "ci-placeholder-not-a-real-api-key" }],
      "services": { "appinvite_service": { "other_platform_oauth_client": [] } }
    }
  ],
  "configuration_version": "1"
}
JSON
  CREATED_GOOGLE_SERVICES=$GOOGLE_SERVICES
  FIREBASE_MODE="placeholder-ui-only"
fi

rm -f "$WORK/firebase-mode"
FIREBASE_VALIDATOR_ARGS=("$GOOGLE_SERVICES" --mode-file "$WORK/firebase-mode")
if [[ "${ALLOW_PLACEHOLDER_FIREBASE:-}" == "true" ]]; then
  FIREBASE_VALIDATOR_ARGS+=(--allow-placeholder)
fi
node "$ROOT/scripts/check-firebase-config.mjs" "${FIREBASE_VALIDATOR_ARGS[@]}"
if [[ -f "$WORK/firebase-mode" ]]; then
  FIREBASE_MODE=$(cat "$WORK/firebase-mode")
fi
if [[ "$FIREBASE_MODE" == "placeholder-ui-only" && "${ALLOW_PLACEHOLDER_FIREBASE:-}" != "true" ]]; then
  echo "Placeholder Firebase config requires ALLOW_PLACEHOLDER_FIREBASE=true." >&2
  exit 2
fi
if [[ "${VERCEL:-}" == "1" && "$FIREBASE_MODE" != "placeholder-ui-only" && "$PREVIEW_SIGNING_READY" != "true" ]]; then
  echo "Refusing a remote Firebase-connected build without stable preview signing. Set PREVIEW_KEYSTORE_B64, PREVIEW_STORE_PASSWORD, PREVIEW_KEY_ALIAS, and PREVIEW_KEY_PASSWORD, or build locally with a registered debug certificate." >&2
  exit 2
fi

if [[ ! -f "$ROOT/local.properties" ]]; then
  printf 'sdk.dir=%s\n' "$SDK_ROOT" > "$ROOT/local.properties"
  CREATED_LOCAL_PROPERTIES=$ROOT/local.properties
fi

echo "[android] Running debug unit tests and assembling the APK (Firebase mode: $FIREBASE_MODE)"
"$GRADLE_HOME/bin/gradle" --no-daemon --stacktrace \
  :app:testDebugUnitTest :app:assembleDebug

APK="$ROOT/app/build/outputs/apk/debug/app-debug.apk"
test -s "$APK"
APKSIGNER=$(find "$SDK_ROOT/build-tools" -type f -name apksigner | sort -V | tail -1)
AAPT=$(find "$SDK_ROOT/build-tools" -type f -name aapt | sort -V | tail -1)
ZIPALIGN=$(find "$SDK_ROOT/build-tools" -type f -name zipalign | sort -V | tail -1)
"$APKSIGNER" verify --verbose --print-certs "$APK" > "$WORK/apk-certificates.txt"
"$ZIPALIGN" -c 4 "$APK"
SIGNING_SHA1=$(sed -n 's/^Signer #1 certificate SHA-1 digest: //p' "$WORK/apk-certificates.txt" | head -1)
SIGNING_SHA256=$(sed -n 's/^Signer #1 certificate SHA-256 digest: //p' "$WORK/apk-certificates.txt" | head -1)
if [[ -z "$SIGNING_SHA1" || -z "$SIGNING_SHA256" ]]; then
  echo "Could not determine the APK signing certificate fingerprints." >&2
  exit 2
fi
echo "[android] Signing certificate SHA-1: $SIGNING_SHA1"
echo "[android] Signing certificate SHA-256: $SIGNING_SHA256"
"$AAPT" dump badging "$APK" > "$WORK/apk-badging.txt"
sed -n '1,5p' "$WORK/apk-badging.txt"

cp "$APK" "$ROOT/artifacts/dawam-debug.apk"
SHA256=$(sha256sum "$ROOT/artifacts/dawam-debug.apk" | cut -d' ' -f1)
COMMIT=${VERCEL_GIT_COMMIT_SHA:-$(git rev-parse HEAD)}
printf '%s  %s\n' "$SHA256" 'dawam-debug.apk' > "$ROOT/artifacts/dawam-debug.apk.sha256"
node - "$ROOT/artifacts/dawam-build-info.json" "$COMMIT" "$FIREBASE_MODE" "$SHA256" "$SIGNING_SHA1" "$SIGNING_SHA256" "$PREVIEW_SIGNING_READY" <<'NODE'
const fs = require('node:fs');
const [file, commit, firebaseMode, sha256, signingSha1, signingSha256, stablePreviewSigning] = process.argv.slice(2);
fs.writeFileSync(file, JSON.stringify({
  commit,
  firebaseMode,
  sha256,
  signingCertificate: { sha1: signingSha1, sha256: signingSha256 },
  stablePreviewSigning: stablePreviewSigning === 'true',
  buildType: 'debug',
  installable: true,
  productionSigned: false,
  deviceInstallTested: false,
  liveFirebaseTested: false,
}, null, 2) + '\n');
NODE

if [[ -d "$ROOT/.vercel/output/static" ]]; then
  if [[ "$FIREBASE_MODE" == "placeholder-ui-only" ]]; then
    FIREBASE_NOTE='Placeholder configuration is for UI testing only. Google sign-in and Firestore require a rebuild with the real google-services.json.'
  else
    FIREBASE_NOTE='Firebase configuration was supplied for this build.'
  fi
  cp "$ROOT/artifacts/dawam-debug.apk" "$ROOT/.vercel/output/static/dawam-debug.apk"
  cp "$ROOT/artifacts/dawam-debug.apk.sha256" "$ROOT/.vercel/output/static/dawam-debug.apk.sha256"
  cp "$ROOT/artifacts/dawam-build-info.json" "$ROOT/.vercel/output/static/dawam-build-info.json"
  cat > "$ROOT/.vercel/output/static/install-apk.html" <<HTML
<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Dawam debug APK</title>
<body style="font:18px system-ui;max-width:44rem;margin:3rem auto;padding:0 1rem">
<h1>Dawam debug APK</h1>
<p><a href="dawam-debug.apk">Download dawam-debug.apk</a></p>
<p>Commit: <code>$COMMIT</code><br>APK SHA-256: <code>$SHA256</code><br>
Signing certificate SHA-1 (register with Firebase): <code>$SIGNING_SHA1</code></p>
<p>Debug-signed; not production-signed. Firebase mode: <strong>$FIREBASE_MODE</strong>.</p>
<p>$FIREBASE_NOTE Live Firebase behavior has not been tested.</p>
</body></html>
HTML
fi

echo "[android] APK ready: $ROOT/artifacts/dawam-debug.apk"
echo "[android] SHA-256: $SHA256"

if [[ "${RUN_FIRESTORE_TESTS:-false}" == "true" ]]; then
  echo "[android] Running the official Firestore emulator suite with pinned JDK 25"
  bash "$ROOT/scripts/test-firestore-with-jdk25.sh"
  echo "[android] Firestore emulator suite passed"
fi
