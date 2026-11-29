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
import android.os.IBinder
import androidx.core.app.NotificationCompat
import com.navi.android.chat.ChatPanel
import com.navi.android.core.Event
import com.navi.android.core.LinkState
import com.navi.android.fairy.FairyWindow
import com.navi.android.overlay.FairyController

/** Foreground service that keeps the fairy on screen and feeds her core's events and link state. */
class NaviService : Service() {
    private lateinit var window: FairyWindow
    private lateinit var controller: FairyController
    private lateinit var app: NaviApp
    private lateinit var chat: ChatPanel
    private val onEvent: (Event) -> Unit = { window.event(it.eventJson) }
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
        val channel = NotificationChannel(CHANNEL, getString(R.string.notification_channel), NotificationManager.IMPORTANCE_LOW)
        getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        startForeground(1, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        registerReceiver(screen, IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_ON); addAction(Intent.ACTION_SCREEN_OFF)
        })
        controller.start()
        chat = ChatPanel(this, app).also { it.start() }
        app.onEvent(onEvent)
        app.onLinkState(onState)
        window.linkState(app.linkState)
        app.connect()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int) = START_STICKY

    override fun onDestroy() {
        unregisterReceiver(screen)
        app.disconnect()
        chat.stop()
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
