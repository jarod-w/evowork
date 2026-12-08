import CoreFoundation
import CoreGraphics
import Foundation

public func validatedWindowPoint(x: Double, y: Double, width: Double, height: Double) -> CGPoint? {
    guard x.isFinite, y.isFinite, width.isFinite, height.isFinite, width > 0, height > 0, x >= 0, y >= 0, x < width, y < height else { return nil }
    return CGPoint(x: x, y: y)
}
public func validatedDragPath(from: CGPoint, to: CGPoint, window: CGRect, duration: Int) -> [CGPoint]? {
    guard window.origin.x.isFinite, window.origin.y.isFinite, (100...2000).contains(duration),
          validatedWindowPoint(x: from.x - window.minX, y: from.y - window.minY, width: window.width, height: window.height) != nil,
          validatedWindowPoint(x: to.x - window.minX, y: to.y - window.minY, width: window.width, height: window.height) != nil,
          hypot(to.x - from.x, to.y - from.y) <= 2000 else { return nil }
    let steps = max(2, duration / 20)
    return (1...steps).map { step in
        let progress = Double(step) / Double(steps)
        return CGPoint(x: from.x + (to.x - from.x) * progress, y: from.y + (to.y - from.y) * progress)
    }
}

// AX bounds 必须唯一对应目标进程的前台普通窗口，不能按数组顺序猜测。
public func matchingWindowNumbers(_ entries: [[String: Any]], processID: Int32, origin: CGPoint, size: CGSize) -> [Int] {
    entries.compactMap { entry in
        guard entry[kCGWindowOwnerPID as String] as? Int32 == processID,
              entry[kCGWindowLayer as String] as? Int == 0,
              let number = entry[kCGWindowNumber as String] as? Int,
              let bounds = entry[kCGWindowBounds as String] as? [String: Any],
              let x = bounds["X"] as? NSNumber,
              let y = bounds["Y"] as? NSNumber,
              let width = bounds["Width"] as? NSNumber,
              let height = bounds["Height"] as? NSNumber else { return nil }
        let rect = CGRect(x: x.doubleValue, y: y.doubleValue, width: width.doubleValue, height: height.doubleValue)
        guard rect.origin.x.isFinite, rect.origin.y.isFinite, rect.width.isFinite, rect.height.isFinite,
              abs(rect.origin.x - origin.x) < 1, abs(rect.origin.y - origin.y) < 1,
              abs(rect.width - size.width) < 1, abs(rect.height - size.height) < 1 else { return nil }
        return number
    }
}

// NSString/AX 的范围均以 UTF-16 代码单元计；重复命中或无效原选区一律拒绝。
public func selectedTextRange(value: String, text: String, prefix: String, suffix: String, mode: String, existing: CFRange?) -> CFRange? {
    guard !text.isEmpty, mode == "replace" || mode == "extend" else { return nil }
    let source = value as NSString
    let needle = prefix + text + suffix
    let match = source.range(of: needle)
    guard match.location != NSNotFound else { return nil }
    // NSString 搜索可能把规范等价但 UTF-16 长度不同的文本视作命中；AX 选区不能沿用查询串的偏移。
    guard Array(source.substring(with: match).utf16) == Array(needle.utf16) else { return nil }
    guard source.range(of: needle, options: .backwards).location == match.location else { return nil }
    let start = match.location + (prefix as NSString).length
    let end = start + (text as NSString).length
    if mode == "replace" { return CFRange(location: start, length: end - start) }
    guard let existing, existing.location >= 0, existing.length >= 0,
          existing.location <= source.length, existing.length <= source.length - existing.location else { return nil }
    let unionStart = min(start, existing.location)
    return CFRange(location: unionStart, length: max(end, existing.location + existing.length) - unionStart)
}

public struct ElementSnapshot: Equatable {
    public let role: String
    public let subrole: String
    public let title: String
    public let description: String
    public let enabled: Bool
    public let x: Double
    public let y: Double
    public let width: Double
    public let height: Double

    public init(role: String, subrole: String, title: String, description: String, enabled: Bool, x: Double, y: Double, width: Double, height: Double) {
        self.role = role
        self.subrole = subrole
        self.title = title
        self.description = description
        self.enabled = enabled
        self.x = x
        self.y = y
        self.width = width
        self.height = height
    }
}

// 目标元素重验：校验角色、语义标签、可用状态及几何位置（容许 <= 2pt 渲染抖动），
// 避免窗口无关角落的计时器/未读数跳动导致高频 STALE_STATE。
public func elementSnapshotMatches(_ before: ElementSnapshot, _ after: ElementSnapshot, tolerance: Double = 2.0) -> Bool {
    guard before.role == after.role,
          before.subrole == after.subrole,
          before.title == after.title,
          before.description == after.description,
          before.enabled == after.enabled,
          before.x.isFinite, before.y.isFinite, before.width.isFinite, before.height.isFinite,
          after.x.isFinite, after.y.isFinite, after.width.isFinite, after.height.isFinite else { return false }
    return abs(before.x - after.x) <= tolerance &&
           abs(before.y - after.y) <= tolerance &&
           abs(before.width - after.width) <= tolerance &&
           abs(before.height - after.height) <= tolerance
}

