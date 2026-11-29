package com.navi.android.capture

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Base64
import androidx.core.app.NotificationCompat
import com.navi.android.R
import java.io.ByteArrayOutputStream

/** Foreground service of type mediaProjection: grabs one frame, stops the projection, stops itself. */
class CaptureService : Service() {
    private val main = Handler(Looper.getMainLooper())
    private var projection: MediaProjection? = null
    private var display: VirtualDisplay? = null
    private var reader: ImageReader? = null
    private var done = false

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val code = intent?.getIntExtra(CODE, 0) ?: 0
        @Suppress("DEPRECATION")
        val data = intent?.getParcelableExtra<Intent>(DATA)
        if (data == null) { finish(GrabResult.Failed("I couldn't start the screenshot.")); return START_NOT_STICKY }

        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL, getString(R.string.capture_channel), NotificationManager.IMPORTANCE_LOW))
        val note: Notification = NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_menu_camera)
            .setContentTitle(getString(R.string.capture_notification))
            .setOngoing(true).build()
        startForeground(2, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)

        try {
            val p = getSystemService(MediaProjectionManager::class.java).getMediaProjection(code, data)
            projection = p
            p.registerCallback(object : MediaProjection.Callback() {
                override fun onStop() { finish(GrabResult.Failed("the screenshot was interrupted")) }
            }, main)
            val m = resources.displayMetrics
            val r = ImageReader.newInstance(m.widthPixels, m.heightPixels, PixelFormat.RGBA_8888, 2)
            reader = r
            r.setOnImageAvailableListener({ rd ->
                val image = rd.acquireLatestImage() ?: return@setOnImageAvailableListener
                val result = try {
                    val plane = image.planes[0]
                    val stride = plane.rowStride / plane.pixelStride
                    val raw = Bitmap.createBitmap(stride, image.height, Bitmap.Config.ARGB_8888)
                    raw.copyPixelsFromBuffer(plane.buffer)
                    val bmp = Bitmap.createBitmap(raw, 0, 0, image.width, image.height)
                    val out = ByteArrayOutputStream()
                    bmp.compress(Bitmap.CompressFormat.JPEG, 80, out)
                    GrabResult.Frame(Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP), image.width, image.height)
                } catch (e: Exception) {
                    GrabResult.Failed("I couldn't read the screenshot.")
                } finally { image.close() }
                finish(result)
            }, main)
            display = p.createVirtualDisplay("navi-capture", m.widthPixels, m.heightPixels, m.densityDpi,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, r.surface, null, main)
        } catch (e: Exception) {
            finish(GrabResult.Failed("I couldn't start the screenshot."))
        }
        return START_NOT_STICKY
    }

    private fun finish(result: GrabResult) {
        if (done) return
        done = true
        display?.release(); reader?.close(); projection?.stop()
        CaptureBroker.complete(result)
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        if (!done) { done = true; display?.release(); reader?.close(); projection?.stop() }
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        const val CODE = "code"
        const val DATA = "data"
        private const val CHANNEL = "navi_capture"
    }
}
