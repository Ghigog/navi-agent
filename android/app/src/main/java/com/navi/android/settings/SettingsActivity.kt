package com.navi.android.settings

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.graphics.Color
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebView
import com.navi.android.NaviApp

/**
 * Her Settings, the same pages as the Mac's menu bar opens: settings.html in a WebView, with every
 * read and change answered by the Mac through core (see [SettingsRelay]). Nothing is stored here.
 */
class SettingsActivity : Activity() {
    private var web: WebView? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val view = WebView(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            addJavascriptInterface(Js(), "NaviSettingsBridge")
            loadUrl("file:///android_asset/settings/settings.html")
        }
        web = view
        setContentView(view)
    }

    override fun onDestroy() {
        web?.destroy()
        web = null
        super.onDestroy()
    }

    private inner class Js {
        @JavascriptInterface
        fun post(json: String) {
            when (val m = SettingsRelay.parse(json)) {
                is SettingsRelay.Invoke -> (application as NaviApp).query(SettingsRelay.QUERY, SettingsRelay.queryArgs(m)) { r ->
                    val script = SettingsRelay.replyScript(m.id, r.ok, r.data, r.reason)
                    runOnUiThread { web?.evaluateJavascript(script, null) }
                }
                is SettingsRelay.Copy -> runOnUiThread {
                    getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("Navi", m.text))
                }
                SettingsRelay.Close -> runOnUiThread { finish() }
                null -> Unit
            }
        }
    }
}
