package com.navi.android.chat

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.os.Handler
import android.os.Looper
import android.util.DisplayMetrics
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import com.navi.android.NaviApp
import com.navi.android.core.Event
import com.navi.android.core.LinkState
import com.navi.android.fairy.FairyWindow
import com.navi.android.overlay.Box
import com.navi.android.overlay.Vec
import com.navi.android.voice.PhoneVoice

/**
 * The compact chat: chat.html in a WebView on its own overlay window, at the top of the screen at
 * phone width, where the keyboard never covers it. The window exists from the first tap but is not
 * touchable and not focusable until open. Open, it is focusable so the keyboard works, but never
 * touch-modal: a touch outside it goes to the app underneath and puts the pill away, and the
 * window is only as tall as the glass the page says is showing. All logic lives in [ChatState]
 * and [ChatBridge]; she answers nothing here, every reply is core's.
 */
class ChatPanel(private val context: Context, private val app: NaviApp) {
    private val windowManager = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    private val main = Handler(Looper.getMainLooper())
    private val state = ChatState()
    private val voice = PhoneVoice(
        context,
        onListening = { on -> call("listening", on.toString()) },
        onHeard = { text, final -> call("heard", "${FairyWindow.jsString(text)}, $final") },
    )
    private var spoken: String? = null
    private val bridge = ChatBridge(
        send = { app.send(it) },
        deliver = { json -> call("event", FairyWindow.jsString(json)) },
        hide = { main.post { close() } },
        listen = { on -> main.post { voice.listen(on) } },
        resize = { h -> main.post { fit(h) } },
        sent = { text -> main.post { spoken = if (voice.answerAloud) text else null; voice.answerAloud = false } },
    )
    private var ready = false
    private var focusWhenReady = false
    private var web: WebView? = null
    private var params: WindowManager.LayoutParams? = null
    private var fairy = Vec(0f, 0f)
    private val onEvent: (Event) -> Unit = { e ->
        bridge.onEvent(e)
        // Her answer to something said aloud is said aloud.
        if (e.type == "done") main.post {
            if (spoken != null) {
                spoken = null
                val json = org.json.JSONObject(e.eventJson)
                if (!json.optBoolean("cancelled")) voice.speak(json.optString("text"))
            }
        }
    }
    private val onLink: (LinkState, String?) -> Unit = { s, _ -> main.post { link(s) } }
    private val onFairy: (Vec) -> Unit = { fairy = it }

    fun start() {
        app.onEvent(onEvent)
        app.onLinkState(onLink)
        app.onFairyPosition(onFairy)
        app.onTap { main.post { toggle() } }
        state.onLink(app.linkState)
    }

    fun stop() {
        app.removeEventListener(onEvent)
        app.removeLinkListener(onLink)
        main.post {
            voice.release()
            web?.let { runCatching { windowManager.removeView(it) }; it.destroy() }
            web = null
        }
    }

    private fun toggle() = if (state.isOpen) close() else open()

    private fun open() {
        state.open()
        val view = web ?: create().also { web = it }
        val lp = params ?: return
        lp.flags = OPEN_FLAGS
        view.visibility = View.VISIBLE
        windowManager.updateViewLayout(view, lp)
        view.requestFocus()
        // The page opens the pill; on the first tap it is still loading, and opens it once ready.
        if (ready) call("focus", "") else focusWhenReady = true
        avoidPanel()
    }

    /** Ease her aside if the panel would sit on her. */
    private fun avoidPanel() {
        val lp = params ?: return
        val panel = Box(lp.x.toFloat(), lp.y.toFloat(), (lp.x + lp.width).toFloat(), (lp.y + lp.height).toFloat())
        app.avoid(if (fairyClearOf(panel, fairy, app.fairySizePx.toFloat())) null else panel)
    }

    /** The page says how tall its glass is (CSS px); the window shrinks or grows to just that. */
    private fun fit(cssHeight: Float) {
        val view = web ?: return
        val lp = params ?: return
        if (!state.isOpen || cssHeight <= 0f) return
        val max = frame().height.toInt()
        val h = (cssHeight * context.resources.displayMetrics.density).toInt().coerceIn(1, max)
        if (h == lp.height) return
        lp.height = h
        windowManager.updateViewLayout(view, lp)
        avoidPanel()
    }

    private fun close() {
        state.close()
        val view = web ?: return
        val lp = params ?: return
        view.clearFocus()
        voice.listen(false)
        focusWhenReady = false
        lp.flags = CLOSED_FLAGS
        lp.height = frame().height.toInt()
        view.visibility = View.GONE
        windowManager.updateViewLayout(view, lp)
        app.avoid(null)
    }

    private fun link(s: LinkState) {
        state.onLink(s)
        call("linkState", FairyWindow.jsString(s.wire))
    }

    private fun frame(): Box {
        val m = DisplayMetrics()
        @Suppress("DEPRECATION") windowManager.defaultDisplay.getRealMetrics(m)
        return panelFrame(m.widthPixels, m.heightPixels, m.density)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun create(): WebView {
        val box = frame()
        val view = object : WebView(context) {
            // Back closes the chat; an overlay window gets it only while focusable.
            override fun dispatchKeyEvent(event: KeyEvent): Boolean {
                if (event.keyCode == KeyEvent.KEYCODE_BACK) {
                    if (event.action == KeyEvent.ACTION_UP) close()
                    return true
                }
                return super.dispatchKeyEvent(event)
            }
        }.apply {
            // A touch anywhere else: the app underneath gets it, and the pill hears a click away.
            setOnTouchListener { _, e ->
                if (e.actionMasked == MotionEvent.ACTION_OUTSIDE) call("blur", "")
                false
            }
            setBackgroundColor(Color.TRANSPARENT)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.useWideViewPort = false
            addJavascriptInterface(Js(), "NaviChatBridge")
            loadUrl("file:///android_asset/chat/chat.html")
        }
        params = WindowManager.LayoutParams(
            box.width.toInt(), box.height.toInt(),
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            CLOSED_FLAGS,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = box.left.toInt(); y = box.top.toInt()
            softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
        }
        windowManager.addView(view, params)
        return view
    }

    private inner class Js {
        @JavascriptInterface
        fun post(json: String) {
            bridge.onMessage(json)
            // The page is up and listening: tell it whether she can be reached.
            if (json.contains("\"ready\"")) main.post {
                ready = true
                link(state.link)
                if (focusWhenReady && state.isOpen) { focusWhenReady = false; call("focus", "") }
            }
        }
    }

    private fun call(method: String, arg: String) = main.post {
        web?.evaluateJavascript("window.naviChatHost && window.naviChatHost.$method($arg)", null)
    }

    private companion object {
        const val CLOSED_FLAGS = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
            WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS
        const val OPEN_FLAGS = WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
            WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS
    }
}
