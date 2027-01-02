#!/bin/bash
# 仅在本机的一次性模拟器和测试数据库中运行，实际调用 DeepSeek。
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
cd "$here/../../../.."
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export JAVA_HOME="${JAVA_HOME:-$HOME/Library/Android/jdk-17/Contents/Home}"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
if [[ "${EVOWORK_TEST_PG:-}" != *'@127.0.0.1:'* ]]; then
  echo "请提供本机隔离测试数据库 EVOWORK_TEST_PG" >&2
  exit 1
fi
serial=emulator-5584
name="EvoWorkCamera$$"
if adb devices | grep -q "^$serial[[:space:]]"; then
  echo "$serial 已被占用" >&2
  exit 1
fi
export EW_E2E_LOCAL="$here/local"
export EW_E2E_OUT="$(mktemp -d -t evowork-android-e2e)"
export ANDROID_AVD_HOME="$(mktemp -d -t evowork-camera)"
echo "测试结果 $EW_E2E_OUT"
pnpm exec esbuild "$here/local/server.mjs" --bundle --platform=node --format=cjs --target=node22 --outfile="$ANDROID_AVD_HOME/server.cjs"
(
  cd apps/mobile
  if [[ ! -x android/gradlew ]]; then
    pnpm exec expo prebuild --platform android --no-install
  fi
  cd android
  unset EVOWORK_ANDROID_KEYSTORE_PATH
  export NODE_ENV=production
  # 仅联调构建加载回环地址配置，普通 APK 不带此配置。
  ./gradlew --offline -I "$EW_E2E_LOCAL/test.gradle" :app:assembleRelease \
    -PreactNativeArchitectures=arm64-v8a -Pandroid.minSdkVersion=29 --console=plain > "$EW_E2E_OUT/gradle.log" 2>&1
  cp app/build/outputs/apk/release/app-release.apk "$ANDROID_AVD_HOME/test.apk"
  ./gradlew --offline :app:assembleRelease -PreactNativeArchitectures=arm64-v8a \
    -Pandroid.minSdkVersion=29 --console=plain >> "$EW_E2E_OUT/gradle.log" 2>&1
)
printf 'no\n' | avdmanager create avd -n "$name" -k 'system-images;android-35;google_apis;arm64-v8a' -d pixel_6
# 首帧只用公开图标，进入扫码页面前再写入本次配对码。
cp apps/mobile/assets/icon.png "$ANDROID_AVD_HOME/qr.png"
emulator -avd "$name" -port 5584 -no-window -no-metrics -no-snapshot -no-boot-anim \
  -no-audio -gpu software -camera-back "imagefile:$ANDROID_AVD_HOME/qr.png" \
  -camera-front none > "$EW_E2E_OUT/boot.log" 2>&1 &
pid=$!
cleanup() {
  kill "$pid" 2>/dev/null || true
  wait "$pid" || true
  avdmanager delete avd -n "$name" >/dev/null || true
  rm -f "$ANDROID_AVD_HOME/qr.png" "$ANDROID_AVD_HOME/server.cjs" "$ANDROID_AVD_HOME/test.apk"
  rmdir "$ANDROID_AVD_HOME" 2>/dev/null || true
}
trap cleanup EXIT
for ((i=0; i<90; i++)); do
  kill -0 "$pid"
  if [[ "$(adb -s "$serial" shell getprop sys.boot_completed 2>/dev/null || true)" == 1 ]]; then break; fi
  sleep 2
done
adb -s "$serial" emu avd name | tr -d '\r' | grep -x "$name"
adb -s "$serial" shell wm dismiss-keyguard
python3 "$here/../android-smoke/pixel6-insets.py" "$serial" "$name"
adb -s "$serial" shell "echo 'chrome --disable-fre --no-first-run --no-default-browser-check' > /data/local/tmp/chrome-command-line"
adb -s "$serial" shell am set-debug-app --persistent com.android.chrome
adb -s "$serial" shell am start -a android.intent.action.VIEW -d about:blank com.android.chrome
adb -s "$serial" install "$ANDROID_AVD_HOME/test.apk"
adb -s "$serial" shell pm grant cn.nucleant.evowork.mobile android.permission.CAMERA
adb -s "$serial" shell pm grant cn.nucleant.evowork.mobile android.permission.POST_NOTIFICATIONS
read -r -s -p "DeepSeek API key: " model_key
echo
test -n "$model_key"
EW_DEEPSEEK_KEY="$model_key" node "$here/driver.mjs"
