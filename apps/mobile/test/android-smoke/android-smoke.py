"""在已解锁的专用 Android 模拟器上测试 EvoWork APK，无需账户、Metro 或第三方 Python 包。"""
import argparse
import os
from pathlib import Path
import re
import shutil
import subprocess
import time
import xml.etree.ElementTree as ET

APP = "cn.nucleant.evowork.mobile"
DEFAULT = "https://id.evowork.cn"
CUSTOM = "https://id.example.test"
OPEN = "企业私有部署？设置自定义服务地址"
SAVE = "保存服务器地址"
RESET = "恢复默认云端"
LOGIN = "使用浏览器登录"

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("serial", help="专用模拟器的 adb 序列号，例如 emulator-5554")
parser.add_argument("--apk", type=Path, required=True)
parser.add_argument("--output", type=Path, required=True)
parser.add_argument("--expect-cutout", action="store_true", help="等待 Pixel 6 的真实开孔配置生效")
args = parser.parse_args()
if not re.fullmatch(r"emulator-\d+", args.serial):
    parser.error("请指定测试模拟器，禁止使用个人手机")
sdk = Path(os.getenv("ANDROID_HOME") or os.getenv("ANDROID_SDK_ROOT") or Path.home() / "Library/Android/sdk")
adb_path = shutil.which("adb") or str(sdk / "platform-tools/adb")


def adb(*parts, binary=False):
    result = subprocess.run([adb_path, "-s", args.serial, *map(str, parts)],
                            stdout=subprocess.PIPE, check=True, timeout=90)
    return result.stdout if binary else result.stdout.decode().strip()


def shell(*parts):
    return adb("shell", *parts)


def screen(*labels):
    end = time.monotonic() + 25
    while time.monotonic() < end:
        raw = adb("exec-out", "uiautomator", "dump", "/dev/tty")
        if "</hierarchy>" in raw:
            tree = ET.fromstring(raw[:raw.index("</hierarchy>") + len("</hierarchy>")])
            nodes = {n.get(k): n for n in tree.iter("node") if n.get("package") == APP
                     for k in ("text", "content-desc") if n.get(k)}
            if all(label in nodes for label in labels):
                return nodes
        time.sleep(0.4)
    capture("failure")
    raise RuntimeError(f"界面未出现预期内容 {labels}，请检查模拟器前台和 adb logcat")


def capture(name):
    args.output.mkdir(parents=True, exist_ok=True)
    (args.output / f"{name}.png").write_bytes(adb("exec-out", "screencap", "-p", binary=True))


def tap(node):
    left, top, right, bottom = map(int, re.findall(r"\d+", node.get("bounds")))
    shell("input", "tap", (left + right) // 2, (top + bottom) // 2)


def replace_address(nodes, previous, value):
    field = nodes[previous]
    if field.get("class") != "android.widget.EditText":
        raise RuntimeError("未找到企业地址输入框")
    tap(field)
    time.sleep(0.6)
    shell("input", "keyevent", "KEYCODE_MOVE_END", *(["KEYCODE_DEL"] * len(previous)))
    shell("input", "text", value)
    if "mInputShown=true" in shell("dumpsys", "input_method"):
        shell("input", "keyevent", "BACK")
    tap(screen(value, SAVE)[SAVE])


def launch(expected):
    status = shell("am", "start", "-S", "-W", "-n", APP + "/.MainActivity")
    if "Status: ok" not in status:
        raise RuntimeError(status)
    return screen("连接执行电脑", LOGIN, "当前服务器：" + expected)


if shell("getprop", "ro.kernel.qemu") != "1":
    raise RuntimeError("仅支持测试模拟器")
print("Android", shell("getprop", "ro.build.version.release"), shell("getprop", "ro.product.cpu.abi"))
result = adb("install", "-r", args.apk)
if "Success" not in result:
    raise RuntimeError(result)
print("PASS  安装 APK")
home = launch(DEFAULT)
deadline = time.monotonic() + 20
while True:
    window = shell('dumpsys', 'window')
    cutout = re.search(r'mDisplayCutout=DisplayCutout\{insets=Rect\(\d+, (\d+)', window)
    bar = re.search(r'type=statusBars frame=\[0,0\]\[\d+,(\d+)\]', window)
    if bar and cutout and int(bar[1]) >= int(cutout[1]) and (not args.expect_cutout or int(cutout[1]) > 0):
        break
    if time.monotonic() >= deadline:
        raise RuntimeError('模拟器状态栏没有覆盖完整开孔区域')
    time.sleep(0.5)
print(f'PASS  状态栏高度 {bar[1]} px，开孔区域 {cutout[1]} px')
capture("01-login")
print("PASS  冷启动并显示登录与配对页")
tap(home[OPEN])
nodes = screen(DEFAULT, SAVE, RESET)
print("PASS  展开自定义服务器设置")
pid = shell("pidof", APP)
shell("input", "keyevent", "HOME")
time.sleep(1)
shell("am", "start", "-W", "-a", "android.intent.action.MAIN",
      "-c", "android.intent.category.LAUNCHER", "-n", APP + "/.MainActivity")
nodes = screen(DEFAULT, SAVE, RESET)
if not pid or shell("pidof", APP) != pid:
    raise RuntimeError("回前台时应用进程已更换")
print("PASS  切到后台再返回，原进程和已展开的设置页仍在")
invalid = "http://id.example.test"
replace_address(nodes, DEFAULT, invalid)
nodes = screen("公网服务地址必须使用 HTTPS。", "当前服务器：" + DEFAULT, invalid)
capture("02-http-rejected")
print("PASS  拒绝公网 HTTP 地址并保留原设置")
replace_address(nodes, invalid, CUSTOM)
screen("当前服务器：" + CUSTOM, RESET)
time.sleep(0.6)
nodes = launch(CUSTOM)
capture("03-persisted")
print("PASS  保存 HTTPS 地址，强制停止并重启后设置仍然生效")
tap(nodes[RESET])
screen("当前服务器：" + DEFAULT)
time.sleep(0.6)
launch(DEFAULT)
capture("04-restored")
print("PASS  恢复默认云端，重启后生效")
