package com.playflim.updater

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Process
import android.provider.Settings
import androidx.core.content.FileProvider
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.security.MessageDigest
import java.util.zip.ZipInputStream

object OtaBundleManager {
  private const val PREFS_NAME = "cinastream_ota_prefs"
  private const val KEY_BUNDLE_PATH = "bundle_path"
  private const val KEY_NATIVE_VERSION_CODE = "native_version_code"
  private const val KEY_JS_VERSION = "js_version"
  private const val KEY_STATUS = "status"

  private const val STATUS_PENDING = "pending"
  private const val STATUS_BOOTING = "booting"
  private const val STATUS_STABLE = "stable"

  fun getAppVersionCode(context: Context): Int {
    val pkgInfo = context.packageManager.getPackageInfo(context.packageName, 0)
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      pkgInfo.longVersionCode.toInt()
    } else {
      @Suppress("DEPRECATION")
      pkgInfo.versionCode
    }
  }

  fun getAppVersionName(context: Context): String {
    val pkgInfo = context.packageManager.getPackageInfo(context.packageName, 0)
    return pkgInfo.versionName ?: "1.0"
  }

  fun resolveJsBundleFilePath(context: Context): String? {
    val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val bundlePath = prefs.getString(KEY_BUNDLE_PATH, null) ?: return null
    val savedNativeVersion = prefs.getInt(KEY_NATIVE_VERSION_CODE, -1)
    val currentNativeVersion = getAppVersionCode(context)

    // Clear OTA bundle if a new APK was installed
    if (savedNativeVersion != currentNativeVersion) {
      clearOtaBundle(context)
      return null
    }

    val bundleFile = File(bundlePath)
    if (!bundleFile.exists() || !bundleFile.isFile || bundleFile.length() == 0L) {
      clearOtaBundle(context)
      return null
    }

    val status = prefs.getString(KEY_STATUS, null)
    return when (status) {
      STATUS_BOOTING -> {
        // Previous boot crashed before JS marked boot success -> rollback to APK bundle
        clearOtaBundle(context)
        null
      }
      STATUS_PENDING -> {
        prefs.edit().putString(KEY_STATUS, STATUS_BOOTING).commit()
        bundlePath
      }
      STATUS_STABLE -> bundlePath
      else -> {
        clearOtaBundle(context)
        null
      }
    }
  }

  fun stageOtaBundle(
    context: Context,
    bundlePath: String,
    nativeVersionCode: Int,
    jsVersion: String,
  ) {
    val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    prefs.edit()
      .putString(KEY_BUNDLE_PATH, bundlePath)
      .putInt(KEY_NATIVE_VERSION_CODE, nativeVersionCode)
      .putString(KEY_JS_VERSION, jsVersion)
      .putString(KEY_STATUS, STATUS_PENDING)
      .commit()
  }

  fun markBundleBootSuccess(context: Context) {
    val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val status = prefs.getString(KEY_STATUS, null)
    if (status == STATUS_BOOTING || status == STATUS_PENDING) {
      prefs.edit().putString(KEY_STATUS, STATUS_STABLE).apply()
    }
  }

  fun getActiveOtaJsVersion(context: Context): String? {
    val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val bundlePath = prefs.getString(KEY_BUNDLE_PATH, null) ?: return null
    val savedNativeVersion = prefs.getInt(KEY_NATIVE_VERSION_CODE, -1)
    if (savedNativeVersion != getAppVersionCode(context)) return null
    if (!File(bundlePath).exists()) return null
    val status = prefs.getString(KEY_STATUS, null)
    return if (status == STATUS_STABLE || status == STATUS_BOOTING) {
      prefs.getString(KEY_JS_VERSION, null)
    } else {
      null
    }
  }

  fun clearOtaBundle(context: Context) {
    val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    prefs.edit().clear().commit()
    val otaDir = File(context.filesDir, "ota")
    if (otaDir.exists()) {
      otaDir.deleteRecursively()
    }
  }
}

class AppUpdaterModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

  override fun getName(): String = "AppUpdater"

  @ReactMethod
  fun getAppVersionInfo(promise: Promise) {
    try {
      val versionCode = OtaBundleManager.getAppVersionCode(reactContext)
      val versionName = OtaBundleManager.getAppVersionName(reactContext)
      val activeOtaJsVersion = OtaBundleManager.getActiveOtaJsVersion(reactContext)
      val map = Arguments.createMap().apply {
        putInt("versionCode", versionCode)
        putString("versionName", versionName)
        if (activeOtaJsVersion != null) {
          putString("activeOtaJsVersion", activeOtaJsVersion)
        } else {
          putNull("activeOtaJsVersion")
        }
        putBoolean("isUsingOtaBundle", activeOtaJsVersion != null)
      }
      promise.resolve(map)
    } catch (e: Exception) {
      promise.reject("VERSION_INFO_ERROR", e.message, e)
    }
  }

  @ReactMethod
  fun sha256File(filePath: String, promise: Promise) {
    scope.launch {
      try {
        val normalized = filePath.removePrefix("file://")
        val file = File(normalized)
        if (!file.exists()) {
          promise.reject("FILE_NOT_FOUND", "File not found: $normalized")
          return@launch
        }
        val digest = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(8192)
        FileInputStream(file).use { fis ->
          var bytesRead = fis.read(buffer)
          while (bytesRead != -1) {
            digest.update(buffer, 0, bytesRead)
            bytesRead = fis.read(buffer)
          }
        }
        val hex = digest.digest().joinToString("") { "%02x".format(it) }
        promise.resolve(hex)
      } catch (e: Exception) {
        promise.reject("SHA256_ERROR", e.message, e)
      }
    }
  }

  @ReactMethod
  fun stageOtaBundle(
    bundlePath: String,
    nativeVersionCode: Int,
    jsVersion: String,
    promise: Promise,
  ) {
    try {
      val normalized = bundlePath.removePrefix("file://")
      val file = File(normalized)
      if (!file.exists() || file.length() == 0L) {
        promise.reject("INVALID_BUNDLE", "OTA bundle file does not exist or is empty")
        return
      }
      OtaBundleManager.stageOtaBundle(reactContext, normalized, nativeVersionCode, jsVersion)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("STAGE_OTA_ERROR", e.message, e)
    }
  }

  @ReactMethod
  fun markBundleBootSuccess(promise: Promise) {
    try {
      OtaBundleManager.markBundleBootSuccess(reactContext)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("MARK_BOOT_ERROR", e.message, e)
    }
  }

  @ReactMethod
  fun restartApp(promise: Promise) {
    try {
      val launchIntent = reactContext.packageManager.getLaunchIntentForPackage(reactContext.packageName)
      if (launchIntent == null) {
        promise.reject("RESTART_ERROR", "Cannot resolve launch intent")
        return
      }
      launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
      reactContext.startActivity(launchIntent)
      promise.resolve(true)
      Process.killProcess(Process.myPid())
    } catch (e: Exception) {
      promise.reject("RESTART_ERROR", e.message, e)
    }
  }

  @ReactMethod
  fun installApk(filePath: String, promise: Promise) {
    try {
      val normalized = filePath.removePrefix("file://")
      val apkFile = File(normalized)
      if (!apkFile.exists() || apkFile.length() == 0L) {
        promise.reject("APK_NOT_FOUND", "APK file not found: $normalized")
        return
      }

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
        !reactContext.packageManager.canRequestPackageInstalls()
      ) {
        val permIntent = Intent(
          Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
          Uri.parse("package:${reactContext.packageName}"),
        ).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        reactContext.startActivity(permIntent)
        val result = Arguments.createMap().apply {
          putBoolean("started", false)
          putBoolean("needsPermission", true)
        }
        promise.resolve(result)
        return
      }

      val contentUri = FileProvider.getUriForFile(
        reactContext,
        "${reactContext.packageName}.fileprovider",
        apkFile,
      )
      val installIntent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(contentUri, "application/vnd.android.package-archive")
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      reactContext.startActivity(installIntent)
      val result = Arguments.createMap().apply {
        putBoolean("started", true)
        putBoolean("needsPermission", false)
      }
      promise.resolve(result)
    } catch (e: Exception) {
      promise.reject("INSTALL_APK_ERROR", e.message, e)
    }
  }

  @ReactMethod
  fun extractZip(zipPath: String, destDir: String, promise: Promise) {
    scope.launch {
      try {
        val normalizedZip = zipPath.removePrefix("file://")
        val normalizedDest = destDir.removePrefix("file://")
        val zipFile = File(normalizedZip)
        if (!zipFile.exists()) {
          promise.reject("ZIP_NOT_FOUND", "Zip file not found: $normalizedZip")
          return@launch
        }

        val targetRoot = File(normalizedDest)
        if (!targetRoot.exists()) {
          targetRoot.mkdirs()
        }
        val canonicalRoot = targetRoot.canonicalPath + File.separator

        ZipInputStream(FileInputStream(zipFile)).use { zis ->
          var entry = zis.nextEntry
          val buffer = ByteArray(8192)
          while (entry != null) {
            val outFile = File(targetRoot, entry.name)
            val canonicalOut = outFile.canonicalPath
            if (!canonicalOut.startsWith(canonicalRoot) && canonicalOut != targetRoot.canonicalPath) {
              throw SecurityException("Invalid zip entry path: ${entry.name}")
            }
            if (entry.isDirectory) {
              outFile.mkdirs()
            } else {
              outFile.parentFile?.mkdirs()
              FileOutputStream(outFile).use { fos ->
                var len = zis.read(buffer)
                while (len > 0) {
                  fos.write(buffer, 0, len)
                  len = zis.read(buffer)
                }
              }
            }
            zis.closeEntry()
            entry = zis.nextEntry
          }
        }
        promise.resolve(true)
      } catch (e: Exception) {
        promise.reject("EXTRACT_ZIP_ERROR", e.message, e)
      }
    }
  }
}
