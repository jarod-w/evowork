// 已验证的签名标识和发布者决定类别；显示名、工具参数、可编辑 plist 不参与准入。
// 策略：硬禁止与受限类别优先隔离，知名应用防冒充校验后，其余具备有效受信签名的常规应用归入 ordinary，
// 再由宿主层的企业策略与用户逐应用准入（默认 deny）把关。
private func isValidTeamID(_ teamID: String?) -> Bool {
    guard let teamID, teamID.count == 10 else { return false }
    return teamID.allSatisfy { ($0 >= "A" && $0 <= "Z") || ($0 >= "0" && $0 <= "9") }
}

public func applicationKind(bundleID: String, signingID: String, teamID: String?, appleSigned: Bool) -> String {
    guard !bundleID.isEmpty, bundleID == signingID else { return "unknown" }
    let id = bundleID.lowercased()
    if id == "com.evowork.desktop" || id == "com.evowork.desktop.computer-use" { return "self" }
    let terminals: Set<String> = [
        "com.apple.terminal",
        "com.googlecode.iterm2",
        "dev.warp.warp-stable",
        "dev.warp.warp",
        "com.mitchellh.ghostty",
        "net.kovidgoyal.kitty",
        "org.alacritty",
        "co.zeit.hyper",
        "org.tabby",
        "com.github.wez.wezterm",
        "com.raphaelamorim.rio"
    ]
    if terminals.contains(id) { return "terminal" }
    let credentialApps: Set<String> = [
        "com.apple.passwords",
        "com.apple.keychainaccess",
        "com.agilebits.onepassword7",
        "com.1password.1password",
        "com.bitwarden.desktop",
        "org.keepassxc.keepassxc",
        "com.dashlane.dashlanephonefinal",
        "com.lastpass.lastpass",
        "in.sinew.enpass-desktop",
        "com.authy.authy-mac"
    ]
    if credentialApps.contains(id) { return "credentials" }
    let systemApps: Set<String> = [
        "com.apple.systempreferences",
        "com.apple.loginwindow",
        "com.apple.securityagent",
        "com.apple.installer",
        "com.apple.coreautha"
    ]
    if systemApps.contains(id) { return "system" }
    let remoteDesktopApps: Set<String> = [
        "com.apple.screensharing",
        "com.microsoft.rdc.macos",
        "com.microsoft.rdc.osx",
        "com.teamviewer.teamviewer",
        "com.anydesk.anydesk",
        "com.youqu.todesk.mac",
        "com.oray.sunlogin.macclient",
        "com.carriez.rustdesk",
        "com.realvnc.vncviewer"
    ]
    if remoteDesktopApps.contains(id) { return "remote-desktop" }
    let browsers: Set<String> = [
        "com.apple.safari",
        "com.google.chrome",
        "com.microsoft.edgemac",
        "org.mozilla.firefox",
        "com.brave.browser",
        "company.thebrowser.browser",
        "com.operasoftware.opera",
        "com.vivaldi.vivaldi",
        "com.kagi.kagimacos",
        "org.chromium.chromium"
    ]
    if browsers.contains(id) { return "browser" }

    // 防止第三方程序冒充 Apple 系统 bundle id。
    if id.hasPrefix("com.apple.") {
        return appleSigned ? "ordinary" : "unknown"
    }

    // 已知高频办公/通讯应用的固定发行商防冒充校验。
    let pinnedPublishers: [String: String] = [
        "com.microsoft.word": "UBF8T346G9",
        "com.microsoft.excel": "UBF8T346G9",
        "com.microsoft.powerpoint": "UBF8T346G9",
        "com.microsoft.onenote.mac": "UBF8T346G9",
        "com.microsoft.outlook": "UBF8T346G9",
        "com.tencent.xinwechat": "5A4RE8SF68",
        "com.tencent.weworkmac": "88L2Q4487U",
        "com.yinxiang.mac": "7D498F54KM",
        "com.kingsoft.wpsoffice.mac": "YK4WKE5WAM",
        "org.mozilla.thunderbird": "43AQ936H96"
    ]
    if let expectedPublisher = pinnedPublishers[id] {
        return teamID == expectedPublisher ? "ordinary" : "unknown"
    }

    // 其它通过受信签名链验签、具备有效 Team ID（或 Apple 签名）的常规桌面应用统一进入用户/企业准入。
    if appleSigned || isValidTeamID(teamID) {
        return "ordinary"
    }
    return "unknown"
}
