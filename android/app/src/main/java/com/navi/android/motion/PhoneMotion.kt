package com.navi.android.motion

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import com.navi.android.overlay.Vec
import kotlin.math.sqrt

/**
 * The phone's gravity sensor, read only while the screen is on, feeding [SummonGesture] and
 * [TiltSteer]. Keeps the last few seconds of readings and writes them to [MotionLog] around every
 * summon and near miss. Callbacks run on the main thread.
 */
class PhoneMotion(
    context: Context,
    maxSpeedPx: Float,
    private val onSummon: () -> Unit,
    private val onSteer: (Vec) -> Unit,
) : SensorEventListener {
    private val sensors = context.getSystemService(Context.SENSOR_SERVICE) as SensorManager
    private val gravity: Sensor? = sensors.getDefaultSensor(Sensor.TYPE_GRAVITY)
        ?: sensors.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
    private val linear: Sensor? = sensors.getDefaultSensor(Sensor.TYPE_LINEAR_ACCELERATION)
    private val main = Handler(Looper.getMainLooper())
    private val log = MotionLog.of(context)
    private val summon = SummonGesture()
    private val steer = TiltSteer(maxSpeedPx)
    private val smooth = FloatArray(3)
    private var smoothed = false
    private var lin = FloatArray(3)
    private val history = ArrayDeque<String>()
    private var lastKept = 0L
    private var running = false

    /** `Display.getRotation()`, kept current by the service so readings follow the picture. */
    @Volatile var rotation = 0

    fun start() {
        if (running) return
        running = true
        smoothed = false
        steer.reset()
        gravity?.let { sensors.registerListener(this, it, SensorManager.SENSOR_DELAY_GAME, main) }
        linear?.let { sensors.registerListener(this, it, SensorManager.SENSOR_DELAY_GAME, main) }
        if (gravity == null) log.write("no gravity sensor: summon and tilt are off")
    }

    fun stop() {
        if (!running) return
        running = false
        sensors.unregisterListener(this)
        onSteer(Vec(0f, 0f))
    }

    override fun onSensorChanged(e: SensorEvent) {
        if (e.sensor.type == Sensor.TYPE_LINEAR_ACCELERATION) { lin = e.values.copyOf(3); return }
        val raw = e.values
        if (e.sensor.type == Sensor.TYPE_ACCELEROMETER) {
            // No fused gravity sensor: a low-pass of the accelerometer stands in for it.
            if (!smoothed) { raw.copyInto(smooth, 0, 0, 3); smoothed = true }
            for (i in 0..2) smooth[i] += (raw[i] - smooth[i]) * 0.15f
        } else raw.copyInto(smooth, 0, 0, 3)
        val n = sqrt(smooth[0] * smooth[0] + smooth[1] * smooth[1] + smooth[2] * smooth[2])
        if (n < 1f) return
        val (gx, gy, gz) = ScreenAxes.toScreen(rotation, smooth[0] / n, smooth[1] / n, smooth[2] / n)
        val at = SystemClock.uptimeMillis()
        keep(at, gx, gy, gz)
        when (val o = summon.sample(gx, gy, gz, at)) {
            is SummonGesture.Outcome.Summon -> { dump("summon, face down ${o.downMs}ms"); steer.reset(); onSummon() }
            is SummonGesture.Outcome.Miss -> dump("near miss: ${o.why}")
            SummonGesture.Outcome.None -> {}
        }
        onSteer(steer.sample(gx, gy, gz, at))
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}

    /** One line every ~50ms: time, gravity direction, and linear acceleration in m/s². */
    private fun keep(at: Long, gx: Float, gy: Float, gz: Float) {
        if (at - lastKept < KEEP_EVERY_MS) return
        lastKept = at
        history.addLast("  t=$at r=$rotation g=(${f(gx)}, ${f(gy)}, ${f(gz)}) lin=(${f(lin[0])}, ${f(lin[1])}, ${f(lin[2])})")
        while (history.size > HISTORY) history.removeFirst()
    }

    private fun dump(what: String) {
        val lines = history.joinToString("\n")
        log.write("$what\n$lines")
    }

    private fun f(v: Float) = String.format(java.util.Locale.US, "%.2f", v)

    private companion object {
        const val KEEP_EVERY_MS = 50L
        /** ~4s at one line per 50ms. */
        const val HISTORY = 80
    }
}
