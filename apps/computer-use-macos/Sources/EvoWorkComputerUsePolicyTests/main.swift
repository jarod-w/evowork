import CoreFoundation
import CoreGraphics
import EvoWorkComputerUsePolicy

func check(_ condition: @autoclosure () -> Bool, _ name: String) {
    precondition(condition(), "Native policy check failed: \(name)")
}

func window(_ number: Int, pid: Int32 = 42, layer: Int = 0, x: Double = 10, width: Double = 800) -> [String: Any] {
    [
        kCGWindowOwnerPID as String: pid,
        kCGWindowLayer as String: layer,
        kCGWindowNumber as String: number,
        kCGWindowBounds as String: ["X": x, "Y": 20, "Width": width, "Height": 600]
    ]
}

func solidImage(width: Int, height: Int, gray: UInt8, patch: (x: Int, y: Int, w: Int, h: Int, gray: UInt8)? = nil) -> CGImage {
    var bytes = [UInt8](repeating: gray, count: width * height)
    if let patch {
        for py in max(0, patch.y)..<min(height, patch.y + patch.h) {
            for px in max(0, patch.x)..<min(width, patch.x + patch.w) {
                bytes[py * width + px] = patch.gray
            }
        }
    }
    let context = CGContext(
        data: &bytes,
        width: width,
        height: height,
        bitsPerComponent: 8,
        bytesPerRow: width,
        space: CGColorSpaceCreateDeviceGray(),
        bitmapInfo: CGImageAlphaInfo.none.rawValue
    )!
    return context.makeImage()!
}

