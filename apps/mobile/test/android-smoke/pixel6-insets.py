"""仅供自动化测试在新建的 Pixel 6 AVD 上执行。"""
import re
import subprocess
import sys
import time

serial, name = sys.argv[1:]
if not re.fullmatch(r'emulator-\d+', serial) or not re.fullmatch(r'EvoWork(Smoke|Camera)\d+', name):
    raise SystemExit("不是指定的临时 AVD")


def adb(*args):
    return subprocess.check_output(["adb", "-s", serial, *args], text=True, timeout=10)


if adb("emu", "avd", "name").splitlines()[0] != name:
    raise SystemExit("模拟器名称不匹配")
overlay = "com.android.internal.display.cutout.emulation.hole"


def dimensions():
    window = adb("shell", "dumpsys", "window", "displays")
    hole = re.search(r'mDisplayCutout=DisplayCutout\{insets=Rect\(\d+, (\d+)', window)
    bar = re.search(r'type=statusBars frame=\[0,0\]\[\d+,(\d+)\]', window)
    return (int(hole[1]), int(bar[1])) if bar and hole else (0, 0)


def settle(condition, seconds):
    deadline = time.monotonic() + seconds
    count = 0
    while time.monotonic() < deadline:
        cutout, height = dimensions()
        count = count + 1 if condition(cutout, height) else 0
        if count >= 3:
            print("Pixel 6  开孔", cutout, "px，状态栏", height, "px")
            return True
        time.sleep(0.7)
    return False


# 首次开机的 sys.boot_completed 早于设备自带的开孔资源加载。
if not settle(lambda cutout, height: cutout == 128, 50):
    raise SystemExit("Pixel 6 原始开孔配置尚未就绪")
for attempt in range(3):
    if settle(lambda cutout, height: cutout == 128 and height >= cutout, 4):
        break
    try:
        adb("shell", "cmd", "overlay", "enable", "--user", "0", overlay)
        settle(lambda cutout, height: cutout != 128 and height > 0, 4)
    finally:
        adb("shell", "cmd", "overlay", "disable", "--user", "0", overlay)
else:
    if not settle(lambda cutout, height: cutout == 128 and height >= cutout, 8):
        raise SystemExit("状态栏仍有裁切，停止验证")
