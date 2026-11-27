package com.playflim.ttrg

import android.os.StatFs
import com.facebook.react.bridge.*
import com.facebook.react.modules.core.DeviceEventManagerModule
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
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
  fun cancelBatch(taskId: String, promise: Promise) {
    activeJobs.remove(taskId)?.cancel()
    if (activeJobs.isEmpty()) {
      TtrgForegroundService.stop(reactContext)
    }
    promise.resolve(null)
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

    // Cancel existing task with same id if any
    activeJobs.remove(taskId)?.cancel()

    val batchJob = scope.launch {
      val totalCount = jobs.size
      val completedCount = AtomicInteger(0)
      val bytesWritten = AtomicLong(0L)
      val startTimeMs = System.currentTimeMillis()
      val lastEmitMs = AtomicLong(0L)
      val throttleUntilMs = AtomicLong(0L)
      val semaphore = Semaphore(concurrency)
      val throttledSemaphore = Semaphore(min(2, concurrency))

      TtrgForegroundService.startOrUpdate(
        reactContext,
        notificationTitle,
        "0 / $totalCount đoạn",
        0,
        totalCount
      )

      try {
        val outcomes = jobs.map { spec ->
          async {
            val activeSem = if (System.currentTimeMillis() < throttleUntilMs.get()) {
              throttledSemaphore
            } else {
              semaphore
            }

            activeSem.withPermit {
              ensureActive()
              val outcome = executeSingleSegment(spec, headersMap, maxRetries, throttleUntilMs)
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
                    val pct = if (totalCount > 0) (done * 100 / totalCount) else 0
                    TtrgForegroundService.startOrUpdate(
                      reactContext,
                      notificationTitle,
                      "$done / $totalCount đoạn ($pct%)",
                      done,
                      totalCount
                    )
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
        activeJobs.remove(taskId)
        if (activeJobs.isEmpty()) {
          TtrgForegroundService.stop(reactContext)
        }
      }
    }

    activeJobs[taskId] = batchJob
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

    // Clean stale tmp file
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

        val response = httpClient.newCall(reqBuilder.build()).execute()
        response.use { res ->
          val code = res.code
          lastStatus = code

          // 403 / 404 / 410 -> do NOT retry, return immediately for urlRefresher
          if (code == 403 || code == 404 || code == 410) {
            return JobOutcome(
              index = spec.index,
              ok = false,
              httpStatus = code,
              error = "HTTP $code"
            )
          }

          // 429 / 503 -> respect Retry-After and throttle concurrency for 60s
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
          val tsBytes = TtrgDecoder.decodeSegmentToTs(rawBytes)
          val pts = if (spec.readPts) TtrgDecoder.readFirstPts(tsBytes) else null

          // Atomic write: .tmp -> flush/close -> validate % 188 -> rename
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
