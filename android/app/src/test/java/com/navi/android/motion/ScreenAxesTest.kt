package com.navi.android.motion

import org.junit.Assert.assertArrayEquals
import org.junit.Test

class ScreenAxesTest {
    // Held upright in front of you, the picture's top is "up" in every orientation.
    @Test fun uprightReadsUpTheScreenInEveryOrientation() {
        val up = floatArrayOf(0f, 1f, 0f)
        assertArrayEquals(up, ScreenAxes.toScreen(0, 0f, 1f, 0f), 1e-6f)
        // Landscape, turned anticlockwise: gravity's reading points along the phone's +x.
        assertArrayEquals(up, ScreenAxes.toScreen(1, 1f, 0f, 0f), 1e-6f)
        assertArrayEquals(up, ScreenAxes.toScreen(2, 0f, -1f, 0f), 1e-6f)
        // Landscape, turned clockwise: along the phone's -x.
        assertArrayEquals(up, ScreenAxes.toScreen(3, -1f, 0f, 0f), 1e-6f)
    }

    @Test fun faceUpAndFaceDownAreTheSameInEveryOrientation() {
        for (r in 0..3) assertArrayEquals(floatArrayOf(0f, 0f, -1f), ScreenAxes.toScreen(r, 0f, 0f, -1f), 1e-6f)
    }
}
