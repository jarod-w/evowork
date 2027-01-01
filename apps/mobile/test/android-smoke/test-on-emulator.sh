#!/bin/bash
# 在一次性 Pixel 6 AVD 上验证传入的 ARM64 APK。需要 JDK 17、Android SDK 和 Python 3。
set -euo pipefail
if [[ $# != 1 || ! -f "$1" ]]; then
  echo "用法: $0 /path/to/app-release.apk" >&2
  exit 1
fi
here="$(cd "$(dirname "$0")" && pwd)"
apk="$1"
output="$(mktemp -d -t evowork-smoke.XXXXXXXX)"
echo "测试日志与截图保存在 $output"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
if [[ -z "${JAVA_HOME:-}" && -x "$HOME/Library/Android/jdk-17/Contents/Home/bin/java" ]]; then
  export JAVA_HOME="$HOME/Library/Android/jdk-17/Contents/Home"
fi
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
image='system-images;android-35;google_apis;arm64-v8a'
if [[ ! -f "$ANDROID_HOME/system-images/android-35/google_apis/arm64-v8a/system.img" ]]; then
  echo "请先安装 Android 镜像，运行 sdkmanager emulator '$image'" >&2
  exit 1
fi
shasum -a 256 "$apk"
export ANDROID_AVD_HOME="$(mktemp -d -t evowork-avd.XXXXXXXX)"
name="EvoWorkSmoke$$"
port=5582
serial="emulator-$port"
if adb devices | grep -q "^$serial[[:space:]]"; then
  echo "$serial 已在使用，请换用空闲端口" >&2
  exit 1
fi
printf 'no\n' | avdmanager create avd -n "$name" -k "$image" -d pixel_6
emulator -avd "$name" -port "$port" -no-snapshot -no-window -no-audio -no-boot-anim \
  -gpu software -camera-front none -camera-back none -no-metrics > "$ANDROID_AVD_HOME/boot.log" 2>&1 &
pid=$!
cleanup() {
  if kill -0 "$pid" 2>/dev/null; then
    if adb -s "$serial" emu avd name 2>/dev/null | tr -d '\r' | grep -x "$name" >/dev/null; then
      adb -s "$serial" emu kill >/dev/null || true
    else
      kill "$pid" || true
    fi
  fi
  wait "$pid" || true
  avdmanager delete avd -n "$name" >/dev/null || true
}
trap cleanup EXIT
echo "启动 ${name}，日志在 $ANDROID_AVD_HOME/boot.log"
for ((i=0; i<120; i++)); do
  if ! kill -0 "$pid" 2>/dev/null; then
    tail -30 "$ANDROID_AVD_HOME/boot.log"
    exit 1
  fi
  if [[ "$(adb -s "$serial" shell getprop sys.boot_completed 2>/dev/null || true)" == 1 ]]; then
    actual="$(adb -s "$serial" emu avd name | tr -d '\r' | head -n 1)"
    if [[ "$actual" != "$name" ]]; then
      echo "模拟器名称不匹配 $actual / $name" >&2
      exit 1
    fi
    # Android 15 的 Pixel 6 冷启动有时只为 128 px 的屏幕开孔预留 63 px。
    # 在新建的测试设备上重新加载原生开孔配置，让 SystemUI 重算状态栏。
    python3 "$here/pixel6-insets.py" "$serial" "$name"
    adb -s "$serial" shell wm dismiss-keyguard
    if ! python3 -u "$here/android-smoke.py" "$serial" --apk "$apk" --output "$output" --expect-cutout 2>&1 | tee "$output/smoke.log"; then
      adb -s "$serial" logcat -b crash -d -t 50
      adb -s "$serial" logcat -d -s ReactNativeJS:E AndroidRuntime:E | tail -50
      exit 1
    fi
    exit 0
  fi
  sleep 2
done
echo "模拟器启动超时" >&2
exit 1
