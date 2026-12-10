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
import android.view.inputmethod.InputMethodManager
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
 * phone width, where the keyboard never covers it. It opens on the summon (the phone raised screen
 * down and brought back, see [com.navi.android.motion.SummonGesture]). The window exists from the
 * first summon but is not touchable and not focusable until open. Open, it is focusable so the keyboard works, but never
 * touch-modal: a touch outside it goes to the app underneath and puts the pill away, and the
 * window is only as tall as the glass the page says is showing. All logic lives in [ChatState]
 * and [ChatBridge]; she answers nothing here, every reply is core's.
 */
class ChatPanel(private val context: Context, private val app: NaviApp) {
    private val windowManager = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    private val main = Handler(Looper.getMainLooper())
    private val keyboard = context.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
    private val state = ChatState()
    private val voice = PhoneVoice(
        context,
        onListening = { on -> call("listening", on.toString()) },
        onHeard = { text, final -> call("heard", "${FairyWindow.jsString(text)}, $final") },
    )
    private val bridge = ChatBridge(
        send = { app.send(it) },
        deliver = { json -> call("event", FairyWindow.jsString(json)) },
        hide = { main.post { close() } },
        listen = { on -> main.post { voice.listen(on) } },
        resize = { h -> main.post { fit(h) } },
        keyboard = { main.post { showKeyboard() } },
    )
    private var ready = false
    private var focusWhenReady = false
    private var web: WebView? = null
    private var params: WindowManager.LayoutParams? = null
    private var fairy = Vec(0f, 0f)
    // Her answers show as text. The phone's own voice is never hers, so nothing here speaks.
    private val onEvent: (Event) -> Unit = { e -> bridge.onEvent(e) }
    private val onLink: (LinkState, String?) -> Unit = { s, _ -> main.post { link(s) } }
    private val onFairy: (Vec) -> Unit = { fairy = it }
    private val onSummon: () -> Unit = { main.post { if (!state.isOpen) open() } }

    fun start() {
        app.onEvent(onEvent)
        app.onLinkState(onLink)
        app.onFairyPosition(onFairy)
        app.onSummon(onSummon)
        state.onLink(app.linkState)
    }

    fun stop() {
        app.removeEventListener(onEvent)
        app.removeLinkListener(onLink)
        app.removeSummonListener(onSummon)
        app.removePositionListener(onFairy)
        main.post {
            voice.release()
            web?.let { runCatching { windowManager.removeView(it) }; it.destroy() }
            web = null
        }
    }

    private fun open() {
        state.open()
        val view = web ?: create().also { web = it }
        val lp = params ?: return
        lp.flags = OPEN_FLAGS
        view.visibility = View.VISIBLE
        windowManager.updateViewLayout(view, lp)
        view.requestFocus()
        // The page opens the pill; on the first summon it is still loading, and opens it once ready.
        if (ready) { call("focus", ""); showKeyboard() } else focusWhenReady = true
        avoidPanel()
    }

    /**
     * A WebView will not raise the keyboard for a caret its page placed, so the panel asks for it.
     * The window only takes focus a frame or two after it turns focusable; until it has, wait.
     */
    private fun showKeyboard(tries: Int = 20) {
        val view = web ?: return
        if (!state.isOpen) return
        if (!view.hasWindowFocus() && tries > 0) {
            main.postDelayed({ showKeyboard(tries - 1) }, 25)
            return
        }
        view.requestFocus()
        keyboard.showSoftInput(view, 0)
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
        keyboard.hideSoftInputFromWindow(view.windowToken, 0)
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
                if (focusWhenReady && state.isOpen) { focusWhenReady = false; call("focus", ""); showKeyboard() }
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
