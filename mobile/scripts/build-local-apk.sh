#!/usr/bin/env bash
# Builds an installable Android APK on this machine without EAS cloud services.
# Requires: Node 20+, JDK 17, the Android SDK (platform-tools, build-tools and a
# platform as installed by Android Studio) and ANDROID_HOME pointing at that SDK.
set -euo pipefail
cd "$(dirname "$0")/.."

if ! command -v java >/dev/null 2>&1; then
  echo "Java 17 is required. Install a JDK 17 and try again." >&2
  exit 1
fi

if [ -z "${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}" ]; then
  echo "ANDROID_HOME is not set. Install the Android SDK (Android Studio) and export ANDROID_HOME." >&2
  exit 1
fi

echo "==> Generating the native Android project (expo prebuild)"
npx expo prebuild --platform android

echo "==> Building the release APK (Gradle)"
(cd android && ./gradlew assembleRelease)

APK="android/app/build/outputs/apk/release/app-release.apk"
if [ -f "$APK" ]; then
  echo "APK ready: $(pwd)/$APK"
else
  echo "Gradle finished but $APK was not found." >&2
  exit 1
fi
