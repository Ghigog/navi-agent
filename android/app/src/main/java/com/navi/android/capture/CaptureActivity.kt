package com.navi.android.capture

import android.app.Activity
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.os.Bundle

/** Translucent: shows only the system's consent dialog, then hands the grant to [CaptureService]. */
class CaptureActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState != null) return
        val manager = getSystemService(MediaProjectionManager::class.java)
        startActivityForResult(manager.createScreenCaptureIntent(), REQUEST)
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode == REQUEST) {
            if (resultCode == RESULT_OK && data != null) {
                startForegroundService(Intent(this, CaptureService::class.java).putExtra(CaptureService.CODE, resultCode).putExtra(CaptureService.DATA, data))
            } else {
                CaptureBroker.complete(GrabResult.Declined)
            }
        }
        finish()
    }

    override fun onDestroy() {
        if (isFinishing.not()) CaptureBroker.complete(GrabResult.Declined)
        super.onDestroy()
    }

    private companion object { const val REQUEST = 1 }
}
