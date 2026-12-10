package com.navi.android.setup

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.Settings as AndroidSettings
import android.text.InputType
import android.view.Gravity
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import com.navi.android.NaviService
import com.navi.android.R
import com.navi.android.motion.MotionLog
import com.navi.android.settings.SettingsActivity

/** Her app: her Settings, the core address and token, the two permissions the fairy needs, and where she is quit. */
class SetupActivity : Activity() {
    private lateinit var settings: Settings
    private lateinit var address: EditText
    private lateinit var token: EditText

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        settings = Settings(this)
        val pad = (24 * resources.displayMetrics.density).toInt()
        address = EditText(this).apply {
            hint = getString(R.string.setup_address_hint)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            setText(settings.address)
        }
        token = EditText(this).apply {
            hint = getString(R.string.setup_token_hint)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            setText(settings.token)
        }
        val save = Button(this).apply {
            text = getString(R.string.setup_save)
            setOnClickListener { saveAndStart() }
        }
        val quit = Button(this).apply {
            text = getString(R.string.setup_quit)
            setOnClickListener {
                stopService(Intent(this@SetupActivity, NaviService::class.java))
                finishAndRemoveTask()
            }
        }
        setContentView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(pad, pad, pad, pad)
            // Her Settings first: the same pages as the Mac's menu bar, once she is set up.
            if (settings.configured) addView(Button(context).apply {
                text = getString(R.string.settings_open)
                setOnClickListener { startActivity(Intent(this@SetupActivity, SettingsActivity::class.java)) }
            })
            addView(TextView(context).apply { text = getString(R.string.setup_title); textSize = 22f })
            addView(address); addView(token); addView(save); addView(quit)
            addView(Button(context).apply {
                text = getString(R.string.setup_share_motion_log)
                setOnClickListener { shareMotionLog() }
            })
        })
        requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS, Manifest.permission.RECORD_AUDIO), 1)
    }

    private fun saveAndStart() {
        val a = address.text.toString().trim()
        val t = token.text.toString().trim()
        when {
            a.isEmpty() -> return toast(R.string.setup_need_address)
            t.isEmpty() -> return toast(R.string.setup_need_token)
            !AndroidSettings.canDrawOverlays(this) -> {
                toast(R.string.setup_need_overlay)
                startActivity(Intent(AndroidSettings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
                return
            }
        }
        settings.address = a
        settings.token = t
        startForegroundService(Intent(this, NaviService::class.java))
        finish()
    }

    /** motion.log through the share sheet, newest readings last, so the summon can be tuned. */
    private fun shareMotionLog() {
        val text = MotionLog.of(this).read().takeLast(SHARE_CHARS)
        if (text.isEmpty()) return toast(R.string.setup_motion_log_empty)
        startActivity(Intent.createChooser(
            Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text),
            getString(R.string.setup_share_motion_log),
        ))
    }

    private fun toast(res: Int) = Toast.makeText(this, res, Toast.LENGTH_LONG).show()

    private companion object { const val SHARE_CHARS = 60_000 }
}
