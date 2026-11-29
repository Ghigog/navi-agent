package com.navi.android.fairy

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.WindowManager
import android.webkit.WebView
import com.navi.android.core.LinkState

/**
 * The overlay: a WebView on a transparent, non-focusable application-overlay window at a fixed spot
 * on the right edge. All drawing happens in assets/fairy/android-fairy.html; this class only
 * forwards events and link state to `window.naviAndroid`.
 */
class FairyWindow(private val context: Context) {
    private val windowManager = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    private val main = Handler(Looper.getMainLooper())
    private var web: WebView? = null

    @SuppressLint("SetJavaScriptEnabled")
    fun show() = main.post {
        if (web != null) return@post
        val view = WebView(context).apply {
            setBackgroundColor(Color.TRANSPARENT)
            settings.javaScriptEnabled = true
            loadUrl("file:///android_asset/fairy/android-fairy.html")
        }
        val size = (CANVAS_DP * context.resources.displayMetrics.density).toInt()
        val params = WindowManager.LayoutParams(
            size, size,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.END or Gravity.CENTER_VERTICAL
        }
        windowManager.addView(view, params)
        web = view
    }

    fun hide() = main.post {
        web?.let { windowManager.removeView(it); it.destroy() }
        web = null
    }

    /** `eventJson` is core's wire event, passed through unchanged. */
    fun event(eventJson: String) = call("event", jsString(eventJson))
    fun linkState(state: LinkState) = call("linkState", jsString(state.wire))
    fun visible(visible: Boolean) = call("visible", visible.toString())

    private fun call(method: String, arg: String) = main.post {
        web?.evaluateJavascript("window.naviAndroid && window.naviAndroid.$method($arg)", null)
    }

    companion object {
        const val CANVAS_DP = 120

        /** A JS string literal: JSON-quoting is enough because we also escape the line separators JS rejects. */
        fun jsString(s: String): String = org.json.JSONObject.quote(s)
            .replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
    }
}
