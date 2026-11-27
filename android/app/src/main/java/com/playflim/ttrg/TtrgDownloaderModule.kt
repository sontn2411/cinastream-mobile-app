package com.playflim.ttrg

import android.content.pm.ActivityInfo
import android.os.StatFs
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.facebook.react.bridge.*
import com.facebook.react.modules.core.DeviceEventManagerModule
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import okhttp3.Call
import okhttp3.Callback
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.math.min
import kotlin.random.Random

class TtrgDownloaderModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private val activeJobs = ConcurrentHashMap<String, Job>()

  private val httpClient: OkHttpClient = OkHttpClient.Builder()
    .connectTimeout(20, TimeUnit.SECONDS)
    .readTimeout(30, TimeUnit.SECONDS)
    .writeTimeout(20, TimeUnit.SECONDS)
    .retryOnConnectionFailure(true)
    .build()

  override fun getName(): String = "TtrgDownloader"

  private data class JobSpec(
    val index: Int,
    val url: String,
    val outputPath: String,
    val readPts: Boolean
  )

  private data class JobOutcome(
    val index: Int,
    val ok: Boolean,
    val bytes: Long = 0L,
    val firstPts: Long? = null,
    val httpStatus: Int? = null,
    val error: String? = null
  )

  @ReactMethod
  fun addListener(eventName: String) {
    // Required for RN NativeEventEmitter
  }

  @ReactMethod
  fun removeListeners(count: Int) {
    // Required for RN NativeEventEmitter
  }

  @ReactMethod
  fun getFreeDiskSpaceBytes(promise: Promise) {
    try {
      val stat = StatFs(reactContext.filesDir.absolutePath)
      promise.resolve(stat.availableBytes.toDouble())
    } catch (e: Exception) {
      promise.reject("DISK_SPACE_ERROR", e.message, e)
    }
  }

  @ReactMethod
  fun excludeFromBackup(path: String, promise: Promise) {
    // No-op on Android
    promise.resolve(null)
  }

  @ReactMethod
  fun setOrientation(mode: String) {
    UiThreadUtil.runOnUiThread {
      val activity = reactContext.currentActivity ?: return@runOnUiThread
      activity.requestedOrientation = when (mode) {
        "landscape" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        "portrait" -> ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
        else -> ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
      }
      applyImmersive(activity, mode == "landscape")
    }
  }

  @ReactMethod
  fun setImmersive(enabled: Boolean) {
    UiThreadUtil.runOnUiThread {
      val activity = reactContext.currentActivity ?: return@runOnUiThread
      applyImmersive(activity, enabled)
    }
  }

  private fun applyImmersive(activity: android.app.Activity, enabled: Boolean) {
    try {
      val window = activity.window ?: return
      val controller = WindowCompat.getInsetsController(window, window.decorView)
      if (enabled) {
        controller.systemBarsBehavior =
          WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        controller.hide(WindowInsetsCompat.Type.systemBars())
      } else {
        controller.show(WindowInsetsCompat.Type.systemBars())
      }
    } catch (_: Throwable) {
      // Non-fatal
    }
  }

  @ReactMethod
  fun cancelBatch(taskId: String, promise: Promise) {
    activeJobs.remove(taskId)?.cancel()
    if (activeJobs.isEmpty()) {
      TtrgForegroundService.stop(reactContext)
    }
    promise.resolve(null)
  }

  private suspend fun executeCancellable(call: Call): Response =
    suspendCancellableCoroutine { cont ->
      cont.invokeOnCancellation {
        try {
          call.cancel()
        } catch (_: Throwable) {
        }
      }
      call.enqueue(object : Callback {
        override fun onFailure(call: Call, e: IOException) {
          if (cont.isActive) {
            cont.resumeWithException(e)
          }
        }

        override fun onResponse(call: Call, response: Response) {
          if (cont.isActive) {
            cont.resume(response)
          } else {
            response.close()
          }
        }
      })
    }

  @ReactMethod
  fun startBatch(options: ReadableMap, promise: Promise) {
    val taskId = options.getString("taskId") ?: run {
      promise.reject("INVALID_ARGS", "taskId is required")
      return
    }
    val jobsArray = options.getArray("jobs") ?: run {
      promise.reject("INVALID_ARGS", "jobs array is required")
      return
    }
    val concurrency = if (options.hasKey("concurrency") && !options.isNull("concurrency")) {
      options.getInt("concurrency").coerceIn(1, 8)
    } else 4
    val maxRetries = if (options.hasKey("maxRetries") && !options.isNull("maxRetries")) {
      options.getInt("maxRetries").coerceIn(1, 10)
    } else 5
    val notificationTitle = if (options.hasKey("notificationTitle") && !options.isNull("notificationTitle")) {
      options.getString("notificationTitle") ?: "Đang tải phim offline"
    } else "Đang tải phim offline"

    val headersMap = mutableMapOf<String, String>()
    if (options.hasKey("headers") && !options.isNull("headers")) {
      val hMap = options.getMap("headers")
      if (hMap != null) {
        val iter = hMap.keySetIterator()
        while (iter.hasNextKey()) {
          val k = iter.nextKey()
          val v = hMap.getString(k)
          if (v != null) headersMap[k] = v
        }
      }
    }

    val jobs = ArrayList<JobSpec>(jobsArray.size())
    for (i in 0 until jobsArray.size()) {
      val item = jobsArray.getMap(i) ?: continue
      jobs.add(
        JobSpec(
          index = item.getInt("index"),
          url = item.getString("url") ?: continue,
          outputPath = item.getString("outputPath") ?: continue,
          readPts = item.hasKey("readPts") && !item.isNull("readPts") && item.getBoolean("readPts")
        )
      )
    }

    if (jobs.isEmpty()) {
      val response = Arguments.createMap()
      response.putArray("results", Arguments.createArray())
      promise.resolve(response)
      return
    }

    // Cancel existing task with same id if any
    activeJobs.remove(taskId)?.cancel()

    val batchJob = scope.launch(start = CoroutineStart.LAZY) {
      val myJob = coroutineContext[Job]
      val totalCount = jobs.size
      val completedCount = AtomicInteger(0)
      val bytesWritten = AtomicLong(0L)
      val startTimeMs = System.currentTimeMillis()
      val lastEmitMs = AtomicLong(0L)
      val throttleUntilMs = AtomicLong(0L)
      val semaphore = Semaphore(concurrency)
      val throttledSemaphore = Semaphore(min(2, concurrency))

      // Start foreground service ONCE at batch start
      TtrgForegroundService.start(
        reactContext,
        notificationTitle,
        "0 / $totalCount đoạn",
        0,
        totalCount
      )

      try {
        val outcomes = jobs.map { spec ->
          async {
            semaphore.withPermit {
              ensureActive()
              val outcome = if (System.currentTimeMillis() < throttleUntilMs.get()) {
                throttledSemaphore.withPermit {
                  ensureActive()
                  executeSingleSegment(spec, headersMap, maxRetries, throttleUntilMs)
                }
              } else {
                executeSingleSegment(spec, headersMap, maxRetries, throttleUntilMs)
              }

              if (outcome.ok) {
                val done = completedCount.incrementAndGet()
                val totalBytes = bytesWritten.addAndGet(outcome.bytes)
                val now = System.currentTimeMillis()
                val prevEmit = lastEmitMs.get()
                if (now - prevEmit >= 350L || done == totalCount) {
                  if (lastEmitMs.compareAndSet(prevEmit, now)) {
                    val elapsedSec = ((now - startTimeMs).coerceAtLeast(1L)) / 1000.0
                    val speed = totalBytes / elapsedSec
                    emitProgress(taskId, done, totalCount, totalBytes, speed)
                    // Avoid updating notification right as done == totalCount (service is stopping)
                    if (done < totalCount) {
                      val pct = (done * 100 / totalCount)
                      TtrgForegroundService.updateProgress(
                        reactContext,
                        notificationTitle,
                        "$done / $totalCount đoạn ($pct%)",
                        done,
                        totalCount
                      )
                    }
                  }
                }
              }
              outcome
            }
          }
        }.awaitAll()

        val resultArray = Arguments.createArray()
        for (o in outcomes) {
          val map = Arguments.createMap()
          map.putInt("index", o.index)
          map.putBoolean("ok", o.ok)
          if (o.ok) {
            map.putDouble("bytes", o.bytes.toDouble())
            if (o.firstPts != null) {
              map.putDouble("firstPts", o.firstPts.toDouble())
            }
          } else {
            if (o.httpStatus != null) {
              map.putInt("httpStatus", o.httpStatus)
            }
            if (o.error != null) {
              map.putString("error", o.error)
            }
          }
          resultArray.pushMap(map)
        }

        val response = Arguments.createMap()
        response.putArray("results", resultArray)
        promise.resolve(response)
      } catch (_: CancellationException) {
        promise.reject("CANCELLED", "Batch $taskId was cancelled")
      } catch (e: Exception) {
        promise.reject("BATCH_ERROR", e.message, e)
      } finally {
        if (myJob != null) {
          activeJobs.remove(taskId, myJob)
        }
        if (activeJobs.isEmpty()) {
          TtrgForegroundService.stop(reactContext)
        }
      }
    }

    // Register BEFORE starting to eliminate race with finally
    activeJobs[taskId] = batchJob
    batchJob.start()
  }

  private suspend fun executeSingleSegment(
    spec: JobSpec,
    headers: Map<String, String>,
    maxRetries: Int,
    throttleUntilMs: AtomicLong
  ): JobOutcome {
    val targetFile = File(spec.outputPath)
    val tmpFile = File("${spec.outputPath}.tmp")
    targetFile.parentFile?.mkdirs()

    if (tmpFile.exists()) {
      tmpFile.delete()
    }

    // Resume: skip valid existing .ts file
    if (targetFile.exists()) {
      val len = targetFile.length()
      if (len > 0 && len % 188L == 0L) {
        val pts = if (spec.readPts) {
          try {
            TtrgDecoder.readFirstPts(targetFile.readBytes())
          } catch (_: Exception) {
            null
          }
        } else null
        return JobOutcome(index = spec.index, ok = true, bytes = len, firstPts = pts)
      } else {
        targetFile.delete()
      }
    }

    var lastError: String? = null
    var lastStatus: Int? = null

    for (attempt in 1..maxRetries) {
      currentCoroutineContext().ensureActive()
      try {
        val reqBuilder = Request.Builder().url(spec.url).get()
        if (!headers.containsKey("User-Agent")) {
          reqBuilder.header(
            "User-Agent",
            "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Mobile Safari/537.36"
          )
        }
        for ((k, v) in headers) {
          reqBuilder.header(k, v)
        }

        val call = httpClient.newCall(reqBuilder.build())
        val response = executeCancellable(call)
        response.use { res ->
          val code = res.code
          lastStatus = code

          if (code == 403 || code == 404 || code == 410) {
            return JobOutcome(
              index = spec.index,
              ok = false,
              httpStatus = code,
              error = "HTTP $code"
            )
          }

          if (code == 429 || code == 503) {
            throttleUntilMs.set(System.currentTimeMillis() + 60_000L)
            val retryAfterSec = res.header("Retry-After")?.toLongOrNull()
            val delayMs = if (retryAfterSec != null && retryAfterSec in 1..60) {
              retryAfterSec * 1000L
            } else {
              backoffDelayMs(attempt)
            }
            lastError = "HTTP $code (rate limited)"
            if (attempt < maxRetries) {
              delay(delayMs)
              return@use
            } else {
              return JobOutcome(index = spec.index, ok = false, httpStatus = code, error = lastError)
            }
          }

          if (!res.isSuccessful) {
            lastError = "HTTP $code"
            if (attempt < maxRetries) {
              delay(backoffDelayMs(attempt))
              return@use
            } else {
              return JobOutcome(index = spec.index, ok = false, httpStatus = code, error = lastError)
            }
          }

          val rawBytes = res.body?.bytes() ?: throw IOException("Empty response body")
          currentCoroutineContext().ensureActive()

          val tsBytes = TtrgDecoder.decodeSegmentToTs(rawBytes)
          val pts = if (spec.readPts) TtrgDecoder.readFirstPts(tsBytes) else null

          // Check cancellation right before touching disk
          currentCoroutineContext().ensureActive()
          targetFile.parentFile?.mkdirs()

          FileOutputStream(tmpFile).use { fos ->
            fos.write(tsBytes)
            fos.flush()
          }

          if (tmpFile.length() <= 0 || tmpFile.length() % 188L != 0L) {
            tmpFile.delete()
            throw IOException("Invalid TS file length after write")
          }

          if (targetFile.exists()) targetFile.delete()
          if (!tmpFile.renameTo(targetFile)) {
            tmpFile.copyTo(targetFile, overwrite = true)
            tmpFile.delete()
          }

          return JobOutcome(
            index = spec.index,
            ok = true,
            bytes = tsBytes.size.toLong(),
            firstPts = pts
          )
        }
      } catch (e: CancellationException) {
        tmpFile.delete()
        throw e
      } catch (e: Exception) {
        tmpFile.delete()
        lastError = e.message ?: e.javaClass.simpleName
        if (attempt < maxRetries) {
          delay(backoffDelayMs(attempt))
        }
      }
    }

    return JobOutcome(
      index = spec.index,
      ok = false,
      httpStatus = lastStatus,
      error = lastError ?: "Download failed"
    )
  }

  private fun backoffDelayMs(attempt: Int): Long {
    val base = 600L * (1L shl (attempt - 1).coerceAtMost(4))
    val jitter = Random.nextLong(100L, 450L)
    return base + jitter
  }

  private fun emitProgress(
    taskId: String,
    completedCount: Int,
    totalCount: Int,
    bytesWritten: Long,
    speedBytesPerSec: Double
  ) {
    if (!reactContext.hasActiveReactInstance()) return
    val map = Arguments.createMap().apply {
      putString("taskId", taskId)
      putInt("completedCount", completedCount)
      putInt("totalCount", totalCount)
      putDouble("bytesWritten", bytesWritten.toDouble())
      putDouble("speedBytesPerSec", speedBytesPerSec)
    }
    reactContext
      .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
      .emit("TtrgDownloadProgress", map)
  }

  override fun invalidate() {
    super.invalidate()
    scope.cancel()
    TtrgForegroundService.stop(reactContext)
  }
}
