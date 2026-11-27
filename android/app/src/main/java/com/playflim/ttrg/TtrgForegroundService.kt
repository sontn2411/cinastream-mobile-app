package com.playflim.ttrg

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat

class TtrgForegroundService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    ensureChannel(this)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val title = intent?.getStringExtra(EXTRA_TITLE) ?: "Đang tải phim Tu Tiên Giới"
    val text = intent?.getStringExtra(EXTRA_TEXT) ?: "Đang chuẩn bị..."
    val completed = intent?.getIntExtra(EXTRA_COMPLETED, 0) ?: 0
    val total = intent?.getIntExtra(EXTRA_TOTAL, 0) ?: 0

    val notification = buildNotification(this, title, text, completed, total)
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        startForeground(
          NOTIFICATION_ID,
          notification,
          ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
        )
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
    } catch (_: Throwable) {
      // Ignore if foreground start is restricted by OS
    }
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    try {
      stopForeground(STOP_FOREGROUND_REMOVE)
    } catch (_: Throwable) {
      // Ignore
    }
    super.onDestroy()
  }

  companion object {
    private const val CHANNEL_ID = "ttrg_download_channel"
    private const val NOTIFICATION_ID = 42001
    private const val EXTRA_TITLE = "title"
    private const val EXTRA_TEXT = "text"
    private const val EXTRA_COMPLETED = "completed"
    private const val EXTRA_TOTAL = "total"

    private fun ensureChannel(context: Context) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (manager.getNotificationChannel(CHANNEL_ID) == null) {
          val channel = NotificationChannel(
            CHANNEL_ID,
            "Tải phim offline",
            NotificationManager.IMPORTANCE_LOW
          ).apply {
            description = "Hiển thị tiến độ tải phim Tu Tiên Giới"
            setShowBadge(false)
          }
          manager.createNotificationChannel(channel)
        }
      }
    }

    private fun buildNotification(
      context: Context,
      title: String,
      text: String,
      completed: Int,
      total: Int
    ): Notification {
      ensureChannel(context)
      val builder = NotificationCompat.Builder(context, CHANNEL_ID)
        .setContentTitle(title)
        .setContentText(text)
        .setSmallIcon(android.R.drawable.stat_sys_download)
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setPriority(NotificationCompat.PRIORITY_LOW)

      if (total > 0) {
        builder.setProgress(total, completed.coerceIn(0, total), false)
      } else {
        builder.setProgress(0, 0, true)
      }
      return builder.build()
    }

    /**
     * Call ONCE when starting a download batch to promote the service to foreground.
     */
    fun start(
      context: Context,
      title: String,
      text: String,
      completed: Int = 0,
      total: Int = 0
    ) {
      try {
        val intent = Intent(context, TtrgForegroundService::class.java).apply {
          putExtra(EXTRA_TITLE, title)
          putExtra(EXTRA_TEXT, text)
          putExtra(EXTRA_COMPLETED, completed)
          putExtra(EXTRA_TOTAL, total)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          context.startForegroundService(intent)
        } else {
          context.startService(intent)
        }
      } catch (_: Throwable) {
        // Ignore if background service start is restricted
      }
    }

    /**
     * Update progress directly via NotificationManager without re-invoking startForegroundService.
     */
    fun updateProgress(
      context: Context,
      title: String,
      text: String,
      completed: Int,
      total: Int
    ) {
      try {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.notify(NOTIFICATION_ID, buildNotification(context, title, text, completed, total))
      } catch (_: Throwable) {
        // Ignore if notifications are disabled
      }
    }

    fun stop(context: Context) {
      try {
        context.stopService(Intent(context, TtrgForegroundService::class.java))
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.cancel(NOTIFICATION_ID)
      } catch (_: Throwable) {
        // Ignore
      }
    }
  }
}