struct NativePolicyTests {
    static func main() {
        let origin = CGPoint(x: 10, y: 20)
        // 1. 应用分类：常规已签名应用放行进入用户/企业准入，硬禁止与冒充仍严格拦截
        check(applicationKind(bundleID: "com.apple.iWork.Pages", signingID: "com.apple.iWork.Pages", teamID: nil, appleSigned: true) == "ordinary", "Apple office discovered")
        check(applicationKind(bundleID: "com.apple.TextEdit", signingID: "com.apple.TextEdit", teamID: "FAKE123456", appleSigned: false) == "unknown", "Apple bundle spoof denied")
        check(applicationKind(bundleID: "com.apple.UnknownSystemApp", signingID: "com.apple.UnknownSystemApp", teamID: "AB12CD34EF", appleSigned: false) == "unknown", "com.apple.* prefix spoof denied")
        check(applicationKind(bundleID: "com.microsoft.Word", signingID: "com.microsoft.Word", teamID: "UBF8T346G9", appleSigned: false) == "ordinary", "Microsoft office publisher")
        check(applicationKind(bundleID: "com.microsoft.Word", signingID: "com.microsoft.Word", teamID: "FAKE123456", appleSigned: false) == "unknown", "wrong publisher denied")
        check(applicationKind(bundleID: "com.microsoft.Word", signingID: "different", teamID: "UBF8T346G9", appleSigned: false) == "unknown", "signing identifier mismatch")
        check(applicationKind(bundleID: "com.apple.Terminal", signingID: "com.apple.Terminal", teamID: nil, appleSigned: true) == "terminal", "terminal separated before activation")
        check(applicationKind(bundleID: "com.github.wez.wezterm", signingID: "com.github.wez.wezterm", teamID: "AB12CD34EF", appleSigned: false) == "terminal", "extended terminal denied")
        check(applicationKind(bundleID: "com.bitwarden.desktop", signingID: "com.bitwarden.desktop", teamID: "AB12CD34EF", appleSigned: false) == "credentials", "password manager denied")
        check(applicationKind(bundleID: "com.youqu.todesk.mac", signingID: "com.youqu.todesk.mac", teamID: "AB12CD34EF", appleSigned: false) == "remote-desktop", "remote desktop denied")
        check(applicationKind(bundleID: "com.apple.installer", signingID: "com.apple.installer", teamID: nil, appleSigned: true) == "system", "installer denied")
        check(applicationKind(bundleID: "com.google.Chrome", signingID: "com.google.Chrome", teamID: "EQHXZ8M8AV", appleSigned: false) == "browser", "browser cannot use ordinary route")
        check(applicationKind(bundleID: "com.example.EnterpriseERP", signingID: "com.example.EnterpriseERP", teamID: "AB12CD34EF", appleSigned: false) == "ordinary", "valid signed enterprise app admitted to ordinary")
        check(applicationKind(bundleID: "com.example.Unsigned", signingID: "com.example.Unsigned", teamID: nil, appleSigned: false) == "unknown", "missing teamID denied")
        check(applicationKind(bundleID: "com.example.InvalidTeam", signingID: "com.example.InvalidTeam", teamID: "short", appleSigned: false) == "unknown", "invalid teamID format denied")
        check(applicationKind(bundleID: "com.example.LowerTeam", signingID: "com.example.LowerTeam", teamID: "ab12cd34ef", appleSigned: false) == "unknown", "lowercase teamID denied")
        for (bundleID, publisher) in [("com.tencent.xinWeChat", "5A4RE8SF68"), ("com.tencent.WeWorkMac", "88L2Q4487U"), ("com.yinxiang.Mac", "7D498F54KM"), ("com.kingsoft.wpsoffice.mac", "YK4WKE5WAM"), ("org.mozilla.thunderbird", "43AQ936H96")] {
            check(applicationKind(bundleID: bundleID, signingID: bundleID, teamID: publisher, appleSigned: false) == "ordinary", "pinned app publisher accepted: \(bundleID)")
            check(applicationKind(bundleID: bundleID, signingID: bundleID, teamID: "FAKE123456", appleSigned: false) == "unknown", "pinned app wrong publisher denied: \(bundleID)")
            check(applicationKind(bundleID: bundleID, signingID: bundleID, teamID: nil, appleSigned: false) == "unknown", "pinned app missing publisher denied: \(bundleID)")
            check(applicationKind(bundleID: bundleID, signingID: "com.example.Spoof", teamID: publisher, appleSigned: false) == "unknown", "pinned app signing id mismatch denied: \(bundleID)")
        }

        // 2. 坐标、拖拽与窗口绑定
        check(validatedWindowPoint(x: 0, y: 0, width: 800, height: 600) == CGPoint.zero, "window origin accepted")
        check(validatedWindowPoint(x: 800, y: 10, width: 800, height: 600) == nil, "exclusive right edge")
        check(validatedWindowPoint(x: -1, y: 0, width: 800, height: 600) == nil, "negative coordinate denied")
        check(validatedWindowPoint(x: .nan, y: 0, width: 800, height: 600) == nil, "NaN denied")
        check(validatedWindowPoint(x: 0, y: 0, width: .infinity, height: 600) == nil, "invalid bounds denied")
        let rectangle = CGRect(x: 10, y: 20, width: 3000, height: 600)
        let path = validatedDragPath(from: origin, to: CGPoint(x: 110, y: 120), window: rectangle, duration: 500)
        check(path?.last == CGPoint(x: 110, y: 120) && path?.count == 25, "drag reaches exact endpoint with interruption steps")
        check(validatedDragPath(from: origin, to: CGPoint(x: 2011, y: 20), window: rectangle, duration: 500) == nil, "drag distance budget")
        check(validatedDragPath(from: origin, to: CGPoint(x: 10, y: 620), window: rectangle, duration: 500) == nil, "drag endpoint outside window")
        check(validatedDragPath(from: origin, to: CGPoint(x: 110, y: 120), window: rectangle, duration: 2001) == nil, "drag duration budget")
        let size = CGSize(width: 800, height: 600)
        let entries = [window(1, pid: 43), window(2, layer: 1), window(3, x: 11), window(4, width: .nan), window(5)]
        check(matchingWindowNumbers(entries, processID: 42, origin: origin, size: size) == [5], "unique process/window match")
        check(matchingWindowNumbers(entries + [window(6)], processID: 42, origin: origin, size: size) == [5, 6], "ambiguous windows remain visible to caller")
        check(matchingWindowNumbers([window(1, pid: 43)], processID: 42, origin: origin, size: size).isEmpty, "other process denied")

        // 3. UTF-16 文本选区
        let range = selectedTextRange(value: "😀 前缀目标后缀", text: "目标", prefix: "前缀", suffix: "后缀", mode: "replace", existing: nil)
        check(range?.location == 5 && range?.length == 2, "UTF-16 text range")
        check(selectedTextRange(value: "目标 目标", text: "目标", prefix: "", suffix: "", mode: "replace", existing: nil) == nil, "duplicate text denied")
        check(selectedTextRange(value: "aaa", text: "aa", prefix: "", suffix: "", mode: "replace", existing: nil) == nil, "overlapping duplicate denied")
        check(selectedTextRange(value: "é", text: "e\u{301}", prefix: "", suffix: "", mode: "replace", existing: nil) == nil, "different UTF-16 normalization denied")
        check(selectedTextRange(value: "正文", text: "", prefix: "", suffix: "", mode: "replace", existing: nil) == nil, "empty text denied")
        let value = "甲乙丙丁戊"
        let fromLeft = selectedTextRange(value: value, text: "丁", prefix: "", suffix: "", mode: "extend", existing: CFRange(location: 1, length: 1))
        check(fromLeft?.location == 1 && fromLeft?.length == 3, "extend selection right")
        let fromRight = selectedTextRange(value: value, text: "乙", prefix: "", suffix: "", mode: "extend", existing: CFRange(location: 3, length: 1))
        check(fromRight?.location == 1 && fromRight?.length == 3, "extend selection left")
        check(selectedTextRange(value: value, text: "乙", prefix: "", suffix: "", mode: "extend", existing: nil) == nil, "missing original selection denied")
        check(selectedTextRange(value: value, text: "乙", prefix: "", suffix: "", mode: "extend", existing: CFRange(location: 4, length: 2)) == nil, "out-of-bounds selection denied")

        // 4. 元素快照稳定性校验
        let snapA = ElementSnapshot(role: "AXButton", subrole: "", title: "查询", description: "", enabled: true, x: 100, y: 200, width: 80, height: 30)
        let snapJitter = ElementSnapshot(role: "AXButton", subrole: "", title: "查询", description: "", enabled: true, x: 101.5, y: 199, width: 80, height: 30)
        let snapMoved = ElementSnapshot(role: "AXButton", subrole: "", title: "查询", description: "", enabled: true, x: 110, y: 200, width: 80, height: 30)
        let snapRetitled = ElementSnapshot(role: "AXButton", subrole: "", title: "删除", description: "", enabled: true, x: 100, y: 200, width: 80, height: 30)
        check(elementSnapshotMatches(snapA, snapJitter), "element sub-2pt jitter accepted")
        check(!elementSnapshotMatches(snapA, snapMoved), "element moved rejected")
        check(!elementSnapshotMatches(snapA, snapRetitled), "element title change rejected")

        // 5. 视觉容错签名比对（容忍光标闪烁，拒绝页面跳转与目标遮挡）
        let baseImg = solidImage(width: 256, height: 256, gray: 200)
        let blinkImg = solidImage(width: 256, height: 256, gray: 200, patch: (x: 10, y: 10, w: 4, h: 12, gray: 30))
        let navigatedImg = solidImage(width: 256, height: 256, gray: 40)
        let occludedImg = solidImage(width: 256, height: 256, gray: 200, patch: (x: 100, y: 100, w: 60, h: 60, gray: 20))
        let baseGlobal = grayscaleGridSignature(from: baseImg, gridSize: 16)!
        let blinkGlobal = grayscaleGridSignature(from: blinkImg, gridSize: 16)!
        let navGlobal = grayscaleGridSignature(from: navigatedImg, gridSize: 16)!
        check(visualSignaturesMatch(baseGlobal, blinkGlobal), "tiny cursor blink tolerated in global visual check")
        check(!visualSignaturesMatch(baseGlobal, navGlobal), "page navigation rejected in global visual check")
        let targetRegion = CGRect(x: 96, y: 96, width: 64, height: 64)
        let basePatch = grayscaleGridSignature(from: baseImg, region: targetRegion, gridSize: 8)!
        let occludedPatch = grayscaleGridSignature(from: occludedImg, region: targetRegion, gridSize: 8)!
        check(!visualSignaturesMatch(basePatch, occludedPatch, maxMeanDiff: 12.0, maxChangedRatio: 0.20), "popup occluding target point rejected")

        // 6. 精准物理中断判定（12 §6.3）
        let winRect = CGRect(x: 100, y: 100, width: 500, height: 400)
        check(shouldInterruptForUserInput(kind: .tapDisabled, isSynthetic: false, keyCode: nil, location: nil, controlledWindow: winRect, targetIsFrontmost: false, performingPointerAction: false, pointerAnchor: nil, approvalPaused: true), "tapDisabled always interrupts")
        check(!shouldInterruptForUserInput(kind: .mouseButton, isSynthetic: true, keyCode: nil, location: CGPoint(x: 200, y: 200), controlledWindow: winRect, targetIsFrontmost: true, performingPointerAction: true, pointerAnchor: CGPoint(x: 200, y: 200), approvalPaused: false), "synthetic event never interrupts")
        check(shouldInterruptForUserInput(kind: .keyDown, isSynthetic: false, keyCode: 53, location: nil, controlledWindow: winRect, targetIsFrontmost: false, performingPointerAction: false, pointerAnchor: nil, approvalPaused: false), "Escape always interrupts even when backgrounded")
        check(!shouldInterruptForUserInput(kind: .mouseMove, isSynthetic: false, keyCode: nil, location: CGPoint(x: 250, y: 250), controlledWindow: winRect, targetIsFrontmost: true, performingPointerAction: false, pointerAnchor: nil, approvalPaused: false), "idle mouse move does not falsely interrupt")
        check(!shouldInterruptForUserInput(kind: .mouseMove, isSynthetic: false, keyCode: nil, location: CGPoint(x: 210, y: 210), controlledWindow: winRect, targetIsFrontmost: true, performingPointerAction: true, pointerAnchor: CGPoint(x: 200, y: 200), approvalPaused: false), "tiny jitter during pointer action tolerated")
        check(shouldInterruptForUserInput(kind: .mouseMove, isSynthetic: false, keyCode: nil, location: CGPoint(x: 250, y: 200), controlledWindow: winRect, targetIsFrontmost: true, performingPointerAction: true, pointerAnchor: CGPoint(x: 200, y: 200), approvalPaused: false), "deliberate mouse grab during pointer action interrupts")
        check(!shouldInterruptForUserInput(kind: .mouseButton, isSynthetic: false, keyCode: nil, location: CGPoint(x: 800, y: 200), controlledWindow: winRect, targetIsFrontmost: true, performingPointerAction: false, pointerAnchor: nil, approvalPaused: false), "click outside controlled window does not interrupt")
        check(shouldInterruptForUserInput(kind: .mouseButton, isSynthetic: false, keyCode: nil, location: CGPoint(x: 200, y: 200), controlledWindow: winRect, targetIsFrontmost: true, performingPointerAction: false, pointerAnchor: nil, approvalPaused: false), "click inside controlled window interrupts")
        check(!shouldInterruptForUserInput(kind: .keyDown, isSynthetic: false, keyCode: 0, location: nil, controlledWindow: winRect, targetIsFrontmost: false, performingPointerAction: false, pointerAnchor: nil, approvalPaused: false), "typing in another app does not interrupt")
        check(shouldInterruptForUserInput(kind: .keyDown, isSynthetic: false, keyCode: 0, location: nil, controlledWindow: winRect, targetIsFrontmost: true, performingPointerAction: false, pointerAnchor: nil, approvalPaused: false), "typing in controlled app interrupts")
        check(!shouldInterruptForUserInput(kind: .flagsChanged, isSynthetic: false, keyCode: nil, location: nil, controlledWindow: winRect, targetIsFrontmost: true, performingPointerAction: false, pointerAnchor: nil, approvalPaused: false), "modifier key alone does not interrupt")
        check(!shouldInterruptForUserInput(kind: .mouseButton, isSynthetic: false, keyCode: nil, location: CGPoint(x: 200, y: 200), controlledWindow: winRect, targetIsFrontmost: true, performingPointerAction: false, pointerAnchor: nil, approvalPaused: true), "approval pause suppresses user click interrupt")

        // 7. 后台并行动作分流与多窗口精确匹配
        check(supportsBackgroundAction(method: "click", hasElementIndex: true, clickCount: 1, button: "left"), "AX single left click supports background")
        check(!supportsBackgroundAction(method: "click", hasElementIndex: true, clickCount: 2, button: "left"), "double click requires foreground")
        check(!supportsBackgroundAction(method: "click", hasElementIndex: true, clickCount: 1, button: "right"), "right click requires foreground")
        check(!supportsBackgroundAction(method: "click", hasElementIndex: false, clickCount: 1, button: "left"), "coordinate click requires foreground")
        check(supportsBackgroundAction(method: "set_value", hasElementIndex: true), "AX set_value supports background")
        check(supportsBackgroundAction(method: "perform_secondary_action", hasElementIndex: true), "AX secondary action supports background")
        check(supportsBackgroundAction(method: "select_text", hasElementIndex: true), "AX select_text supports background")
        check(!supportsBackgroundAction(method: "type_text", hasElementIndex: false), "type_text requires foreground")
        check(!supportsBackgroundAction(method: "paste", hasElementIndex: false), "paste requires foreground")
        check(!supportsBackgroundAction(method: "press_key", hasElementIndex: false), "press_key requires foreground")
        check(!supportsBackgroundAction(method: "drag", hasElementIndex: false), "drag requires foreground")
        let overlapping = entries + [window(6)]
        check(resolveWindowNumber(overlapping, processID: 42, origin: origin, size: size) == nil, "ambiguous overlapping windows rejected when unspecified")
        check(resolveWindowNumber(overlapping, processID: 42, origin: origin, size: size, preferredWindowId: "6") == 6, "explicit window_id disambiguates overlapping windows")
        check(resolveWindowNumber(overlapping, processID: 42, origin: origin, size: size, preferredWindowId: "99") == nil, "unknown preferred window_id rejected")

        print("Native policy checks passed.")
    }
}

NativePolicyTests.main()
