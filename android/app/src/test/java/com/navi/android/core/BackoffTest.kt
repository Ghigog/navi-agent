package com.navi.android.core

import org.junit.Assert.assertEquals
import org.junit.Test

class BackoffTest {
    @Test fun doublesFromOneSecondToThirtyWithoutJitter() {
        assertEquals(listOf(1000L, 2000L, 4000L, 8000L, 16000L, 30000L, 30000L), (0..6).map { backoffDelay(it, 0.0) })
    }

    @Test fun jitterShavesAtMostAFifth() {
        assertEquals(800L, backoffDelay(0, 1.0))
        assertEquals(24000L, backoffDelay(9, 1.0))
    }

    @Test fun hugeAttemptCountsDoNotOverflow() {
        assertEquals(30000L, backoffDelay(500, 0.0))
    }
}
