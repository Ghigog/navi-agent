package com.navi.android.motion

import com.navi.android.motion.SummonGesture.Outcome
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SummonGestureTest {
    private val g = SummonGesture()
    private var now = 0L
    private val outcomes = mutableListOf<Outcome>()

    /** Hold a gravity direction (y, z; x is 0) for `ms`, sampled every 20ms. */
    private fun hold(gy: Float, gz: Float, ms: Long) {
        repeat((ms / 20).toInt()) { now += 20; outcomes += g.sample(0f, gy, gz, now) }
    }
    private fun summons() = outcomes.count { it is Outcome.Summon }
    private fun upright(ms: Long) = hold(0.8f, 0.6f, ms)
    private fun faceDown(ms: Long) = hold(0.2f, -0.95f, ms)

    @Test fun raisedScreenDownAndBroughtBackSummons() {
        upright(500); faceDown(400); upright(100)
        assertEquals(1, summons())
    }

    @Test fun aPhoneAlreadyFaceDownNeverSummonsWhenPickedUp() {
        faceDown(1000); upright(500)
        assertEquals(0, summons())
    }

    @Test fun putDownFaceDownForAWhileIsNotASummon() {
        upright(500); faceDown(3000); upright(500)
        assertEquals(0, summons())
        assertTrue(outcomes.any { it is Outcome.Miss })
    }

    @Test fun aFlickThroughFaceDownIsTooShort() {
        upright(500); faceDown(40); upright(100)
        assertEquals(0, summons())
    }

    @Test fun oneSummonPerGestureThenItCanHappenAgainAfterTheCooldown() {
        upright(500); faceDown(400); upright(100); faceDown(400); upright(100)
        assertEquals(1, summons())
        upright(2000); faceDown(400); upright(100)
        assertEquals(2, summons())
    }

    @Test fun holdingItFlatOrUprightNeverSummons() {
        upright(5000); hold(0f, 1f, 5000); hold(1f, 0f, 5000)
        assertEquals(0, summons())
    }
}
