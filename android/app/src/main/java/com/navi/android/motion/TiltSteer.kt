package com.navi.android.motion

import com.navi.android.overlay.Vec
import kotlin.math.exp
import kotlin.math.hypot
import kotlin.math.min

/**
 * Tilt steers her like a marble on the screen: tip the phone away from how you were holding it and
 * she rolls downhill, faster the further you tip. How you hold it settles in as the new level over
 * a few seconds, so lying down or leaning back never sends her off on her own.
 *
 * Fed the gravity direction as a unit vector in the screen's axes (see [ScreenAxes]); returns her
 * velocity in screen pixels per second (x right, y down). Pure Kotlin.
 */
class TiltSteer(private val maxSpeedPx: Float) {
    private var level: FloatArray? = null
    private var last = 0L
    private var since = 0L

    fun sample(gx: Float, gy: Float, gz: Float, at: Long): Vec {
        val l = level ?: floatArrayOf(gx, gy, gz).also { level = it; last = at; since = at }
        val dt = (at - last).coerceIn(0L, 200L)
        last = at
        if (at - since < WARM_MS) {
            // Just woken (start, screen on, a summon): the hand is still settling, so whatever it
            // settles to is level, and nothing rolls her yet.
            l[0] = gx; l[1] = gy; l[2] = gz
            return STILL
        }
        // Downhill on the screen: gravity's reading points up, so she rolls against it.
        val dx = -(gx - l[0])
        val dy = gy - l[1]
        val tip = hypot(dx, dy)
        val k = 1f - exp(-dt / LEVEL_MS).toFloat()
        if (tip > SNAP || gz < FACE_DOWN_Z) {
            // A flip or a summon, not steering: take the new hold as level at once.
            l[0] = gx; l[1] = gy; l[2] = gz
            return STILL
        }
        l[0] += (gx - l[0]) * k; l[1] += (gy - l[1]) * k; l[2] += (gz - l[2]) * k
        if (tip <= DEAD) return STILL
        val speed = maxSpeedPx * min(1f, (tip - DEAD) / (FULL - DEAD))
        return Vec(dx / tip * speed, dy / tip * speed)
    }

    /** Forget the level; the next sample becomes it. */
    fun reset() { level = null }

    companion object {
        private val STILL = Vec(0f, 0f)
        /** ~3.5°: a hand's tremor does not move her. */
        const val DEAD = 0.06f
        /** ~20°: full speed. */
        const val FULL = 0.35f
        /** Over ~55° at once is a flip, not a tilt. */
        const val SNAP = 0.8f
        const val FACE_DOWN_Z = -0.5f
        const val LEVEL_MS = 2500.0
        const val WARM_MS = 700L
    }
}