// 视觉容错签名比对：取代 PNG 逐字节 SHA-256 全等校验。
// 容许光标闪烁、时钟跳秒等极局部像素抖动，但页面跳转、弹窗遮挡或目标区域变动必判失效。
public func visualSignaturesMatch(_ before: [UInt8], _ after: [UInt8], maxMeanDiff: Double = 8.0, maxChangedRatio: Double = 0.15, cellDiffThreshold: Int = 25) -> Bool {
    guard !before.isEmpty, before.count == after.count else { return false }
    var totalDiff = 0
    var changedCells = 0
    for index in 0..<before.count {
        let diff = abs(Int(before[index]) - Int(after[index]))
        totalDiff += diff
        if diff > cellDiffThreshold { changedCells += 1 }
    }
    let meanDiff = Double(totalDiff) / Double(before.count)
    let changedRatio = Double(changedCells) / Double(before.count)
    return meanDiff <= maxMeanDiff && changedRatio <= maxChangedRatio
}

// 从 CGImage 提取低分辨率灰度网格签名（整窗或局部 patch），用于坐标操作前的视觉稳定性重验。
public func grayscaleGridSignature(from image: CGImage, region: CGRect? = nil, gridSize: Int = 16) -> [UInt8]? {
    guard gridSize > 0 else { return nil }
    let targetImage: CGImage
    if let region {
        let fullBounds = CGRect(x: 0, y: 0, width: image.width, height: image.height)
        let clipped = region.integral.intersection(fullBounds)
        guard !clipped.isNull, clipped.width >= 1, clipped.height >= 1,
              let cropped = image.cropping(to: clipped) else { return nil }
        targetImage = cropped
    } else {
        targetImage = image
    }
    var pixels = [UInt8](repeating: 0, count: gridSize * gridSize)
    guard let context = CGContext(
        data: &pixels,
        width: gridSize,
        height: gridSize,
        bitsPerComponent: 8,
        bytesPerRow: gridSize,
        space: CGColorSpaceCreateDeviceGray(),
        bitmapInfo: CGImageAlphaInfo.none.rawValue
    ) else { return nil }
    context.interpolationQuality = .low
    context.draw(targetImage, in: CGRect(x: 0, y: 0, width: gridSize, height: gridSize))
    return pixels
}

public enum UserInputKind: String {
    case tapDisabled
    case keyDown
    case mouseButton
    case mouseDrag
    case scroll
    case mouseMove
    case flagsChanged
}

// 精准物理中断判定（12 §6.3）：
// - Esc 键在非审批态下全局急停；
// - 真实点击/拖拽/滚轮仅在命中被控窗口（或正在执行指针动作）时中断；
// - 键盘输入仅在被控应用处于前台时中断；
// - 普通 mouseMoved 与单按修饰键不再无条件误杀，仅在指针动作期间大幅抢夺鼠标（> 24pt）时中断。
public func shouldInterruptForUserInput(
    kind: UserInputKind,
    isSynthetic: Bool,
    keyCode: Int64?,
    location: CGPoint?,
    controlledWindow: CGRect?,
    targetIsFrontmost: Bool,
    performingPointerAction: Bool,
    pointerAnchor: CGPoint?,
    approvalPaused: Bool
) -> Bool {
    if kind == .tapDisabled { return true }
    if isSynthetic { return false }
    if approvalPaused { return false }
    switch kind {
    case .tapDisabled:
        return true
    case .keyDown:
        if keyCode == 53 { return true } // Escape 始终急停
        return targetIsFrontmost
    case .mouseButton, .mouseDrag, .scroll:
        if performingPointerAction { return true }
        guard let controlledWindow, let location else { return true }
        return controlledWindow.insetBy(dx: -4, dy: -4).contains(location)
    case .mouseMove:
        guard performingPointerAction, let location, let pointerAnchor else { return false }
        return hypot(location.x - pointerAnchor.x, location.y - pointerAnchor.y) > 24.0
    case .flagsChanged:
        return false
    }
}

// 后台无干扰模式（background=true）仅允许纯 AX 语义动作直接执行，避免把硬件键鼠事件打进用户正在使用的其它应用。
public func supportsBackgroundAction(method: String, hasElementIndex: Bool, clickCount: Int = 1, button: String = "left") -> Bool {
    guard hasElementIndex else { return false }
    switch method {
    case "click":
        return clickCount == 1 && button == "left"
    case "set_value", "perform_secondary_action", "select_text":
        return true
    default:
        return false
    }
}

// 多窗口支持：若显式指定 preferredWindowId，则在同进程同 bounds 候选中精确匹配该窗口 ID；
// 未指定时要求唯一命中，避免重叠窗口误操作。
public func resolveWindowNumber(
    _ entries: [[String: Any]],
    processID: Int32,
    origin: CGPoint,
    size: CGSize,
    preferredWindowId: String? = nil
) -> Int? {
    let matches = matchingWindowNumbers(entries, processID: processID, origin: origin, size: size)
    if let preferredWindowId, let wanted = Int(preferredWindowId) {
        return matches.contains(wanted) ? wanted : nil
    }
    return matches.count == 1 ? matches.first : nil
}
