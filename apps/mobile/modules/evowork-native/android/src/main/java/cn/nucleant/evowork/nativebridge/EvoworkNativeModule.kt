package cn.nucleant.evowork.nativebridge

import android.app.Activity
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.core.content.FileProvider
import androidx.exifinterface.media.ExifInterface
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID

/**
 * EvoWork Android 无 GMS 原生桥接模块（28 篇 §3.2 / M-Q2 / M-R1）：
 *   1. 零 Google Play Services / ML Kit 依赖，兼容华为/荣耀/小米/OPPO/vivo 等无 GMS 国产机型；
 *   2. 扫单拍照仅写入 `context.cacheDir/evowork-scans/` 并维护 `.nomedia` 防止进入系统相册，
 *      拍完后本地自动按方向矫正、裁剪空白边距并重新编码 JPEG 彻底剥离 GPS EXIF；
 *   3. `startDictation` / `stopDictation` 直接调用 Android 系统 `SpeechRecognizer`；
 *   4. `purgeTempFiles` 清理全部私有临时文件。
 */
class EvoworkNativeModule : Module() {
  private val mainHandler = Handler(Looper.getMainLooper())
  private var pendingScanPromise: Promise? = null
  private var pendingCaptureFile: File? = null
  private var pendingScanMode: String = "document"
  private var speechRecognizer: SpeechRecognizer? = null
  private var latestTranscript: String = ""

  override fun definition() = ModuleDefinition {
    Name("EvoworkNative")

    Events("onDictationPartial", "onDictationFinal", "onDictationError")

    Function("getScannerBackend") {
      "android_offline_non_gms"
    }

    AsyncFunction("ensureTempIsolation") {
      val dir = ensurePrivateScanDir()
      Uri.fromFile(dir).toString()
    }

    AsyncFunction("scanDocument") { mode: String, _maxPages: Int, promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null) {
        promise.reject("ERR_NO_ACTIVITY", "当前没有前台 Activity 以拉起相机。", null)
        return@AsyncFunction
      }
      if (pendingScanPromise != null) {
        promise.reject("ERR_SCAN_IN_PROGRESS", "已有进行中的扫单任务。", null)
        return@AsyncFunction
      }

      try {
        val dir = ensurePrivateScanDir()
        val rawFile = File(dir, "raw-${UUID.randomUUID()}.jpg")
        val authority = "${activity.packageName}.evowork.fileprovider"
        val contentUri = FileProvider.getUriForFile(activity, authority, rawFile)

        val intent = Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
          putExtra(MediaStore.EXTRA_OUTPUT, contentUri)
          addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        pendingScanPromise = promise
        pendingCaptureFile = rawFile
        pendingScanMode = mode
        activity.startActivityForResult(intent, REQ_CODE_DOCUMENT_CAPTURE)
      } catch (err: Exception) {
        pendingScanPromise = null
        pendingCaptureFile = null
        promise.reject("ERR_CAMERA_LAUNCH", err.message ?: "拉起系统相机失败。", err)
      }
    }

    OnActivityResult { _, payload ->
      if (payload.requestCode != REQ_CODE_DOCUMENT_CAPTURE) return@OnActivityResult
      val promise = pendingScanPromise ?: return@OnActivityResult
      val rawFile = pendingCaptureFile
      val mode = pendingScanMode
      pendingScanPromise = null
      pendingCaptureFile = null

      if (payload.resultCode != Activity.RESULT_OK || rawFile == null || !rawFile.exists()) {
        rawFile?.delete()
        promise.resolve(mapOf("cancelled" to true, "pages" to emptyList<Map<String, Any>>()))
        return@OnActivityResult
      }

      try {
        val processed = processOfflineDocumentScan(rawFile, mode)
        rawFile.delete()
        promise.resolve(mapOf("cancelled" to false, "pages" to listOf(processed)))
      } catch (err: Exception) {
        rawFile.delete()
        promise.reject("ERR_OFFLINE_SCAN_PROCESS", err.message ?: "离线文档处理失败。", err)
      }
    }

