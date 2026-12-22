#!/usr/bin/env bash
# Run the official Firestore emulator suite with the JDK required by firebase-tools 16.
# Shares the preview builder's verified tool cache; no hosted Firebase project is used.
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$ROOT"

if [[ "$(uname -s)" != "Linux" || "$(uname -m)" != "x86_64" ]]; then
  echo "This pinned JDK runner supports Linux x86_64 only; use a local JDK 25+ otherwise." >&2
  exit 2
fi

WORK=${ANDROID_BUILD_WORK_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/dawam-android-builder}
JDK_HOME=$WORK/jdk-25
JDK_ARCHIVE=$WORK/temurin25.tar.gz
JDK_URL='https://github.com/adoptium/temurin25-binaries/releases/download/jdk-25.0.5.1%2B2/OpenJDK25U-jdk_x64_linux_hotspot_25.0.5.1_2.tar.gz'
# SHA-256 published in the official Adoptium release asset metadata.
JDK_SHA256='760f91b22c3efc9bd1b64ff950598231be82928cc807e30691a0e7a2995a62c0'
(umask 077; mkdir -p "$WORK")
if [[ -L "$WORK" || ! -d "$WORK" || "$(stat -c '%u' "$WORK")" != "$(id -u)" ]]; then
  echo "Refusing work directory $WORK: it must be a real directory owned by the current user." >&2
  exit 1
fi
chmod 700 "$WORK"

if [[ ! -x "$JDK_HOME/bin/java" ]]; then
  echo "[firestore] Downloading Temurin JDK 25.0.5.1"
  curl --fail --location --retry 3 --retry-delay 2 \
    --output "$JDK_ARCHIVE" "$JDK_URL"
  echo "$JDK_SHA256  $JDK_ARCHIVE" | sha256sum --check --status || {
    echo "SHA-256 mismatch for $JDK_ARCHIVE" >&2
    exit 1
  }
  # Extract beside the cache and rename only after tar succeeds. An interrupted
  # extraction therefore cannot leave a partial JDK that passes the cache check.
  JDK_STAGING=$WORK/jdk-25.unpacked.$$
  rm -rf "$JDK_STAGING"
  mkdir -p "$JDK_STAGING"
  if ! tar -xzf "$JDK_ARCHIVE" -C "$JDK_STAGING" --strip-components=1; then
    rm -rf "$JDK_STAGING"
    echo "Could not extract $JDK_ARCHIVE" >&2
    exit 1
  fi
  if [[ ! -x "$JDK_STAGING/bin/java" ]]; then
    rm -rf "$JDK_STAGING"
    echo "The extracted JDK has no executable bin/java." >&2
    exit 1
  fi
  rm -rf "$JDK_HOME"
  mv "$JDK_STAGING" "$JDK_HOME"
fi

export JAVA_HOME=$JDK_HOME
export PATH="$JAVA_HOME/bin:$PATH"
JAVA_MAJOR=$(java -version 2>&1 | sed -n 's/.*version "\([0-9][0-9]*\).*/\1/p' | head -1)
if [[ "$JAVA_MAJOR" != "25" ]]; then
  echo "Expected the pinned JDK 25, found Java major version '${JAVA_MAJOR:-unknown}'." >&2
  exit 1
fi
java -version
npm run test:firestore
