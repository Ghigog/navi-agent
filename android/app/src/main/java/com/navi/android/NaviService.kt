package com.navi.android

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.core.app.NotificationCompat
import com.navi.android.bubble.BubbleController
import com.navi.android.bubble.BubblePolicy
import com.navi.android.bubble.BubbleWindow
import com.navi.android.bubble.MainTimer
import com.navi.android.bubble.PresenceReporter
import com.navi.android.core.Event
import com.navi.android.core.Presence
import com.navi.android.core.RemarkAction
import com.navi.android.core.LinkState
import com.navi.android.fairy.FairyWindow
import com.navi.android.overlay.FairyController

/** Foreground service that keeps the fairy on screen and feeds her core's events and link state. */
class NaviService : Service() {
    private lateinit var window: FairyWindow
    private lateinit var controller: FairyController
    private lateinit var app: NaviApp
    private lateinit var bubbleWindow: BubbleWindow
    private lateinit var bubble: BubbleController
    private lateinit var presence: PresenceReporter
    private val onEvent: (Event) -> Unit = { e ->
        window.event(e.eventJson)
        if (e.type == "emotion") org.json.JSONObject(e.eventJson).optJSONObject("tint")?.let {
            bubbleWindow.setTint(it.optInt("r"), it.optInt("g"), it.optInt("b"))
        }
        BubblePolicy.forEvent(e)?.let { spec -> Handler(Looper.getMainLooper()).post { bubble.show(spec) } }
    }
    private val onState: (LinkState, String?) -> Unit = { s, _ -> window.linkState(s) }

    private val screen = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            controller.screenOn(intent.action == Intent.ACTION_SCREEN_ON)
        }
    }

    override fun onCreate() {
        super.onCreate()
        app = application as NaviApp
        window = FairyWindow(this)
        controller = FairyController(app, window)
        bubbleWindow = BubbleWindow(this)
        val timer = MainTimer()
        bubble = BubbleController(bubbleWindow, timer) { action, id -> app.send(RemarkAction(action, id)) }
        bubbleWindow.onPress = bubble::press
        presence = PresenceReporter(timer, bubbleWindow::inUse) { app.send(Presence(true)) }
        val channel = NotificationChannel(CHANNEL, getString(R.string.notification_channel), NotificationManager.IMPORTANCE_LOW)
        getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        startForeground(1, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        registerReceiver(screen, IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_ON); addAction(Intent.ACTION_SCREEN_OFF)
        })
        controller.start()
        app.onEvent(onEvent)
        app.onRemark { r -> Handler(Looper.getMainLooper()).post { bubble.show(BubblePolicy.forRemark(r)) } }
        app.onFairyPosition { bubbleWindow.follow(it, window.sizePx.toFloat()) }
        presence.start()
        app.onLinkState(onState)
        window.linkState(app.linkState)
        app.connect()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int) = START_STICKY

    override fun onDestroy() {
        unregisterReceiver(screen)
        presence.stop()
        bubble.end()
        app.disconnect()
        controller.stop()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun notification(): Notification =
        NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.star_on)
            .setContentTitle(getString(R.string.notification_title))
            .setOngoing(true)
            .build()

    private companion object { const val CHANNEL = "navi" }
}
