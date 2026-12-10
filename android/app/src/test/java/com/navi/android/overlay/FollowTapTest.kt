package com.navi.android.overlay

import org.junit.Assert.assertEquals
import org.junit.Test

class FollowTapTest {
    @Test fun sitsJustAboveWhatWasTapped() {
        val p = FollowTap.beside(Box(100f, 1000f, 300f, 1100f), 1080f, 2400f, 300f)
        assertEquals(200f, p.x, 0.01f)
        assertEquals(1000f - 180f, p.y, 0.01f)
    }

    @Test fun goesBelowNearTheTopAndStaysOnScreen() {
        val p = FollowTap.beside(Box(0f, 20f, 40f, 80f), 1080f, 2400f, 300f)
        assertEquals(150f, p.x, 0.01f)
        assertEquals(80f + 180f, p.y, 0.01f)
    }
}
