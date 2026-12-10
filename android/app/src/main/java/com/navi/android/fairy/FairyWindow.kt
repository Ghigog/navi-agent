package com.navi.android.fairy

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.MotionEvent
import android.view.WindowManager
import android.webkit.WebView
import com.navi.android.core.LinkState

/**
 * The overlay: a WebView on a transparent, non-focusable application-overlay window wherever
 * [com.navi.android.overlay.FairyController] puts it. All drawing happens in assets/fairy/android-fairy.html; this class only
 * forwards events and link state to `window.naviAndroid`.
 */
class FairyWindow(val context: Context) {
    private val windowManager = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    private val main = Handler(Looper.getMainLooper())
    private var web: WebView? = null

    @SuppressLint("SetJavaScriptEnabled")
    val sizePx = (CANVAS_DP * context.resources.displayMetrics.density).toInt()
    private var params: WindowManager.LayoutParams? = null

    fun screenSize(): Pair<Int, Int> =
        android.util.DisplayMetrics().also { @Suppress("DEPRECATION") windowManager.defaultDisplay.getRealMetrics(it) }
            .let { it.widthPixels to it.heightPixels }

    /** Shown at (x, y) in screen pixels; `onTouch` gets her raw touches. */
    fun show(x: Int, y: Int, onTouch: (View, MotionEvent) -> Boolean) = main.post {
        if (web != null) return@post
        val view = WebView(context).apply {
            setOnTouchListener(onTouch)
            setBackgroundColor(Color.TRANSPARENT)
            settings.javaScriptEnabled = true
            loadUrl("file:///android_asset/fairy/android-fairy.html")
        }
        val lp = WindowManager.LayoutParams(
            sizePx, sizePx,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            this.x = x; this.y = y
        }
        windowManager.addView(view, lp)
        params = lp
        web = view
    }

    /** Moves the window; the controller calls this only on frames it draws. */
    fun moveTo(x: Int, y: Int, alpha: Float) {
        val v = web ?: return
        val lp = params ?: return
        lp.x = x; lp.y = y
        v.alpha = alpha
        windowManager.updateViewLayout(v, lp)
    }

    /** Keeps the page's idle throttle off while she moves (a null pointer only wakes the loop). */
    fun markActive() = pointer(null)

    /** The pointing arrow: where she is headed relative to her centre, in dp (CSS px), or null for none. */
    fun pointer(relative: com.navi.android.overlay.Vec?) =
        call("pointer", relative?.let { "{x:${it.x},y:${it.y}}" } ?: "null")

    fun hide() = main.post {
        web?.let { windowManager.removeView(it); it.destroy() }
        web = null
    }

    /** `eventJson` is core's wire event, passed through unchanged. */
    fun event(eventJson: String) = call("event", jsString(eventJson))
    fun linkState(state: LinkState) = call("linkState", jsString(state.wire))
    fun visible(visible: Boolean) {
        main.post { web?.visibility = if (visible) View.VISIBLE else View.INVISIBLE }
        call("visible", visible.toString())
    }

    private fun call(method: String, arg: String) = main.post {
        web?.evaluateJavascript("window.naviAndroid && window.naviAndroid.$method($arg)", null)
    }

    companion object {
        /** Her window, in dp; android-fairy.ts draws her at the same size, in its middle. */
        const val CANVAS_DP = 160

        /** A JS string literal: JSON-quoting is enough because we also escape the line separators JS rejects. */
        fun jsString(s: String): String = org.json.JSONObject.quote(s)
            .replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
    }
}
