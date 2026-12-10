package com.navi.android

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.res.Configuration
import android.app.PendingIntent
import android.content.pm.ServiceInfo
import android.os.Handler
import com.navi.android.safety.DenyListActivity
import android.os.IBinder
import android.os.Looper
import androidx.core.app.NotificationCompat
import com.navi.android.bubble.BubbleController
import com.navi.android.bubble.BubblePolicy
import com.navi.android.bubble.BubbleWindow
import com.navi.android.bubble.MainTimer
import com.navi.android.bubble.PresenceReporter
import com.navi.android.chat.ChatPanel
import com.navi.android.core.Event
import com.navi.android.core.Presence
import com.navi.android.core.RemarkAction
import com.navi.android.core.LinkState
import com.navi.android.fairy.FairyWindow
import com.navi.android.motion.PhoneMotion
import com.navi.android.overlay.FairyController

/** Foreground service that keeps the fairy on screen and feeds her core's events and link state. */
class NaviService : Service() {
    private lateinit var window: FairyWindow
    private lateinit var controller: FairyController
    private lateinit var app: NaviApp
    private lateinit var chat: ChatPanel
    private lateinit var bubbleWindow: BubbleWindow
    private lateinit var bubble: BubbleController
    private lateinit var presence: PresenceReporter
    private lateinit var motion: PhoneMotion
    private val onEvent: (Event) -> Unit = { e ->
        window.event(e.eventJson)
        if (e.type == "emotion") org.json.JSONObject(e.eventJson).optJSONObject("tint")?.let {
            bubbleWindow.setTint(it.optInt("r"), it.optInt("g"), it.optInt("b"))
        }
        BubblePolicy.forEvent(e)?.let { spec -> Handler(Looper.getMainLooper()).post { bubble.show(spec) } }
    }
    private val onState: (LinkState, String?) -> Unit = { s, _ -> window.linkState(s) }
    private val onRemark: (com.navi.android.core.Remark) -> Unit = { r ->
        Handler(Looper.getMainLooper()).post { bubble.show(BubblePolicy.forRemark(r)) }
    }
    private val onPosition: (com.navi.android.overlay.Vec) -> Unit = { bubbleWindow.follow(it, window.sizePx.toFloat()) }

    private val screen = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val on = intent.action == Intent.ACTION_SCREEN_ON
            controller.screenOn(on)
            if (on) motion.start() else motion.stop()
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
        app.sight.onChanged { refreshNotification() }
        startForeground(1, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        registerReceiver(screen, IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_ON); addAction(Intent.ACTION_SCREEN_OFF)
        })
        controller.start()
        motion = PhoneMotion(this, window.screenSize().first * STEER_SCREENS_PER_S, onSummon = app::publishSummon, onSteer = app::steer)
        motion.rotation = rotation()
        motion.start()
        chat = ChatPanel(this, app).also { it.start() }
        app.onEvent(onEvent)
        app.onRemark(onRemark)
        app.onFairyPosition(onPosition)
        presence.start()
        app.onLinkState(onState)
        window.linkState(app.linkState)
        app.connect()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        motion.rotation = rotation()
        controller.resize()
    }

    @Suppress("DEPRECATION")
    private fun rotation() = (getSystemService(WINDOW_SERVICE) as android.view.WindowManager).defaultDisplay.rotation

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val sight = app.sight
        when (intent?.action) {
            ACTION_TOGGLE_SIGHT -> sight.sightOn = !sight.sightOn
            ACTION_PAUSE -> sight.pause()
            ACTION_RESUME -> sight.resume()
            ACTION_QUIT -> { stopForeground(STOP_FOREGROUND_REMOVE); stopSelf(); return START_NOT_STICKY }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        unregisterReceiver(screen)
        motion.stop()
        app.removeEventListener(onEvent)
        app.removeLinkListener(onState)
        app.removeRemarkListener(onRemark)
        app.removePositionListener(onPosition)
        presence.stop()
        bubble.end()
        app.disconnect()
        chat.stop()
        controller.stop()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun refreshNotification() =
        getSystemService(NotificationManager::class.java).notify(1, notification())

    private fun action(name: String, label: Int, request: Int) = NotificationCompat.Action(
        0, getString(label),
        PendingIntent.getService(
            this, request, Intent(this, NaviService::class.java).setAction(name),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        ),
    )

    private fun notification(): Notification {
        val sight = app.sight
        val builder = NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.star_on)
            .setContentTitle(getString(R.string.notification_title))
            .setOngoing(true)
        if (sight.paused) {
            builder.setContentText(getString(R.string.paused_text))
                .addAction(action(ACTION_RESUME, R.string.resume_action, 3))
        } else {
            builder.setContentText(getString(if (sight.sightOn) R.string.sight_on else R.string.sight_off))
                .addAction(action(ACTION_TOGGLE_SIGHT, if (sight.sightOn) R.string.sight_action_turn_off else R.string.sight_action_turn_on, 1))
                .addAction(action(ACTION_PAUSE, R.string.pause_action, 2))
        }
        val editor = PendingIntent.getActivity(
            this, 4, Intent(this, DenyListActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        // Android shows three buttons at most, so Quit takes the last one and a tap opens the deny list.
        return builder.setContentIntent(editor).addAction(action(ACTION_QUIT, R.string.quit_action, 5)).build()
    }

    companion object {
        private const val CHANNEL = "navi"
        /** Full tilt rolls her across the screen's width in under a second. */
        private const val STEER_SCREENS_PER_S = 1.2f
        const val ACTION_QUIT = "com.navi.android.QUIT"
        private const val ACTION_TOGGLE_SIGHT = "com.navi.android.TOGGLE_SIGHT"
        private const val ACTION_PAUSE = "com.navi.android.PAUSE"
        private const val ACTION_RESUME = "com.navi.android.RESUME"
    }
}
