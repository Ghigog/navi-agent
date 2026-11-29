package com.navi.android.overlay

import org.junit.Assert.assertEquals
import org.junit.Test

class FairyGesturesTest {
    private val log = mutableListOf<String>()
    private val g = FairyGestures(slop = 10f, listener = object : FairyGestures.Listener {
        override fun onTap() { log += "tap" }
        override fun onLongPress() { log += "long" }
        override fun onDragStart(x: Float, y: Float) { log += "start" }
        override fun onDrag(x: Float, y: Float) { log += "drag" }
        override fun onDragEnd() { log += "end" }
    })

    @Test fun liftWithinSlopBeforeLongPressIsOneTapAndNoDrag() {
        g.down(100f, 100f, 0); g.move(104f, 103f); g.up(200)
        assertEquals(listOf("tap"), log)
    }

    @Test fun movingPastSlopIsADragNotATap() {
        g.down(100f, 100f, 0); g.move(130f, 100f); g.move(150f, 100f); g.up(200)
        assertEquals(listOf("start", "drag", "drag", "end"), log)
    }

    @Test fun heldFiveHundredMillisWithoutMovingIsALongPressAndLiftingDoesNotTap() {
        g.down(0f, 0f, 0); g.longPressDue(499); g.longPressDue(500); g.up(600)
        assertEquals(listOf("long"), log)
    }

    @Test fun longPressTimerAfterADragStartedDoesNothing() {
        g.down(0f, 0f, 0); g.move(50f, 0f); g.longPressDue(500)
        assertEquals(listOf("start", "drag"), log)
    }
}
