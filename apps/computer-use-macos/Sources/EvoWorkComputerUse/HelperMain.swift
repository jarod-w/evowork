import AppKit
import ApplicationServices
import ScreenCaptureKit
import Security
import Darwin
import CryptoKit
import EvoWorkComputerUsePolicy

// 单一权限主体；不启动网络服务，不读取模型参数以外的文件，不写屏幕正文日志。
let frameLimit = 16 * 1024 * 1024
struct Failure: Error { let code: String }
func fail(_ code: String) throws -> Never { throw Failure(code: code) }
func ax(_ element: AXUIElement, _ attribute: String) -> CFTypeRef? {
    var value: CFTypeRef?
    return AXUIElementCopyAttributeValue(element, attribute as CFString, &value) == .success ? value : nil
}
func pointValue(_ value: CFTypeRef?) -> CGPoint? {
    guard let value, CFGetTypeID(value) == AXValueGetTypeID() else { return nil }
    var point = CGPoint.zero
    return AXValueGetValue(unsafeBitCast(value, to: AXValue.self), .cgPoint, &point) ? point : nil
}
func sizeValue(_ value: CFTypeRef?) -> CGSize? {
    guard let value, CFGetTypeID(value) == AXValueGetTypeID() else { return nil }
    var size = CGSize.zero
    return AXValueGetValue(unsafeBitCast(value, to: AXValue.self), .cgSize, &size) ? size : nil
}
struct AppProof { let identity: String; let kind: String }
func proof(_ app: NSRunningApplication) -> AppProof? {
    guard let url = app.bundleURL else { return nil }
    var code: SecStaticCode?
    guard SecStaticCodeCreateWithPath(url as CFURL, [], &code) == errSecSuccess, let code,
          SecStaticCodeCheckValidity(code, [], nil) == errSecSuccess else { return nil }
    var info: CFDictionary?
    guard SecCodeCopySigningInformation(code, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess,
          let dictionary = info as? [String: Any],
          let signingID = dictionary[kSecCodeInfoIdentifier as String] as? String,
          let bundleID = app.bundleIdentifier, signingID == bundleID else { return nil }
    // 校验受信签名链，并将实际运行进程绑定到同一磁盘签名；拒绝 ad-hoc/换包/伪造 bundle id。
    var anchor: SecRequirement?, apple: SecRequirement?, designated: SecRequirement?, running: SecCode?, runningStatic: SecStaticCode?, runningInfo: CFDictionary?
    guard SecRequirementCreateWithString("anchor apple generic" as CFString, [], &anchor) == errSecSuccess, let anchor,
          SecStaticCodeCheckValidity(code, [], anchor) == errSecSuccess,
          SecCodeCopyDesignatedRequirement(code, [], &designated) == errSecSuccess, let designated,
          SecCodeCopyGuestWithAttributes(nil, [kSecGuestAttributePid as String: app.processIdentifier] as CFDictionary, [], &running) == errSecSuccess, let running,
          SecCodeCheckValidity(running, [], designated) == errSecSuccess,
          SecCodeCopyStaticCode(running, [], &runningStatic) == errSecSuccess, let runningStatic,
          SecCodeCopySigningInformation(runningStatic, SecCSFlags(rawValue: kSecCSSigningInformation), &runningInfo) == errSecSuccess,
          let live = runningInfo as? [String: Any], let hash = live[kSecCodeInfoUnique as String] as? Data,
          live[kSecCodeInfoIdentifier as String] as? String == signingID,
          live[kSecCodeInfoTeamIdentifier as String] as? String == dictionary[kSecCodeInfoTeamIdentifier as String] as? String,
          let diskExecutable = dictionary[kSecCodeInfoMainExecutable as String] as? URL,
          let liveExecutable = live[kSecCodeInfoMainExecutable as String] as? URL,
          diskExecutable.resolvingSymlinksInPath() == liveExecutable.resolvingSymlinksInPath(),
          SecStaticCodeCheckValidity(runningStatic, [], designated) == errSecSuccess else { return nil }
    // SecCodeCopyStaticCode 默认对应实际运行架构；不同切片的 CDHash 本来不同。
    // 对运行切片单独验签，并用它的 CDHash 绑定持久授权，不能拿磁盘默认切片做相等判断。
    _ = SecRequirementCreateWithString("anchor apple" as CFString, [], &apple)
    let appleSigned = apple.map { SecStaticCodeCheckValidity(code, [], $0) == errSecSuccess } ?? false
    let kind = applicationKind(bundleID: bundleID, signingID: signingID, teamID: dictionary[kSecCodeInfoTeamIdentifier as String] as? String, appleSigned: appleSigned)
    return AppProof(identity: hash.map { String(format: "%02x", $0) }.joined(), kind: kind)
}

// 私有继承 stdio 之外，再验证真实父进程签名；模型和环境变量不能声明调用方身份。
func trustedCaller() -> Bool {
    guard getppid() > 1 else { return false }
    var own: SecCode?, ownStatic: SecStaticCode?, ownInfo: CFDictionary?
    guard SecCodeCopySelf([], &own) == errSecSuccess, let own,
          SecCodeCopyStaticCode(own, [], &ownStatic) == errSecSuccess, let ownStatic,
          SecCodeCopySigningInformation(ownStatic, SecCSFlags(rawValue: kSecCSSigningInformation), &ownInfo) == errSecSuccess,
          let info = ownInfo as? [String: Any], let team = info[kSecCodeInfoTeamIdentifier as String] as? String,
          team.count == 10, team.allSatisfy({ "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".contains($0) }) else { return false }
    var peer: SecCode?, requirement: SecRequirement?
    let rule = "anchor apple generic and certificate leaf[subject.OU] = \"\(team)\" and identifier \"com.evowork.desktop\""
    guard SecRequirementCreateWithString(rule as CFString, [], &requirement) == errSecSuccess, let requirement,
          SecCodeCopyGuestWithAttributes(nil, [kSecGuestAttributePid as String: getppid()] as CFDictionary, [], &peer) == errSecSuccess, let peer else { return false }
    return SecCodeCheckValidity(peer, [], requirement) == errSecSuccess
}

@MainActor final class OverlayBorderView: NSView {
    override func draw(_ dirtyRect: NSRect) {
        NSColor.clear.setFill()
        dirtyRect.fill()
        let inset = bounds.insetBy(dx: 3, dy: 3)
        let path = NSBezierPath(roundedRect: inset, xRadius: 10, yRadius: 10)
        path.lineWidth = 3
        NSColor.systemBlue.withAlphaComponent(0.85).setStroke()
        path.stroke()
    }
}

@MainActor final class HudStopTarget: NSObject {
    let onStop: @MainActor () -> Void
    init(_ onStop: @escaping @MainActor () -> Void) { self.onStop = onStop }
    @objc func clicked() { onStop() }
}

@MainActor final class Controller {
    var elements: [Int: AXUIElement] = [:]
    var elementSnapshots: [Int: ElementSnapshot] = [:]
    var focusedSnapshot: ElementSnapshot?
    var snapshot: [String: Any]?
    var controlledWindowRect: CGRect?
    var controlledProcessID: pid_t?
    var controlledWindowId: String?
    var backgroundMode = false
    var performingPointerAction = false
    var pointerAnchor: CGPoint?
    var observedText = ""
    var observedFingerprint = ""
    var currentFingerprint = ""
    var confirmationText = ""
    var confirmationComplete = true
    var screenshotBound = false
    var observedScreenshot: CGImage?
    var observedGlobalVisual: [UInt8]?
    var approvalPaused = false
    var observedAt = Date.distantPast
    var interrupted = false
    var lastRequest = Date()
    var tap: CFMachPort?
    var statusItem: NSStatusItem?
    var borderWindow: NSWindow?
    var hudPanel: NSPanel?
    var hudLabel: NSTextField?
    var hudStopTarget: HudStopTarget?
    var termination: DispatchSourceSignal?
    var heartbeat: Timer?
    let syntheticMarker: Int64 = 0x45564f574f524b

    func cgToAppKitRect(_ cgRect: CGRect) -> NSRect {
        let primaryHeight = NSScreen.screens.first?.frame.height ?? 0
        return NSRect(x: cgRect.origin.x, y: primaryHeight - cgRect.origin.y - cgRect.height, width: cgRect.width, height: cgRect.height)
    }

    func updateOverlays(appName: String, bounds: [String: Any], stepText: String) {
        guard let x = bounds["x"] as? Double, let y = bounds["y"] as? Double,
              let width = bounds["width"] as? Double, let height = bounds["height"] as? Double else { return }
        let frame = cgToAppKitRect(CGRect(x: x, y: y, width: width, height: height))
        if borderWindow == nil {
            let win = NSWindow(contentRect: frame, styleMask: [.borderless], backing: .buffered, defer: false)
            win.isOpaque = false
            win.backgroundColor = .clear
            win.ignoresMouseEvents = true
            win.hasShadow = false
            win.level = .floating
            win.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
            win.contentView = OverlayBorderView(frame: NSRect(origin: .zero, size: frame.size))
            borderWindow = win
        }
        borderWindow?.setFrame(frame, display: true)
        borderWindow?.contentView?.frame = NSRect(origin: .zero, size: frame.size)
        borderWindow?.contentView?.needsDisplay = true
        borderWindow?.orderFrontRegardless()

        if hudPanel == nil {
            let screen = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1280, height: 800)
            let hudFrame = NSRect(x: screen.maxX - 336, y: screen.minY + 24, width: 312, height: 68)
            let panel = NSPanel(contentRect: hudFrame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
            panel.isOpaque = false
            panel.backgroundColor = NSColor.windowBackgroundColor.withAlphaComponent(0.95)
            panel.level = .floating
            panel.hasShadow = true
            panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
            let content = NSView(frame: NSRect(origin: .zero, size: hudFrame.size))
            content.wantsLayer = true
            content.layer?.cornerRadius = 12
            content.layer?.borderWidth = 1
            content.layer?.borderColor = NSColor.separatorColor.cgColor
            let label = NSTextField(wrappingLabelWithString: "")
            label.frame = NSRect(x: 12, y: 12, width: 210, height: 44)
            label.font = NSFont.systemFont(ofSize: 12, weight: .medium)
            label.lineBreakMode = .byTruncatingTail
            label.maximumNumberOfLines = 2
            content.addSubview(label)
            let target = HudStopTarget { [weak self] in
                self?.interrupted = true
                self?.hideOverlays()
            }
            hudStopTarget = target
            let button = NSButton(title: "停止", target: target, action: #selector(HudStopTarget.clicked))
            button.frame = NSRect(x: 230, y: 18, width: 68, height: 30)
            button.bezelStyle = .rounded
            content.addSubview(button)
            panel.contentView = content
            hudPanel = panel
            hudLabel = label
        }
        let modeText = backgroundMode ? "后台并行" : "前台控制"
        hudLabel?.stringValue = "EvoWork · \(appName)（\(modeText)）\n\(stepText)"
        hudPanel?.orderFrontRegardless()
    }

    func hideOverlays() {
        borderWindow?.orderOut(nil)
        hudPanel?.orderOut(nil)
    }

    func start() {
        NSApplication.shared.setActivationPolicy(.accessory)
        // SIGTERM 先撤销动作，留给 paste 的 defer 恢复剪贴板，再退出。
        signal(SIGTERM, SIG_IGN)
        termination = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
        termination?.setEventHandler { [weak self] in
            self?.interrupted = true
            self?.hideOverlays()
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { exit(0) }
        }
        termination?.resume()
        heartbeat = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            Task { @MainActor in
                guard let self else { return }
                if Date().timeIntervalSince(self.lastRequest) > 60 {
                    self.interrupted = true
                    self.hideOverlays()
                    exit(0)
                }
            }
        }
    }
    func verifyInstalledBundle(_ bundleID: String) -> (url: URL, name: String, proof: AppProof)? {
        guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleID) else { return nil }
        var code: SecStaticCode?
        guard SecStaticCodeCreateWithPath(url as CFURL, [], &code) == errSecSuccess, let code,
              SecStaticCodeCheckValidity(code, [], nil) == errSecSuccess else { return nil }
        var anchor: SecRequirement?, apple: SecRequirement?, info: CFDictionary?
        guard SecRequirementCreateWithString("anchor apple generic" as CFString, [], &anchor) == errSecSuccess, let anchor,
              SecStaticCodeCheckValidity(code, [], anchor) == errSecSuccess,
              SecCodeCopySigningInformation(code, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess,
              let dictionary = info as? [String: Any],
              let signingID = dictionary[kSecCodeInfoIdentifier as String] as? String,
              signingID == bundleID,
              let hash = dictionary[kSecCodeInfoUnique as String] as? Data else { return nil }
        _ = SecRequirementCreateWithString("anchor apple" as CFString, [], &apple)
        let appleSigned = apple.map { SecStaticCodeCheckValidity(code, [], $0) == errSecSuccess } ?? false
        let kind = applicationKind(bundleID: bundleID, signingID: signingID, teamID: dictionary[kSecCodeInfoTeamIdentifier as String] as? String, appleSigned: appleSigned)
        let bundle = Bundle(url: url)
        let displayName = (bundle?.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String)
            ?? (bundle?.object(forInfoDictionaryKey: "CFBundleName") as? String)
            ?? url.deletingPathExtension().lastPathComponent
        return (url, displayName, AppProof(identity: hash.map { String(format: "%02x", $0) }.joined(), kind: kind))
    }
    func guardSession() throws {
        if interrupted { hideOverlays(); try fail("USER_STOPPED") }
        guard let session = CGSessionCopyCurrentDictionary() as? [String: Any],
              session["CGSSessionScreenIsLocked"] as? Bool != true,
              session[kCGSessionOnConsoleKey as String] as? Bool == true else { hideOverlays(); try fail("SCREEN_LOCKED") }
    }
    func installInputMonitor() throws {
        if tap != nil { return }
        let mask = [CGEventType.keyDown, .leftMouseDown, .rightMouseDown, .otherMouseDown, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged, .mouseMoved, .scrollWheel].reduce(CGEventMask(0)) { $0 | (CGEventMask(1) << $1.rawValue) }
        let pointer = Unmanaged.passUnretained(self).toOpaque()
        guard let created = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .listenOnly, eventsOfInterest: mask, callback: { _, type, event, info in
            guard let info else { return Unmanaged.passUnretained(event) }
            let controller = Unmanaged<Controller>.fromOpaque(info).takeUnretainedValue()
            let kind: UserInputKind
            switch type {
            case .tapDisabledByTimeout, .tapDisabledByUserInput: kind = .tapDisabled
            case .keyDown: kind = .keyDown
            case .leftMouseDown, .rightMouseDown, .otherMouseDown: kind = .mouseButton
            case .leftMouseDragged, .rightMouseDragged, .otherMouseDragged: kind = .mouseDrag
            case .scrollWheel: kind = .scroll
            case .mouseMoved: kind = .mouseMove
            case .flagsChanged: kind = .flagsChanged
            default: return Unmanaged.passUnretained(event)
            }
            let isSynthetic = event.getIntegerValueField(.eventSourceUserData) == controller.syntheticMarker
            let keyCode: Int64? = kind == .keyDown ? event.getIntegerValueField(.keyboardEventKeycode) : nil
            let location = event.location
            MainActor.assumeIsolated {
                let targetIsFrontmost = controller.controlledProcessID != nil &&
                    NSWorkspace.shared.frontmostApplication?.processIdentifier == controller.controlledProcessID
                if shouldInterruptForUserInput(
                    kind: kind,
                    isSynthetic: isSynthetic,
                    keyCode: keyCode,
                    location: location,
                    controlledWindow: controller.controlledWindowRect,
                    targetIsFrontmost: targetIsFrontmost,
                    performingPointerAction: controller.performingPointerAction,
                    pointerAnchor: controller.pointerAnchor,
                    approvalPaused: controller.approvalPaused
                ) {
                    controller.interrupted = true
                    controller.hideOverlays()
                }
            }
            return Unmanaged.passUnretained(event)
        }, userInfo: pointer) else { try fail("PERMISSION_REQUIRED") }
        tap = created
        CFRunLoopAddSource(CFRunLoopGetMain(), CFMachPortCreateRunLoopSource(nil, created, 0), .commonModes)
        CGEvent.tapEnable(tap: created, enable: true)
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        statusItem?.button?.title = "EvoWork 正在控制 · Esc 停止"
    }
    func readElementSnapshot(_ node: AXUIElement) -> ElementSnapshot? {
        guard let role = ax(node, kAXRoleAttribute) as? String else { return nil }
        let subrole = ax(node, kAXSubroleAttribute) as? String ?? ""
        let title = ax(node, kAXTitleAttribute) as? String ?? ""
        let description = ax(node, kAXDescriptionAttribute) as? String ?? ""
        let enabled = ax(node, kAXEnabledAttribute) as? Bool ?? false
        let pos = pointValue(ax(node, kAXPositionAttribute)) ?? .zero
        let size = sizeValue(ax(node, kAXSizeAttribute)) ?? .zero
        return ElementSnapshot(role: role, subrole: subrole, title: title, description: description, enabled: enabled, x: pos.x, y: pos.y, width: size.width, height: size.height)
    }
    func app(_ params: [String: Any]) throws -> NSRunningApplication {
        try guardSession()
        guard let id = params["app"] as? String else { try fail("POLICY_DENIED") }
        guard let app = NSRunningApplication.runningApplications(withBundleIdentifier: id).first else { try fail("APP_NOT_FOUND") }
        guard let verified = proof(app), verified.kind == "ordinary", verified.identity == params["identity"] as? String else { try fail("POLICY_DENIED") }
        return app
    }
    func listAppWindows(_ app: NSRunningApplication) throws -> [(element: AXUIElement, info: [String: Any])] {
        guard AXIsProcessTrusted() else { try fail("PERMISSION_REQUIRED") }
        let root = AXUIElementCreateApplication(app.processIdentifier)
        let focusedWin: AXUIElement? = {
            guard let raw = ax(root, kAXFocusedWindowAttribute), CFGetTypeID(raw) == AXUIElementGetTypeID() else { return nil }
            return unsafeBitCast(raw, to: AXUIElement.self)
        }()
        let axWindows = ax(root, kAXWindowsAttribute) as? [AXUIElement] ?? (focusedWin.map { [$0] } ?? [])
        let cgEntries = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        var usedIds = Set<Int>()
        var results: [(AXUIElement, [String: Any])] = []
        for win in axWindows {
            guard let origin = pointValue(ax(win, kAXPositionAttribute)),
                  let size = sizeValue(ax(win, kAXSizeAttribute)), size.width > 0, size.height > 0,
                  ax(win, kAXMinimizedAttribute) as? Bool != true else { continue }
            let candidates = matchingWindowNumbers(cgEntries, processID: app.processIdentifier, origin: origin, size: size)
                .filter { !usedIds.contains($0) }
            guard let number = candidates.first else { continue }
            usedIds.insert(number)
            let isFocused = focusedWin.map { CFEqual($0, win) } ?? false
            let title = String((ax(win, kAXTitleAttribute) as? String ?? "").prefix(128))
            let scale = NSScreen.screens.first(where: { screen in
                guard let display = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber else { return false }
                return CGDisplayBounds(display.uint32Value).contains(CGPoint(x: origin.x + size.width / 2, y: origin.y + size.height / 2))
            })?.backingScaleFactor ?? 1
            results.append((win, [
                "app": app.bundleIdentifier!,
                "processId": Int(app.processIdentifier),
                "windowId": String(number),
                "title": title,
                "focused": isFocused,
                "x": origin.x,
                "y": origin.y,
                "width": size.width,
                "height": size.height,
                "scale": scale
            ]))
        }
        return results
    }
    func window(_ app: NSRunningApplication, preferredWindowId: String? = nil, allowBackground: Bool = false) throws -> (AXUIElement, [String: Any]) {
        guard AXIsProcessTrusted() else { try fail("PERMISSION_REQUIRED") }
        if !allowBackground {
            guard NSWorkspace.shared.frontmostApplication?.processIdentifier == app.processIdentifier else { try fail("STALE_STATE") }
        }
        let root = AXUIElementCreateApplication(app.processIdentifier)
        let cgEntries = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        if let preferredWindowId {
            let all = try listAppWindows(app)
            if let found = all.first(where: { ($0.info["windowId"] as? String) == preferredWindowId }) {
                var bounds = found.info
                bounds.removeValue(forKey: "title")
                bounds.removeValue(forKey: "focused")
                return (found.element, bounds)
            }
            try fail("WINDOW_NOT_FOUND")
        }
        let targetWin: AXUIElement? = {
            if let raw = ax(root, kAXFocusedWindowAttribute), CFGetTypeID(raw) == AXUIElementGetTypeID() {
                return unsafeBitCast(raw, to: AXUIElement.self)
            }
            if let raw = ax(root, kAXMainWindowAttribute), CFGetTypeID(raw) == AXUIElementGetTypeID() {
                return unsafeBitCast(raw, to: AXUIElement.self)
            }
            return (ax(root, kAXWindowsAttribute) as? [AXUIElement])?.first
        }()
        guard let win = targetWin else { try fail("WINDOW_NOT_FOUND") }
        guard let origin = pointValue(ax(win, kAXPositionAttribute)), let size = sizeValue(ax(win, kAXSizeAttribute)), size.width > 0, size.height > 0,
              ax(win, kAXMinimizedAttribute) as? Bool != true else { try fail("WINDOW_NOT_FOUND") }
        guard let number = resolveWindowNumber(cgEntries, processID: app.processIdentifier, origin: origin, size: size, preferredWindowId: preferredWindowId) else { try fail("WINDOW_NOT_FOUND") }
        return (win, ["app": app.bundleIdentifier!, "processId": Int(app.processIdentifier), "windowId": String(number), "x": origin.x, "y": origin.y, "width": size.width, "height": size.height, "scale": NSScreen.screens.first(where: { screen in
            guard let display = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber else { return false }
            return CGDisplayBounds(display.uint32Value).contains(CGPoint(x: origin.x + size.width / 2, y: origin.y + size.height / 2))
        })?.backingScaleFactor ?? 1])
    }
    func tree(_ root: AXUIElement, captureElements: Bool = true) -> String {
        if captureElements {
            elements.removeAll()
            elementSnapshots.removeAll()
        }
        var lines: [String] = [], bytes = 0, visited = Set<CFHashCode>()
        var hash = SHA256()
        var counter = 0
        confirmationText = ""; confirmationComplete = true
        func visit(_ node: AXUIElement, depth: Int) {
            guard depth <= 30, lines.count < 2000, bytes < 65536, !visited.contains(CFHash(node)) else { return }
            visited.insert(CFHash(node))
            if ax(node, "AXHidden") as? Bool == true { return }
            let role = ax(node, kAXRoleAttribute) as? String ?? "unknown"
            let subrole = ax(node, kAXSubroleAttribute) as? String ?? ""
            if subrole == kAXSecureTextFieldSubrole { lines.append("secureTextField"); return }
            counter += 1
            let index = counter
            let title = ax(node, kAXTitleAttribute) as? String ?? ""
            let value = ax(node, kAXValueAttribute) as? String ?? ""
            let description = ax(node, kAXDescriptionAttribute) as? String ?? ""
            let enabled = ax(node, kAXEnabledAttribute) as? Bool ?? false
            let position = pointValue(ax(node, kAXPositionAttribute)) ?? .zero
            let size = sizeValue(ax(node, kAXSizeAttribute)) ?? .zero
            if captureElements {
                elements[index] = node
                elementSnapshots[index] = ElementSnapshot(role: role, subrole: subrole, title: title, description: description, enabled: enabled, x: position.x, y: position.y, width: size.width, height: size.height)
            }
            hash.update(data: Data("\(CFHash(node))|\(role)|\(title)|\(description)|\(value)|\(position)|\(size)|\(enabled)".utf8))
            let detail = "[\(index)] \(role) \(title) value=\(value)\n"
            if confirmationText.utf8.count + detail.utf8.count <= 1024 * 1024 { confirmationText += detail }
            else { confirmationComplete = false }
            let line = "[\(index)] depth=\(depth) \(role) \(String(title.prefix(512))) value=\(String(value.prefix(2048)))"
            if bytes + line.utf8.count > 65536 { return }
            bytes += line.utf8.count; lines.append(line)
            for child in ax(node, kAXChildrenAttribute) as? [AXUIElement] ?? [] { visit(child, depth: depth + 1) }
        }
        visit(root, depth: 0)
        currentFingerprint = hash.finalize().map { String(format: "%02x", $0) }.joined()
        return lines.joined(separator: "\n")
    }
    func postKey(_ code: CGKeyCode, flags: CGEventFlags = []) throws {
        try guardSession()
        guard let down = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true), let up = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false) else { try fail("INTERNAL") }
        for event in [down, up] { event.flags = flags; event.setIntegerValueField(.eventSourceUserData, value: syntheticMarker); event.post(tap: .cghidEventTap) }
    }
    func point(_ params: [String: Any], _ xKey: String, _ yKey: String, _ bounds: [String: Any]) throws -> CGPoint {
        guard let x = params[xKey] as? Double, let y = params[yKey] as? Double,
              let width = bounds["width"] as? Double, let height = bounds["height"] as? Double,
              validatedWindowPoint(x: x, y: y, width: width, height: height) != nil else { try fail("POLICY_DENIED") }
        return CGPoint(x: x + (bounds["x"] as! Double), y: y + (bounds["y"] as! Double))
    }
    func mouse(_ type: CGEventType, _ location: CGPoint, _ button: CGMouseButton = .left, _ count: Int = 1) throws {
        try guardSession()
        guard let event = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: location, mouseButton: button) else { try fail("INTERNAL") }
        event.setIntegerValueField(.eventSourceUserData, value: syntheticMarker)
        event.setIntegerValueField(.mouseEventClickState, value: Int64(count)); event.post(tap: .cghidEventTap)
    }
    // 坐标动作需要最近成功截图；AX 元素中心也必须在当前窗口内。
    func actionPoint(_ params: [String: Any], _ selected: AXUIElement?, _ bounds: [String: Any]) throws -> CGPoint {
        if let selected {
            guard let origin = pointValue(ax(selected, kAXPositionAttribute)), let size = sizeValue(ax(selected, kAXSizeAttribute)), size.width > 0, size.height > 0 else { try fail("ELEMENT_NOT_FOUND") }
            return try point(["x": origin.x + size.width / 2 - (bounds["x"] as! Double), "y": origin.y + size.height / 2 - (bounds["y"] as! Double)], "x", "y", bounds)
        }
        guard screenshotBound else { try fail("POLICY_DENIED") }
        return try point(params, "x", "y", bounds)
    }
    // 中断清理不能再次调用 guardSession，否则会留下按住的鼠标。
    func releaseMouse(_ type: CGEventType, _ location: CGPoint, _ button: CGMouseButton) {
        guard let event = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: location, mouseButton: button) else { return }
        event.setIntegerValueField(.eventSourceUserData, value: syntheticMarker)
        event.post(tap: .cghidEventTap)
    }
    func capture(_ target: NSRunningApplication, _ bounds: [String: Any], allowBackground: Bool = false) async throws -> (image: CGImage, png: Data) {
        guard CGPreflightScreenCaptureAccess() else { try fail("PERMISSION_REQUIRED") }
        let available = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        guard let id = UInt32(bounds["windowId"] as! String), let captured = available.windows.first(where: { $0.windowID == id && $0.owningApplication?.processID == target.processIdentifier }) else { try fail("WINDOW_NOT_FOUND") }
        let configuration = SCStreamConfiguration()
        configuration.width = Int(bounds["width"] as! Double); configuration.height = Int(bounds["height"] as! Double)
        configuration.showsCursor = false
        let image = try await SCScreenshotManager.captureImage(contentFilter: SCContentFilter(desktopIndependentWindow: captured), configuration: configuration)
        guard let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) else { try fail("INTERNAL") }
        try guardSession()
        let (_, after) = try window(target, preferredWindowId: bounds["windowId"] as? String, allowBackground: allowBackground)
        guard NSDictionary(dictionary: bounds).isEqual(to: after) else { try fail("STALE_STATE") }
        return (image, png)
    }
    func patchRegion(x: Double, y: Double, bounds: [String: Any], image: CGImage) -> CGRect {
        let width = max(1.0, bounds["width"] as? Double ?? Double(image.width))
        let height = max(1.0, bounds["height"] as? Double ?? Double(image.height))
        let scaleX = Double(image.width) / width
        let scaleY = Double(image.height) / height
        let radiusX = 32.0 * scaleX
        let radiusY = 32.0 * scaleY
        return CGRect(x: x * scaleX - radiusX, y: y * scaleY - radiusY, width: radiusX * 2, height: radiusY * 2)
    }
    func verifyVisualStability(_ currentImage: CGImage, params: [String: Any], bounds: [String: Any]) -> Bool {
        guard let beforeGlobal = observedGlobalVisual,
              let beforeImage = observedScreenshot,
              let afterGlobal = grayscaleGridSignature(from: currentImage, gridSize: 16),
              visualSignaturesMatch(beforeGlobal, afterGlobal, maxMeanDiff: 8.0, maxChangedRatio: 0.15) else { return false }
        var points: [(Double, Double)] = []
        if let x = params["x"] as? Double, let y = params["y"] as? Double { points.append((x, y)) }
        if let fx = params["from_x"] as? Double, let fy = params["from_y"] as? Double { points.append((fx, fy)) }
        if let tx = params["to_x"] as? Double, let ty = params["to_y"] as? Double { points.append((tx, ty)) }
        for (px, py) in points {
            let beforeRect = patchRegion(x: px, y: py, bounds: bounds, image: beforeImage)
            let afterRect = patchRegion(x: px, y: py, bounds: bounds, image: currentImage)
            guard let beforePatch = grayscaleGridSignature(from: beforeImage, region: beforeRect, gridSize: 8),
                  let afterPatch = grayscaleGridSignature(from: currentImage, region: afterRect, gridSize: 8),
                  visualSignaturesMatch(beforePatch, afterPatch, maxMeanDiff: 12.0, maxChangedRatio: 0.20) else { return false }
        }
        return true
    }
    func verifyTargetStability(_ params: [String: Any], appRoot: AXUIElement, currentWindow: AXUIElement) -> Bool {
        if let index = params["element_index"] as? Int {
            guard let node = elements[index], let before = elementSnapshots[index],
                  let after = readElementSnapshot(node) else { return false }
            if after.subrole == kAXSecureTextFieldSubrole { return false }
            return elementSnapshotMatches(before, after)
        }
        if params["x"] != nil || params["from_x"] != nil {
            return true
        }
        // 焦点动作（type_text / paste / press_key）：校验焦点元素未漂移到别的类型或安全密码框。
        if let beforeFocus = focusedSnapshot {
            guard let raw = ax(appRoot, kAXFocusedUIElementAttribute), CFGetTypeID(raw) == AXUIElementGetTypeID(),
                  let afterFocus = readElementSnapshot(unsafeBitCast(raw, to: AXUIElement.self)) else { return false }
            if afterFocus.subrole == kAXSecureTextFieldSubrole { return false }
            return elementSnapshotMatches(beforeFocus, afterFocus)
        }
        return tree(currentWindow, captureElements: false) == observedText && currentFingerprint == observedFingerprint
    }
    func handle(_ method: String, _ params: [String: Any]) async throws -> Any {
        lastRequest = Date()
        if method == "health" { return ["protocolVersion": 1, "buildVersion": ProcessInfo.processInfo.environment["EVOWORK_CUA_BUILD_VERSION"] ?? "", "accessibility": AXIsProcessTrusted(), "screenRecording": CGPreflightScreenCaptureAccess()] as [String: Any] }
        guard trustedCaller() else { try fail("POLICY_DENIED") }
        if method == "request_permissions" {
            let permission = params["permission"] as? String ?? "accessibility"
            if permission == "screenRecording" {
                _ = CGRequestScreenCaptureAccess()
            } else {
                let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
                _ = AXIsProcessTrustedWithOptions(options)
            }
            return ["accessibility": AXIsProcessTrusted(), "screenRecording": CGPreflightScreenCaptureAccess()] as [String: Any]
        }
        try guardSession()
        if method == "list_apps" {
            return NSWorkspace.shared.runningApplications.compactMap { app -> [String: Any]? in
                guard app.activationPolicy == .regular, let id = app.bundleIdentifier, let verified = proof(app) else { return nil }
                return ["app": id, "name": app.localizedName ?? id, "identity": verified.identity, "kind": verified.kind]
            }
        }
        if method == "inspect_installed_app" {
            guard let id = params["app"] as? String else { try fail("POLICY_DENIED") }
            guard let installed = verifyInstalledBundle(id) else { try fail("APP_NOT_FOUND") }
            return ["app": id, "name": installed.name, "identity": installed.proof.identity, "kind": installed.proof.kind]
        }
        if method == "launch_app" {
            guard let id = params["app"] as? String else { try fail("POLICY_DENIED") }
            guard let installed = verifyInstalledBundle(id),
                  installed.proof.kind == "ordinary",
                  installed.proof.identity == params["identity"] as? String else { try fail("POLICY_DENIED") }
            let bg = params["background"] as? Bool == true
            if let existing = NSRunningApplication.runningApplications(withBundleIdentifier: id).first {
                guard let verified = proof(existing), verified.kind == "ordinary" else { try fail("POLICY_DENIED") }
                if !bg { existing.activate(options: []) }
                return ["app": id, "name": existing.localizedName ?? installed.name, "identity": verified.identity, "alreadyRunning": true]
            }
            let config = NSWorkspace.OpenConfiguration()
            config.activates = !bg
            _ = try await NSWorkspace.shared.openApplication(at: installed.url, configuration: config)
            for _ in 0..<25 {
                try await Task.sleep(nanoseconds: 200_000_000)
                try guardSession()
                if let running = NSRunningApplication.runningApplications(withBundleIdentifier: id).first,
                   let verified = proof(running), verified.kind == "ordinary" {
                    return ["app": id, "name": running.localizedName ?? installed.name, "identity": verified.identity, "alreadyRunning": false]
                }
            }
            try fail("TIMEOUT")
        }
        let target = try app(params)
        if method == "list_windows" {
            return try listAppWindows(target).map { $0.info }
        }
        if method == "get_app_state" {
            guard AXIsProcessTrusted() else { try fail("PERMISSION_REQUIRED") }
            let bg = params["background"] as? Bool == true
            let requestedWindowId = params["window_id"] as? String
            if !bg {
                target.activate(options: [])
                try await Task.sleep(nanoseconds: 150_000_000)
            }
            try guardSession()
            let (win, bounds) = try window(target, preferredWindowId: requestedWindowId, allowBackground: bg)
            let text = tree(win, captureElements: true)
            let appRoot = AXUIElementCreateApplication(target.processIdentifier)
            if let rawFocus = ax(appRoot, kAXFocusedUIElementAttribute), CFGetTypeID(rawFocus) == AXUIElementGetTypeID() {
                focusedSnapshot = readElementSnapshot(unsafeBitCast(rawFocus, to: AXUIElement.self))
            } else {
                focusedSnapshot = nil
            }
            backgroundMode = bg
            controlledWindowId = bounds["windowId"] as? String
            screenshotBound = false
            observedScreenshot = nil
            observedGlobalVisual = nil
            approvalPaused = false
            var result: [String: Any] = ["window": bounds, "text": text, "elements": Array(elements.keys), "coordinateFallback": false, "requiresScreenshot": elements.count <= 1, "background": bg]
            if params["include_screenshot"] as? Bool == true {
                let captured = try await capture(target, bounds, allowBackground: bg)
                guard let globalSig = grayscaleGridSignature(from: captured.image, gridSize: 16) else { try fail("INTERNAL") }
                observedScreenshot = captured.image
                observedGlobalVisual = globalSig
                result["screenshot"] = captured.png.base64EncodedString()
                screenshotBound = true
                result["coordinateFallback"] = true
            }
            snapshot = bounds
            controlledProcessID = target.processIdentifier
            controlledWindowRect = CGRect(x: bounds["x"] as! Double, y: bounds["y"] as! Double, width: bounds["width"] as! Double, height: bounds["height"] as! Double)
            observedText = text; observedFingerprint = currentFingerprint; observedAt = Date()
            try installInputMonitor()
            updateOverlays(appName: target.localizedName ?? target.bundleIdentifier ?? "", bounds: bounds, stepText: "已读取窗口状态 · 按 Esc 停止")
            return result
        }
        if method == "inspect_action", params["restore_focus"] as? Bool == true {
            guard approvalPaused else { try fail("POLICY_DENIED") }
            if !backgroundMode {
                target.activate(options: [])
                try await Task.sleep(nanoseconds: 150_000_000)
            }
            approvalPaused = false
            try guardSession()
        }
        let (currentWindow, bounds) = try window(target, preferredWindowId: controlledWindowId, allowBackground: backgroundMode)
        if method == "window_identity" { return bounds }
        guard let before = snapshot, NSDictionary(dictionary: before).isEqual(to: bounds), Date().timeIntervalSince(observedAt) < 30 else { try fail("STALE_STATE") }
        let appRoot = AXUIElementCreateApplication(target.processIdentifier)
        if let focus = ax(appRoot, kAXFocusedUIElementAttribute), CFGetTypeID(focus) == AXUIElementGetTypeID(),
           ax(unsafeBitCast(focus, to: AXUIElement.self), kAXSubroleAttribute) as? String == kAXSecureTextFieldSubrole { try fail("POLICY_DENIED") }
        guard verifyTargetStability(params, appRoot: appRoot, currentWindow: currentWindow) else { snapshot = nil; try fail("STALE_STATE") }
        if params["x"] != nil || params["from_x"] != nil {
            guard screenshotBound else { try fail("POLICY_DENIED") }
            let captured = try await capture(target, bounds, allowBackground: backgroundMode)
            guard verifyVisualStability(captured.image, params: params, bounds: bounds) else { snapshot = nil; try fail("STALE_STATE") }
        }
        if method == "pause_for_approval" {
            approvalPaused = true
            hideOverlays()
            return ["ok": true]
        }
        if method == "inspect_action" {
            let latestText = tree(currentWindow, captureElements: false)
            guard confirmationComplete else { try fail("POLICY_DENIED") }
            var focused: AXUIElement?
            if let value = ax(appRoot, kAXFocusedUIElementAttribute), CFGetTypeID(value) == AXUIElementGetTypeID() { focused = unsafeBitCast(value, to: AXUIElement.self) }
            let element = (params["element_index"] as? Int).flatMap { elements[$0] } ?? focused
            var editable = DarwinBoolean(false)
            if let element { AXUIElementIsAttributeSettable(element, kAXValueAttribute as CFString, &editable) }
            let role = element.flatMap { ax($0, kAXRoleAttribute) as? String } ?? "unknown"
            let label = element.map { node in
                [kAXTitleAttribute, kAXDescriptionAttribute, kAXHelpAttribute].compactMap { ax(node, $0) as? String }.filter { !$0.isEmpty }.joined(separator: " · ")
            } ?? "窗口坐标（用途未知）"
            return ["window": bounds, "text": latestText, "confirmationText": confirmationText, "targetUnchanged": true, "target": ["app": target.bundleIdentifier!, "role": role, "label": label, "editable": editable.boolValue]]
        }
        guard !approvalPaused else { try fail("POLICY_DENIED") }
        // 后台模式下若动作需要硬件事件注入（非纯 AX 动作）且目标不在前台，拒绝盲注，避免把键鼠打入其它应用。
        let countForCheck = params["click_count"] as? Int ?? 1
        let buttonForCheck = params["button"] as? String ?? "left"
        let hasElementIndex = params["element_index"] as? Int != nil
        if backgroundMode && !supportsBackgroundAction(method: method, hasElementIndex: hasElementIndex, clickCount: countForCheck, button: buttonForCheck) {
            guard NSWorkspace.shared.frontmostApplication?.processIdentifier == target.processIdentifier else {
                snapshot = nil
                try fail("STALE_STATE")
            }
        }
        updateOverlays(appName: target.localizedName ?? target.bundleIdentifier ?? "", bounds: bounds, stepText: "正在执行：\(method)")
        snapshot = nil // 失败也不能重用这批元素。
        defer { elements.removeAll(); elementSnapshots.removeAll() }
        var selected: AXUIElement?
        if let index = params["element_index"] as? Int {
            guard let element = elements[index], ax(element, kAXRoleAttribute) != nil else { try fail("ELEMENT_NOT_FOUND") }
            if ax(element, kAXSubroleAttribute) as? String == kAXSecureTextFieldSubrole { try fail("POLICY_DENIED") }
            selected = element
        }
        switch method {
        case "click":
            let count = params["click_count"] as? Int ?? 1
            let buttonName = params["button"] as? String ?? "left"
            guard (1...3).contains(count), ["left", "right", "middle"].contains(buttonName) else { try fail("POLICY_DENIED") }
            if let selected, count == 1, buttonName == "left" {
                guard AXUIElementPerformAction(selected, kAXPressAction as CFString) == .success else { try fail("ELEMENT_NOT_FOUND") }
            } else {
                let location = try actionPoint(params, selected, bounds)
                let button: CGMouseButton = buttonName == "right" ? .right : buttonName == "middle" ? .center : .left
                let down: CGEventType = button == .right ? .rightMouseDown : button == .center ? .otherMouseDown : .leftMouseDown
                let up: CGEventType = button == .right ? .rightMouseUp : button == .center ? .otherMouseUp : .leftMouseUp
                performingPointerAction = true
                pointerAnchor = location
                defer {
                    performingPointerAction = false
                    pointerAnchor = nil
                    releaseMouse(up, location, button)
                }
                for index in 1...count {
                    try mouse(down, location, button, index)
                    try mouse(up, location, button, index)
                    try await Task.sleep(nanoseconds: 60_000_000)
                    try guardSession()
                    _ = try window(target, preferredWindowId: controlledWindowId, allowBackground: backgroundMode)
                }
            }
        case "set_value":
            guard let selected, let value = params["value"] as? String else { try fail("POLICY_DENIED") }
            guard AXUIElementSetAttributeValue(selected, kAXValueAttribute as CFString, value as CFString) == .success else { try fail("ELEMENT_NOT_FOUND") }
        case "perform_secondary_action":
            guard let selected, let action = params["action"] as? String else { try fail("POLICY_DENIED") }
            let allowed = ["ShowMenu": kAXShowMenuAction, "Confirm": kAXConfirmAction, "Cancel": kAXCancelAction, "Increment": kAXIncrementAction, "Decrement": kAXDecrementAction]
            guard let name = allowed[action], AXUIElementPerformAction(selected, name as CFString) == .success else { try fail("ELEMENT_NOT_FOUND") }
        case "press_key":
            let keys: [String: (CGKeyCode, CGEventFlags)] = ["Enter": (36, []), "Tab": (48, []), "Shift+Tab": (48, .maskShift), "Escape": (53, []), "Backspace": (51, []), "Delete": (117, []), "ArrowUp": (126, []), "ArrowDown": (125, []), "ArrowLeft": (123, []), "ArrowRight": (124, []), "Home": (115, []), "End": (119, []), "PageUp": (116, []), "PageDown": (121, []), "Meta+A": (0, .maskCommand), "Meta+C": (8, .maskCommand), "Meta+V": (9, .maskCommand), "Meta+X": (7, .maskCommand), "Meta+Z": (6, .maskCommand), "Meta+Shift+Z": (6, [.maskCommand, .maskShift]), "Meta+S": (1, .maskCommand)]
            guard let key = params["key"] as? String, let value = keys[key] else { try fail("POLICY_DENIED") }
            try postKey(value.0, flags: value.1)
        case "paste":
            guard let text = params["text"] as? String, params["format"] as? String == "plain" else { try fail("POLICY_DENIED") }
            let pasteboard = NSPasteboard.general
            let saved: [[NSPasteboard.PasteboardType: Data]] = (pasteboard.pasteboardItems ?? []).map { item in Dictionary(uniqueKeysWithValues: item.types.compactMap { type in item.data(forType: type).map { (type, $0) } }) }
            pasteboard.clearContents(); pasteboard.setString(text, forType: .string)
            let change = pasteboard.changeCount
            defer {
                // 用户在此期间复制了内容时不覆盖用户的新剪贴板。
                if pasteboard.changeCount == change {
                    pasteboard.clearContents()
                    pasteboard.writeObjects(saved.map { data in let item = NSPasteboardItem(); for (type, value) in data { item.setData(value, forType: type) }; return item })
                }
            }
            try postKey(9, flags: .maskCommand)
            try await Task.sleep(nanoseconds: 150_000_000)
            try guardSession()
        case "type_text":
            guard let text = params["text"] as? String else { try fail("POLICY_DENIED") }
            // 整段 Unicode 一个事件；不把换行偷偷转换成按键序列。
            let units = Array(text.utf16)
            guard units.count <= 4096 else { try fail("POLICY_DENIED") }
            for down in [true, false] {
                guard let event = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: down) else { try fail("INTERNAL") }
                event.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
                event.setIntegerValueField(.eventSourceUserData, value: syntheticMarker); event.post(tap: .cghidEventTap)
            }
        case "select_text":
            guard let selected, let value = ax(selected, kAXValueAttribute) as? String,
                  let text = params["text"] as? String, !text.isEmpty,
                  let mode = params["mode"] as? String, mode == "replace" || mode == "extend" else { try fail("POLICY_DENIED") }
            var previous: CFRange?
            if mode == "extend" {
                guard let current = ax(selected, kAXSelectedTextRangeAttribute), CFGetTypeID(current) == AXValueGetTypeID() else { try fail("ELEMENT_NOT_FOUND") }
                var range = CFRange()
                guard AXValueGetValue(unsafeBitCast(current, to: AXValue.self), .cfRange, &range) else { try fail("ELEMENT_NOT_FOUND") }
                previous = range
            }
            guard var range = selectedTextRange(value: value, text: text, prefix: params["prefix"] as? String ?? "", suffix: params["suffix"] as? String ?? "", mode: mode, existing: previous) else { try fail("ELEMENT_NOT_FOUND") }
            guard let axRange = AXValueCreate(.cfRange, &range), AXUIElementSetAttributeValue(selected, kAXSelectedTextRangeAttribute as CFString, axRange) == .success else { try fail("ELEMENT_NOT_FOUND") }
        case "scroll":
            let location = try actionPoint(params, selected, bounds)
            guard let pages = params["pages"] as? Int, (1...5).contains(pages), let direction = params["direction"] as? String, ["up", "down", "left", "right"].contains(direction) else { try fail("POLICY_DENIED") }
            let vertical = direction == "up" || direction == "down"
            let distance = min(32768, Int((bounds[vertical ? "height" : "width"] as! Double) * 0.8) * pages)
            let amount = Int32((direction == "down" || direction == "right") ? -distance : distance)
            guard let event = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: vertical ? amount : 0, wheel2: vertical ? 0 : amount, wheel3: 0) else { try fail("INTERNAL") }
            event.location = location
            event.setIntegerValueField(.eventSourceUserData, value: syntheticMarker)
            try guardSession(); event.post(tap: .cghidEventTap)
        case "drag":
            guard screenshotBound else { try fail("POLICY_DENIED") }
            let from = try point(params, "from_x", "from_y", bounds)
            let to = try point(params, "to_x", "to_y", bounds)
            let duration = params["duration_ms"] as? Int ?? 500
            let rectangle = CGRect(x: bounds["x"] as! Double, y: bounds["y"] as! Double, width: bounds["width"] as! Double, height: bounds["height"] as! Double)
            guard let path = validatedDragPath(from: from, to: to, window: rectangle, duration: duration) else { try fail("POLICY_DENIED") }
            var location = from
            performingPointerAction = true
            pointerAnchor = from
            defer {
                performingPointerAction = false
                pointerAnchor = nil
                releaseMouse(.leftMouseUp, location, .left)
            }
            try mouse(.leftMouseDown, from)
            for point in path {
                try await Task.sleep(nanoseconds: UInt64(duration / path.count) * 1_000_000)
                try guardSession()
                let (_, moved) = try window(target, preferredWindowId: controlledWindowId, allowBackground: backgroundMode)
                guard NSDictionary(dictionary: bounds).isEqual(to: moved) else { try fail("STALE_STATE") }
                location = point
                pointerAnchor = location
                try mouse(.leftMouseDragged, location)
            }
        default: try fail("POLICY_DENIED")
        }
        try guardSession()
        return ["ok": true]
    }
}

