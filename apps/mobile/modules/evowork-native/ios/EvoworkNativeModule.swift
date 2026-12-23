import AVFoundation
import CryptoKit
import ExpoModulesCore
import ImageIO
import Speech
import UIKit
import UniformTypeIdentifiers
import VisionKit

/**
 * EvoWork iOS 原生桥接模块（28 篇 §3.2 / M-Q2 / M-Q6）：
 *   1. `scanDocument`：使用 Apple 原生 `VisionKit` (`VNDocumentCameraViewController`) 扫描单据，
 *      仅写入 `NSTemporaryDirectory()/evowork-scans/` 并设 `isExcludedFromBackup = true`，
 *      剥离 GPS EXIF，绝不写入系统相册；
 *   2. `startDictation` / `stopDictation`：使用 `SFSpeechRecognizer` + `AVAudioEngine` 系统听写；
 *   3. `purgeTempFiles` / `ensureTempIsolation`：零文件留存清理。
 */
public final class EvoworkNativeModule: Module {
  private var activeScanDelegate: DocumentScanCoordinator?
  private var speechRecognizer: SFSpeechRecognizer?
  private var recognitionRequest: SFSpeechAudioBufferRecognitionRequest?
  private var recognitionTask: SFSpeechRecognitionTask?
  private let audioEngine = AVAudioEngine()
  private var latestTranscript: String = ""

  public func definition() -> ModuleDefinition {
    Name("EvoworkNative")

    Events("onDictationPartial", "onDictationFinal", "onDictationError")

    Function("getScannerBackend") {
      return "ios_visionkit"
    }

    AsyncFunction("ensureTempIsolation") { () -> String in
      let dir = try self.ensurePrivateScanDirectory()
      return dir.absoluteString
    }

    AsyncFunction("scanDocument") { (mode: String, maxPages: Int, promise: Promise) in
      DispatchQueue.main.async {
        guard VNDocumentCameraViewController.isSupported else {
          promise.reject("ERR_VISIONKIT_UNSUPPORTED", "当前设备不支持 VisionKit 扫单。")
          return
        }
        guard let presenter = self.topViewController() else {
          promise.reject("ERR_NO_VIEW_CONTROLLER", "无法找到当前前台界面以拉起相机。")
          return
        }

        let coordinator = DocumentScanCoordinator(
          mode: mode,
          maxPages: max(1, min(maxPages, 9)),
          dirProvider: { try self.ensurePrivateScanDirectory() },
          onComplete: { [weak self] result in
            self?.activeScanDelegate = nil
            promise.resolve(result)
          },
          onError: { [weak self] code, message in
            self?.activeScanDelegate = nil
            promise.reject(code, message)
          }
        )
        self.activeScanDelegate = coordinator
        let scanner = VNDocumentCameraViewController()
        scanner.delegate = coordinator
        presenter.present(scanner, animated: true)
      }
    }

    AsyncFunction("startDictation") { (localeId: String?, promise: Promise) in
      SFSpeechRecognizer.requestAuthorization { authStatus in
        guard authStatus == .authorized else {
          promise.reject("ERR_SPEECH_PERMISSION", "未获得系统语音听写权限。")
          return
        }
        AVAudioSession.sharedInstance().requestRecordPermission { micGranted in
          guard micGranted else {
            promise.reject("ERR_MIC_PERMISSION", "未获得麦克风录音权限。")
            return
          }
          DispatchQueue.main.async {
            do {
              try self.beginSpeechSession(localeId: localeId ?? "zh-CN")
              promise.resolve(["started": true])
            } catch {
              promise.reject("ERR_DICTATION_START", error.localizedDescription)
            }
          }
        }
      }
    }

    AsyncFunction("stopDictation") { () -> String in
      return DispatchQueue.main.sync {
        self.teardownSpeechSession()
        return self.latestTranscript
      }
    }

    AsyncFunction("purgeTempFiles") { (uris: [String]?) -> Int in
      let fm = FileManager.default
      var removed = 0
      if let uris, !uris.isEmpty {
        for raw in uris {
          if let url = URL(string: raw), fm.fileExists(atPath: url.path) {
            try? fm.removeItem(at: url)
            removed += 1
          }
        }
        return removed
      }
      if let dir = try? self.ensurePrivateScanDirectory(),
         let items = try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil) {
        for item in items {
          try? fm.removeItem(at: item)
          removed += 1
        }
      }
      return removed
    }
  }

  private func ensurePrivateScanDirectory() throws -> URL {
    let fm = FileManager.default
    var dir = fm.temporaryDirectory.appendingPathComponent("evowork-scans", isDirectory: true)
    if !fm.fileExists(atPath: dir.path) {
      try fm.createDirectory(at: dir, withIntermediateDirectories: true)
    }
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try dir.setResourceValues(values)
    return dir
  }

  private func topViewController() -> UIViewController? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let root = scenes.first(where: { $0.activationState == .foregroundActive })?
      .windows.first(where: { $0.isKeyWindow })?.rootViewController
      ?? scenes.first?.windows.first?.rootViewController
    var current = root
    while let presented = current?.presentedViewController {
      current = presented
    }
    return current
  }

  private func beginSpeechSession(localeId: String) throws {
    teardownSpeechSession()
    latestTranscript = ""

    let audioSession = AVAudioSession.sharedInstance()
    try audioSession.setCategory(.record, mode: .measurement, options: .duckOthers)
    try audioSession.setActive(true, options: .notifyOthersOnDeactivation)

    let recognizer = SFSpeechRecognizer(locale: Locale(identifier: localeId)) ?? SFSpeechRecognizer()
    guard let recognizer, recognizer.isAvailable else {
      throw NSError(domain: "EvoworkNative", code: 1, userInfo: [NSLocalizedDescriptionKey: "系统语音听写服务暂不可用。"])
    }
    speechRecognizer = recognizer

    let request = SFSpeechAudioBufferRecognitionRequest()
    request.shouldReportPartialResults = true
    recognitionRequest = request

    let inputNode = audioEngine.inputNode
    let format = inputNode.outputFormat(forBus: 0)
    inputNode.removeTap(onBus: 0)
    inputNode.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in
      self?.recognitionRequest?.append(buffer)
    }

    audioEngine.prepare()
    try audioEngine.start()

    recognitionTask = recognizer.recognitionTask(with: request) { [weak self] result, error in
      guard let self else { return }
      if let result {
        let text = result.bestTranscription.formattedString
        self.latestTranscript = text
        if result.isFinal {
          self.sendEvent("onDictationFinal", ["text": text])
        } else {
          self.sendEvent("onDictationPartial", ["text": text])
        }
      }
      if let error {
        self.sendEvent("onDictationError", ["message": error.localizedDescription])
      }
    }
  }

  private func teardownSpeechSession() {
    if audioEngine.isRunning {
      audioEngine.stop()
      audioEngine.inputNode.removeTap(onBus: 0)
    }
    recognitionRequest?.endAudio()
    recognitionRequest = nil
    recognitionTask?.cancel()
    recognitionTask = nil
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }
}

