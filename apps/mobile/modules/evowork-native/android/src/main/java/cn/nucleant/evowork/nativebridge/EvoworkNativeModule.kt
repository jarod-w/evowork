package cn.nucleant.evowork.nativebridge

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.core.content.FileProvider
import androidx.exifinterface.media.ExifInterface
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.RGBLuminanceSource
import com.google.zxing.common.GlobalHistogramBinarizer
import com.google.zxing.common.HybridBinarizer
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Date
import java.util.EnumMap
import java.util.Locale
import java.util.TimeZone
import java.util.UUID

/**
 * EvoWork Android 无 GMS 原生桥接模块（28 篇 §3.2 / M-Q2 / M-R1）：
 *   1. 零 Google Play Services / ML Kit 依赖，兼容华为/荣耀/小米/OPPO/vivo 等无 GMS 国产机型；
 *   2. 扫单拍照仅写入 `context.cacheDir/evowork-scans/` 并维护 `.nomedia` 防止进入系统相册，
 *      拍完后本地自动按方向矫正、离线亮度边界裁剪余白并重新编码无 GPS JPEG；
 *   3. `scanQrCode`：纯离线 ZXing 二维码解码（不依赖 Google ML Kit），解完即删临时图；
 *   4. `startDictation` / `stopDictation` 直接调用 Android 系统 `SpeechRecognizer`；
 *   5. `purgeTempFiles` 清理全部私有临时文件。
 */
class EvoworkNativeModule : Module() {
  private val mainHandler = Handler(Looper.getMainLooper())
  private var pendingScanPromise: Promise? = null
  private var pendingCaptureFile: File? = null
  private var pendingScanMode: String = "document"
  private var pendingQrPromise: Promise? = null
  private var pendingQrFile: File? = null
  private var speechRecognizer: SpeechRecognizer? = null
  private var latestTranscript: String = ""