func exactRead(_ count: Int) -> Data? {
    var output = Data()
    while output.count < count {
        guard let chunk = try? FileHandle.standardInput.read(upToCount: count - output.count), !chunk.isEmpty else { return nil }
        output.append(chunk)
    }
    return output
}
func writeResponse(_ response: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: response), data.count <= frameLimit else { exit(1) }
    var size = UInt32(data.count).bigEndian
    FileHandle.standardOutput.write(Data(bytes: &size, count: 4)); FileHandle.standardOutput.write(data)
}
@main struct HelperMain {
@MainActor static func main() {
let controller = Controller()
controller.start()
DispatchQueue.global().async {
    while let header = exactRead(4) {
        let size = header.reduce(0) { ($0 << 8) | Int($1) }
        guard size > 0, size <= frameLimit, let data = exactRead(size),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let method = object["method"] as? String else { exit(1) }
        let semaphore = DispatchSemaphore(value: 0)
        Task { @MainActor in
            defer { semaphore.signal() }
            do { writeResponse(["ok": true, "value": try await controller.handle(method, object["params"] as? [String: Any] ?? [:])]) }
            catch let failure as Failure { writeResponse(["ok": false, "code": failure.code]) }
            catch { writeResponse(["ok": false, "code": "INTERNAL"]) }
        }
        semaphore.wait()
    }
    exit(0)
}
NSApplication.shared.run()

}
}