private final class DocumentScanCoordinator: NSObject, VNDocumentCameraViewControllerDelegate {
  private let mode: String
  private let maxPages: Int
  private let dirProvider: () throws -> URL
  private let onComplete: ([String: Any]) -> Void
  private let onError: (String, String) -> Void

  init(
    mode: String,
    maxPages: Int,
    dirProvider: @escaping () throws -> URL,
    onComplete: @escaping ([String: Any]) -> Void,
    onError: @escaping (String, String) -> Void
  ) {
    self.mode = mode
    self.maxPages = maxPages
    self.dirProvider = dirProvider
    self.onComplete = onComplete
    self.onError = onError
  }

  func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) {
    controller.dismiss(animated: true) {
      self.onComplete(["cancelled": true, "pages": []])
    }
  }

  func documentCameraViewController(
    _ controller: VNDocumentCameraViewController,
    didFailWithError error: Error
  ) {
    controller.dismiss(animated: true) {
      self.onError("ERR_VISIONKIT_FAILED", error.localizedDescription)
    }
  }

  func documentCameraViewController(
    _ controller: VNDocumentCameraViewController,
    didFinishWith scan: VNDocumentCameraScan
  ) {
    controller.dismiss(animated: true) {
      do {
        let dir = try self.dirProvider()
        let count = min(scan.pageCount, self.maxPages)
        let isoNow = ISO8601DateFormatter().string(from: Date())
        var pages: [[String: Any]] = []

        for idx in 0..<count {
          let image = scan.imageOfPage(at: idx)
          guard let cgImage = image.cgImage else { continue }

          // 重新编码 JPEG 且不写入任何 GPS EXIF 字典，彻底消除定位信息泄露
          let data = NSMutableData()
          guard let dest = CGImageDestinationCreateWithData(
            data as CFMutableData,
            UTType.jpeg.identifier as CFString,
            1,
            nil
          ) else { continue }
          let props: [CFString: Any] = [
            kCGImageDestinationLossyCompressionQuality: 0.86
          ]
          CGImageDestinationAddImage(dest, cgImage, props as CFDictionary)
          guard CGImageDestinationFinalize(dest) else { continue }

          let jpegBytes = data as Data
          let sha = SHA256.hash(data: jpegBytes).map { String(format: "%02x", $0) }.joined()
          let fileUrl = dir.appendingPathComponent("scan-\(UUID().uuidString).jpg")
          try jpegBytes.write(to: fileUrl, options: [.atomic])
          var rv = URLResourceValues()
          rv.isExcludedFromBackup = true
          var mutableUrl = fileUrl
          try? mutableUrl.setResourceValues(rv)

          pages.append([
            "tempUri": fileUrl.absoluteString,
            "mimeType": "image/jpeg",
            "width": cgImage.width,
            "height": cgImage.height,
            "byteSize": jpegBytes.count,
            "sha256Hex": sha,
            "mode": self.mode,
            "capturedAt": isoNow,
            "savedToSystemGallery": false,
            "gpsExifStripped": true
          ])
        }

        self.onComplete(["cancelled": false, "pages": pages])
      } catch {
        self.onError("ERR_VISIONKIT_WRITE", error.localizedDescription)
      }
    }
  }
}
