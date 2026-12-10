package com.navi.android.motion

import android.content.Context
import android.util.Log
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * motion.log in the app's files: the sensor readings around every summon and near miss, so the
 * thresholds in [SummonGesture] can be tuned. Also in logcat under `NaviMotion`. Kept under
 * [MAX_BYTES] by dropping the older half.
 */
class MotionLog(context: Context) {
    val file = File(context.filesDir, "motion.log")
    private val stamp = SimpleDateFormat("yyyy-MM-dd HH:mm:ss.SSS", Locale.US)

    @Synchronized fun write(line: String) {
        Log.i(TAG, line)
        runCatching {
            if (file.length() > MAX_BYTES) file.writeText(file.readText().takeLast((MAX_BYTES / 2).toInt()))
            file.appendText("${stamp.format(Date())} $line\n")
        }
    }

    @Synchronized fun read(): String = runCatching { file.readText() }.getOrDefault("")

    companion object {
        const val TAG = "NaviMotion"
        const val MAX_BYTES = 256 * 1024L
        fun of(context: Context) = MotionLog(context.applicationContext)
    }
}
