package com.navi.android.motion

import com.navi.android.overlay.Vec
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.sin

class TiltSteerTest {
    private val s = TiltSteer(1000f)
    private var now = 0L

    /** Portrait, leaned back `back` degrees from upright, right edge dropped `right` degrees. */
    private fun at(back: Double, right: Double = 0.0, ms: Long = 20): Vec {
        val b = Math.toRadians(back); val r = Math.toRadians(right)
        var v = Vec(0f, 0f)
        repeat((ms / 20).toInt()) {
            now += 20
            v = s.sample((-sin(r) * cos(b)).toFloat(), (cos(r) * cos(b)).toFloat(), sin(b).toFloat(), now)
        }
        return v
    }

    @Test fun heldStillSheStaysPut() {
        val v = at(40.0, ms = 2000)
        assertEquals(0f, hypot(v.x, v.y), 0f)
    }

    @Test fun dropTheRightEdgeAndSheRollsRight() {
        at(40.0, ms = 1000)
        val v = at(40.0, right = 15.0)
        assertTrue(v.x > 300f)
        assertTrue(kotlin.math.abs(v.y) < v.x / 3)
    }

    @Test fun tipTheTopAwayAndSheRollsUp() {
        at(40.0, ms = 1000)
        val v = at(55.0)
        assertTrue(v.y < -200f)
    }

    @Test fun aSmallTremorDoesNotMoveHer() {
        at(40.0, ms = 1000)
        val v = at(41.5, right = 1.5)
        assertEquals(0f, hypot(v.x, v.y), 0f)
    }

    @Test fun aNewHoldSettlesInAsLevel() {
        at(40.0, ms = 1000)
        at(40.0, right = 15.0, ms = 15000)
        val v = at(40.0, right = 15.0)
        assertEquals(0f, hypot(v.x, v.y), 0f)
    }

    @Test fun speedIsCapped() {
        at(40.0, ms = 1000)
        val v = at(40.0, right = 45.0)
        assertTrue(hypot(v.x, v.y) <= 1000.5f)
    }
}
