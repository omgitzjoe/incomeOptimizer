#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
: "${ANDROID_JAR:?Android API 35 platform android.jar}"
: "${ANDROID_BUILD_TOOLS:?Android SDK Build Tools directory}"
: "${ECJ_JAR:?Eclipse Java compiler jar}"
: "${APK_KEYSTORE:?Private existing prototype keystore path}"
: "${APK_PASSWORD_FILE:?Private file with signing password}"
: "${APK_OUTPUT:?Absolute output path}"
: "${INCOME_PREVIEW_URL:?Exact private HTTPS deployment URL}"
# Deliberately disallow URL parameters, credentials, redirects encoded in the
# URL, or any host outside the exact owner-preview deployment naming pattern.
if [[ ! "$INCOME_PREVIEW_URL" =~ ^https://[a-z0-9-]+\.vercel\.app/?$ ]]; then
  printf '%s\n' "Use the exact protected Vercel deployment origin, not an alias." >&2
  exit 2
fi
BUILD=$(mktemp -d)
trap 'rm -rf "$BUILD"' EXIT
mkdir "$BUILD/classes" "$BUILD/dex"
cat > "$BUILD/PreviewConfig.java" <<JAVA
package com.incomeoptimizer.prototype;
final class PreviewConfig {
    static final String URL = "$INCOME_PREVIEW_URL";
}
JAVA
java -jar "$ECJ_JAR" -source 8 -target 8 -proc:none -classpath "$ANDROID_JAR" \
  -d "$BUILD/classes" src/com/incomeoptimizer/prototype/MainActivity.java "$BUILD/PreviewConfig.java"
"$ANDROID_BUILD_TOOLS/d8" --min-api 28 --lib "$ANDROID_JAR" --output "$BUILD/dex" \
  "$BUILD/classes"/com/incomeoptimizer/prototype/*.class
"$ANDROID_BUILD_TOOLS/aapt2" compile --dir res -o "$BUILD/res.zip"
"$ANDROID_BUILD_TOOLS/aapt2" link -I "$ANDROID_JAR" --manifest AndroidManifest.xml \
  -o "$BUILD/unsigned.apk" "$BUILD/res.zip"
python - "$BUILD/unsigned.apk" "$BUILD/dex/classes.dex" <<'PY'
import sys, zipfile
with zipfile.ZipFile(sys.argv[1], "a", compression=zipfile.ZIP_DEFLATED) as apk:
    apk.write(sys.argv[2], "classes.dex")
PY
"$ANDROID_BUILD_TOOLS/zipalign" -f 4 "$BUILD/unsigned.apk" "$BUILD/aligned.apk"
"$ANDROID_BUILD_TOOLS/apksigner" sign --ks "$APK_KEYSTORE" --ks-key-alias income-prototype \
  --ks-pass "file:$APK_PASSWORD_FILE" --v4-signing-enabled false --out "$APK_OUTPUT" "$BUILD/aligned.apk"
"$ANDROID_BUILD_TOOLS/apksigner" verify --print-certs "$APK_OUTPUT"
