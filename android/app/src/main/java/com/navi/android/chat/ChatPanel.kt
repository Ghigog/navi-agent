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

/**
 * The compact chat: chat.html in a WebView on its own overlay window, bottom of the screen at
 * phone width. The window exists from the first tap but is not touchable and not focusable until
 * open; opening makes it focusable so the keyboard works, with SOFT_INPUT_ADJUST_RESIZE so the
 * keyboard pushes the panel and not the app beneath. All logic lives in [ChatState] and
 * [ChatBridge]; she answers nothing here, every reply is core's.
 */
class ChatPanel(private val context: Context, private val app: NaviApp) {
    private val windowManager = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    private val main = Handler(Looper.getMainLooper())
    private val state = ChatState()
    private val bridge = ChatBridge(
        send = { app.send(it) },
        deliver = { json -> call("event", FairyWindow.jsString(json)) },
        hide = { main.post { close() } },
    )
    private var web: WebView? = null
    private var params: WindowManager.LayoutParams? = null
    private var fairy = Vec(0f, 0f)
    private val onEvent: (Event) -> Unit = { bridge.onEvent(it) }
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
        // Ease her aside if the panel would sit on her; null releases her when it closes.
        val panel = frame()
        app.avoid(if (fairyClearOf(panel, fairy, app.fairySizePx.toFloat())) null else panel)
    }

    private fun close() {
        state.close()
        val view = web ?: return
        val lp = params ?: return
        view.clearFocus()
        lp.flags = CLOSED_FLAGS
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
            if (json.contains("\"ready\"")) main.post { link(state.link) }
        }
    }

    private fun call(method: String, arg: String) = main.post {
        web?.evaluateJavascript("window.naviChatHost && window.naviChatHost.$method($arg)", null)
    }

    private companion object {
        const val CLOSED_FLAGS = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
            WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS
        const val OPEN_FLAGS = WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS
    }
}