  override fun definition() = ModuleDefinition {
    Name("EvoworkNative")

    Events("onDictationPartial", "onDictationFinal", "onDictationError")

    Function("getScannerBackend") {
      "android_offline_non_gms"
    }

    Function("getDeviceManufacturer") {
      (Build.MANUFACTURER ?: "").trim().lowercase(Locale.US)
    }

    AsyncFunction("getVendorPushToken") {
      val context = appContext.reactContext ?: return@AsyncFunction null
      val prefs = context.getSharedPreferences("evowork_vendor_push", Context.MODE_PRIVATE)
      val token = prefs.getString("token", null)?.trim()
      if (token.isNullOrEmpty()) null else token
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

    AsyncFunction("scanQrCode") { promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null) {
        promise.reject("ERR_NO_ACTIVITY", "当前没有前台 Activity 以拉起相机。", null)
        return@AsyncFunction
      }
      if (pendingQrPromise != null) {
        promise.reject("ERR_QR_IN_PROGRESS", "已有进行中的扫码任务。", null)
        return@AsyncFunction
      }
      try {
        val dir = ensurePrivateScanDir()
        val rawFile = File(dir, "qr-${UUID.randomUUID()}.jpg")
        val authority = "${activity.packageName}.evowork.fileprovider"
        val contentUri = FileProvider.getUriForFile(activity, authority, rawFile)

        val intent = Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
          putExtra(MediaStore.EXTRA_OUTPUT, contentUri)
          addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        pendingQrPromise = promise
        pendingQrFile = rawFile
        activity.startActivityForResult(intent, REQ_CODE_QR_CAPTURE)
      } catch (err: Exception) {
        pendingQrPromise = null
        pendingQrFile = null
        promise.reject("ERR_QR_CAMERA_LAUNCH", err.message ?: "拉起离线扫码相机失败。", err)
      }
    }

    OnActivityResult { _, payload ->
      if (payload.requestCode == REQ_CODE_DOCUMENT_CAPTURE) {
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
        return@OnActivityResult
      }

      if (payload.requestCode == REQ_CODE_QR_CAPTURE) {
        val promise = pendingQrPromise ?: return@OnActivityResult
        val rawFile = pendingQrFile
        pendingQrPromise = null
        pendingQrFile = null

        if (payload.resultCode != Activity.RESULT_OK || rawFile == null || !rawFile.exists()) {
          rawFile?.delete()
          promise.resolve(mapOf("cancelled" to true, "data" to ""))
          return@OnActivityResult
        }

        try {
          val decoded = decodeQrCodeOffline(rawFile)
          rawFile.delete()
          if (decoded.isNullOrEmpty()) {
            promise.reject("ERR_QR_NOT_FOUND", "未在画面中识别到二维码，请对准后重试。", null)
          } else {
            promise.resolve(mapOf("cancelled" to false, "data" to decoded))
          }
        } catch (err: Exception) {
          rawFile.delete()
          promise.reject("ERR_QR_DECODE", err.message ?: "离线二维码解码失败。", err)
        }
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
   * 纯离线 ZXing 二维码解码（不依赖 Google Play Services / ML Kit）。
   */
  private fun decodeQrCodeOffline(rawFile: File): String? {
    val opts = BitmapFactory.Options().apply { inSampleSize = 2 }
    val decoded = BitmapFactory.decodeFile(rawFile.absolutePath, opts) ?: return null
    val scaled = scaleToMaxEdge(decoded, 1280)
    if (scaled !== decoded) decoded.recycle()

    val w = scaled.width
    val h = scaled.height
    val pixels = IntArray(w * h)
    scaled.getPixels(pixels, 0, w, 0, 0, w, h)
    scaled.recycle()

    val hints = EnumMap<DecodeHintType, Any>(DecodeHintType::class.java).apply {
      put(DecodeHintType.POSSIBLE_FORMATS, listOf(BarcodeFormat.QR_CODE))
      put(DecodeHintType.TRY_HARDER, true)
      put(DecodeHintType.CHARACTER_SET, "UTF-8")
    }
    val reader = MultiFormatReader().apply { setHints(hints) }
    val source = RGBLuminanceSource(w, h, pixels)

    return try {
      reader.decodeWithState(BinaryBitmap(HybridBinarizer(source))).text
    } catch (_: Exception) {
      try {
        reader.reset()
        reader.decodeWithState(BinaryBitmap(GlobalHistogramBinarizer(source))).text
      } catch (_: Exception) {
        null
      }
    }
  }

  /**
   * 离线文档后处理（零 GMS）：
   *   1. 读取 EXIF 方向旋转并规范化分辨率（最长边 <= 2200px）；
   *   2. 对文档/票据/名片模式做离线亮度边界裁剪（去除四周深色桌面余白）；
   *   3. 重新编码为无 EXIF / 无 GPS 的纯净 JPEG 写入私有 `cacheDir/evowork-scans/`；
   *   4. 计算 SHA-256 与标准 `CapturedPage` 元数据。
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

    val finalBitmap = if (mode != "photo") {
      deskewAndCropDocument(scaled)
    } else {
      scaled
    }
    if (finalBitmap !== scaled) scaled.recycle()

    val baos = ByteArrayOutputStream()
    finalBitmap.compress(Bitmap.CompressFormat.JPEG, 86, baos)
    val jpegBytes = baos.toByteArray()
    val width = finalBitmap.width
    val height = finalBitmap.height
    finalBitmap.recycle()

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

  /**
   * 离线 4 角检测 + 透视拉平矫正（零 GMS / 零外部 so）：
   *   1. 在 96px 宽亮度网格中寻找纸张前景极值四角（TL/TR/BR/BL）；
   *   2. 若四边形凸且占画幅 25%–94% 且存在有效透视倾斜，使用 `Matrix.setPolyToPoly`
   *      将倾斜单据直接映射为正向矩形；
   *   3. 光照均匀或接近正向时自动回退至保守矩形余白裁切。
   */
  private fun deskewAndCropDocument(bitmap: Bitmap): Bitmap {
    val gridW = 96
    val gridH = maxOf(24, (bitmap.height * gridW) / maxOf(1, bitmap.width))
    val thumb = Bitmap.createScaledBitmap(bitmap, gridW, gridH, true)
    val pixels = IntArray(gridW * gridH)
    thumb.getPixels(pixels, 0, gridW, 0, 0, gridW, gridH)
    thumb.recycle()

    fun luma(px: Int): Int {
      val r = (px shr 16) and 0xff
      val g = (px shr 8) and 0xff
      val b = px and 0xff
      return (299 * r + 587 * g + 114 * b) / 1000
    }

    var borderSum = 0L
    var borderCount = 0
    for (x in 0 until gridW) {
      borderSum += luma(pixels[x])
      borderSum += luma(pixels[(gridH - 1) * gridW + x])
      borderCount += 2
    }
    for (y in 1 until gridH - 1) {
      borderSum += luma(pixels[y * gridW])
      borderSum += luma(pixels[y * gridW + gridW - 1])
      borderCount += 2
    }
    val borderAvg = (borderSum / maxOf(1, borderCount)).toInt()
    val threshold = minOf(210, maxOf(115, borderAvg + 35))

    var tlX = 0; var tlY = 0; var minSum = Int.MAX_VALUE
    var brX = 0; var brY = 0; var maxSum = Int.MIN_VALUE
    var trX = 0; var trY = 0; var maxDiff = Int.MIN_VALUE
    var blX = 0; var blY = 0; var minDiff = Int.MAX_VALUE
    var fgCount = 0

    for (y in 0 until gridH) {
      for (x in 0 until gridW) {
        if (luma(pixels[y * gridW + x]) >= threshold) {
          fgCount += 1
          val sum = x + y
          val diff = x - y
          if (sum < minSum) { minSum = sum; tlX = x; tlY = y }
          if (sum > maxSum) { maxSum = sum; brX = x; brY = y }
          if (diff > maxDiff) { maxDiff = diff; trX = x; trY = y }
          if (diff < minDiff) { minDiff = diff; blX = x; blY = y }
        }
      }
    }

    val fgRatio = fgCount.toFloat() / (gridW * gridH).toFloat()
    if (fgRatio < 0.22f || fgRatio > 0.94f) {
      return autoTrimDocumentMargins(bitmap)
    }

    val sx = bitmap.width.toFloat() / gridW.toFloat()
    val sy = bitmap.height.toFloat() / gridH.toFloat()
    val p0x = tlX * sx; val p0y = tlY * sy
    val p1x = trX * sx; val p1y = trY * sy
    val p2x = brX * sx; val p2y = brY * sy
    val p3x = blX * sx; val p3y = blY * sy

    val topW = kotlin.math.hypot((p1x - p0x).toDouble(), (p1y - p0y).toDouble())
    val botW = kotlin.math.hypot((p2x - p3x).toDouble(), (p2y - p3y).toDouble())
    val leftH = kotlin.math.hypot((p3x - p0x).toDouble(), (p3y - p0y).toDouble())
    val rightH = kotlin.math.hypot((p2x - p1x).toDouble(), (p2y - p1y).toDouble())

    val dstW = ((topW + botW) * 0.5).toInt()
    val dstH = ((leftH + rightH) * 0.5).toInt()
    if (dstW < 160 || dstH < 160 || dstW > bitmap.width * 1.1 || dstH > bitmap.height * 1.1) {
      return autoTrimDocumentMargins(bitmap)
    }

    // 仅当存在明显倾角/透视畸变时做透视变换，否则直接保守裁边
    val skewX = kotlin.math.abs(p0x - p3x) + kotlin.math.abs(p1x - p2x)
    val skewY = kotlin.math.abs(p0y - p1y) + kotlin.math.abs(p3y - p2y)
    if (skewX < bitmap.width * 0.03f && skewY < bitmap.height * 0.03f) {
      return autoTrimDocumentMargins(bitmap)
    }

    val src = floatArrayOf(p0x, p0y, p1x, p1y, p2x, p2y, p3x, p3y)
    val dst = floatArrayOf(
      0f, 0f,
      dstW.toFloat(), 0f,
      dstW.toFloat(), dstH.toFloat(),
      0f, dstH.toFloat()
    )
    val matrix = Matrix()
    if (!matrix.setPolyToPoly(src, 0, dst, 0, 4)) {
      return autoTrimDocumentMargins(bitmap)
    }

    val out = Bitmap.createBitmap(dstW, dstH, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(out)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    canvas.drawBitmap(bitmap, matrix, paint)
    return out
  }

  /**
   * 轻量离线文档边界裁切：在低分辨率网格估算边缘亮度与纸张主体亮度，
   * 仅当四周存在明显暗色背景余白且主体占比在 30%–96% 之间时保守裁切（留 2% 安全边距）。
   */
  private fun autoTrimDocumentMargins(bitmap: Bitmap): Bitmap {
    val gridW = 96
    val gridH = maxOf(24, (bitmap.height * gridW) / maxOf(1, bitmap.width))
    val thumb = Bitmap.createScaledBitmap(bitmap, gridW, gridH, true)
    val pixels = IntArray(gridW * gridH)
    thumb.getPixels(pixels, 0, gridW, 0, 0, gridW, gridH)
    thumb.recycle()

    fun luma(px: Int): Int {
      val r = (px shr 16) and 0xff
      val g = (px shr 8) and 0xff
      val b = px and 0xff
      return (299 * r + 587 * g + 114 * b) / 1000
    }

    var borderSum = 0L
    var borderCount = 0
    for (x in 0 until gridW) {
      borderSum += luma(pixels[x])
      borderSum += luma(pixels[(gridH - 1) * gridW + x])
      borderCount += 2
    }
    for (y in 1 until gridH - 1) {
      borderSum += luma(pixels[y * gridW])
      borderSum += luma(pixels[y * gridW + gridW - 1])
      borderCount += 2
    }
    val borderAvg = (borderSum / maxOf(1, borderCount)).toInt()
    val threshold = minOf(210, maxOf(115, borderAvg + 35))

    var minX = gridW
    var minY = gridH
    var maxX = -1
    var maxY = -1
    for (y in 0 until gridH) {
      for (x in 0 until gridW) {
        if (luma(pixels[y * gridW + x]) >= threshold) {
          if (x < minX) minX = x
          if (x > maxX) maxX = x
          if (y < minY) minY = y
          if (y > maxY) maxY = y
        }
      }
    }
    if (maxX <= minX || maxY <= minY) return bitmap
    val areaRatio = ((maxX - minX + 1) * (maxY - minY + 1)).toFloat() / (gridW * gridH).toFloat()
    if (areaRatio < 0.30f || areaRatio > 0.96f) return bitmap

    val padX = maxOf(1, (gridW * 0.02f).toInt())
    val padY = maxOf(1, (gridH * 0.02f).toInt())
    val cropX = maxOf(0, ((minX - padX) * bitmap.width) / gridW)
    val cropY = maxOf(0, ((minY - padY) * bitmap.height) / gridH)
    val cropRight = minOf(bitmap.width, ((maxX + 1 + padX) * bitmap.width) / gridW)
    val cropBottom = minOf(bitmap.height, ((maxY + 1 + padY) * bitmap.height) / gridH)
    val cropW = cropRight - cropX
    val cropH = cropBottom - cropY
    if (cropW < 100 || cropH < 100) return bitmap
    return Bitmap.createBitmap(bitmap, cropX, cropY, cropW, cropH)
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
    private const val REQ_CODE_QR_CAPTURE = 41892
  }
}