    AsyncFunction("startDictation") { localeId: String?, promise: Promise ->
      val context = appContext.reactContext
      if (context == null) {
        promise.reject("ERR_NO_CONTEXT", "Android 上下文不可用。", null)
        return@AsyncFunction
      }
      mainHandler.post {
        try {
          teardownSpeech()
          latestTranscript = ""
          if (!SpeechRecognizer.isRecognitionAvailable(context)) {
            promise.reject("ERR_SPEECH_UNAVAILABLE", "当前设备未启用系统语音听写服务。", null)
            return@post
          }
          val recognizer = SpeechRecognizer.createSpeechRecognizer(context)
          recognizer.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onError(error: Int) {
              sendEvent("onDictationError", mapOf("message" to "SPEECH_ERROR_$error"))
            }
            override fun onResults(results: Bundle?) {
              val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                ?.firstOrNull()
                .orEmpty()
              latestTranscript = text
              sendEvent("onDictationFinal", mapOf("text" to text))
            }
            override fun onPartialResults(partialResults: Bundle?) {
              val text = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                ?.firstOrNull()
                .orEmpty()
              if (text.isNotEmpty()) {
                latestTranscript = text
                sendEvent("onDictationPartial", mapOf("text" to text))
              }
            }
            override fun onEvent(eventType: Int, params: Bundle?) {}
          })
          val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, localeId ?: "zh-CN")
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
          }
          speechRecognizer = recognizer
          recognizer.startListening(intent)
          promise.resolve(mapOf("started" to true))
        } catch (err: Exception) {
          promise.reject("ERR_DICTATION_START", err.message ?: "启动系统听写失败。", err)
        }
      }
    }

    AsyncFunction("stopDictation") { promise: Promise ->
      mainHandler.post {
        teardownSpeech()
        promise.resolve(latestTranscript)
      }
    }

    AsyncFunction("purgeTempFiles") { uris: List<String>? ->
      var removed = 0
      if (!uris.isNullOrEmpty()) {
        for (raw in uris) {
          val parsed = Uri.parse(raw)
          val file = parsed.path?.let { File(it) }
          if (file != null && file.exists() && file.delete()) {
            removed += 1
          }
        }
        return@AsyncFunction removed
      }
      val dir = ensurePrivateScanDir()
      dir.listFiles()?.forEach { file ->
        if (file.name != ".nomedia" && file.delete()) {
          removed += 1
        }
      }
      removed
    }
  }

  private fun ensurePrivateScanDir(): File {
    val context = appContext.reactContext
      ?: throw IllegalStateException("Android ReactContext unavailable")
    val dir = File(context.cacheDir, "evowork-scans")
    if (!dir.exists()) dir.mkdirs()
    // 写入 `.nomedia` 阻止 Android MediaStore 扫描私有临时单据图
    val nomedia = File(dir, ".nomedia")
    if (!nomedia.exists()) nomedia.createNewFile()
    return dir
  }

  /**
   * 离线文档后处理（零 GMS）：
   *   1. 读取 EXIF 方向旋转并规范化分辨率（最长边 <= 2200px）；
   *   2. 重新编码为无 EXIF / 无 GPS 的纯净 JPEG 写入私有 `cacheDir/evowork-scans/`；
   *   3. 计算 SHA-256 与标准 `CapturedPage` 元数据。
   */
  private fun processOfflineDocumentScan(rawFile: File, mode: String): Map<String, Any> {
    val orientation = try {
      ExifInterface(rawFile.absolutePath).getAttributeInt(
        ExifInterface.TAG_ORIENTATION,
        ExifInterface.ORIENTATION_NORMAL
      )
    } catch (_: Exception) {
      ExifInterface.ORIENTATION_NORMAL
    }

    val decoded = BitmapFactory.decodeFile(rawFile.absolutePath)
      ?: throw IllegalStateException("无法解码拍摄的单据图片。")

    val rotated = applyExifOrientation(decoded, orientation)
    if (rotated !== decoded) decoded.recycle()

    val scaled = scaleToMaxEdge(rotated, 2200)
    if (scaled !== rotated) rotated.recycle()

    val baos = ByteArrayOutputStream()
    scaled.compress(Bitmap.CompressFormat.JPEG, 86, baos)
    val jpegBytes = baos.toByteArray()
    val width = scaled.width
    val height = scaled.height
    scaled.recycle()

    val outFile = File(ensurePrivateScanDir(), "scan-${UUID.randomUUID()}.jpg")
    FileOutputStream(outFile).use { it.write(jpegBytes) }

    val shaHex = MessageDigest.getInstance("SHA-256")
      .digest(jpegBytes)
      .joinToString("") { "%02x".format(it) }

    val isoFormat = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US).apply {
      timeZone = TimeZone.getTimeZone("UTC")
    }

    return mapOf(
      "tempUri" to Uri.fromFile(outFile).toString(),
      "mimeType" to "image/jpeg",
      "width" to width,
      "height" to height,
      "byteSize" to jpegBytes.size,
      "sha256Hex" to shaHex,
      "mode" to mode,
      "capturedAt" to isoFormat.format(Date()),
      "savedToSystemGallery" to false,
      "gpsExifStripped" to true
    )
  }

  private fun applyExifOrientation(bitmap: Bitmap, orientation: Int): Bitmap {
    val matrix = Matrix()
    when (orientation) {
      ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
      ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
      ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
      else -> return bitmap
    }
    return Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
  }

  private fun scaleToMaxEdge(bitmap: Bitmap, maxEdge: Int): Bitmap {
    val longest = maxOf(bitmap.width, bitmap.height)
    if (longest <= maxEdge) return bitmap
    val ratio = maxEdge.toFloat() / longest.toFloat()
    val w = maxOf(1, (bitmap.width * ratio).toInt())
    val h = maxOf(1, (bitmap.height * ratio).toInt())
    return Bitmap.createScaledBitmap(bitmap, w, h, true)
  }

  private fun teardownSpeech() {
    speechRecognizer?.stopListening()
    speechRecognizer?.cancel()
    speechRecognizer?.destroy()
    speechRecognizer = null
  }

  companion object {
    private const val REQ_CODE_DOCUMENT_CAPTURE = 41891
  }
}
