package com.navi.android.capture

import com.navi.android.core.Call
import com.navi.android.core.ToolOutcome
import com.navi.android.safety.PolicyStore
import com.navi.android.safety.SightPolicy
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ScreenCaptureTest {
    private class MemStore : PolicyStore {
        val m = HashMap<String, Any>()
        override fun getBoolean(key: String, default: Boolean) = m[key] as? Boolean ?: default
        override fun putBoolean(key: String, value: Boolean) { m[key] = value }
        @Suppress("UNCHECKED_CAST")
        override fun getStrings(key: String) = m[key] as? Set<String> ?: emptySet()
        override fun putStrings(key: String, value: Set<String>) { m[key] = value }
    }

    private class FakeGrabber(private val result: GrabResult) : ScreenGrabber {
        var asked = 0
        var lastTimeout = 0L
        override fun grab(timeoutMs: Long): GrabResult { asked++; lastTimeout = timeoutMs; return result }
    }

    private val bank = "com.chase.sig.android"
    private val policy = SightPolicy(MemStore(), setOf(bank))
    private var front: String? = "com.example.app"
    private val frame = GrabResult.Frame("QUJD", 1080, 2400)

    private fun call(tool: String = "look_at_screen", deadline: Long = 15_000) =
        Call("c1", tool, null, "screen", null, deadline)

    private fun capture(g: ScreenGrabber) = ScreenCapture(policy, { front }, g)

    @Test fun ordinaryAppAsksOnceAndReturnsTheImage() {
        val g = FakeGrabber(frame)
        val o = capture(g).lookAtScreen(call()) as ToolOutcome.Ok
        assertEquals(1, g.asked)
        val d = o.data as JSONObject
        assertEquals("QUJD", d.getString("imageBase64"))
        assertTrue(d.getString("content").contains("1080×2400"))
    }

    @Test fun deadlineLeavesRoomToAnswer() {
        val g = FakeGrabber(frame)
        capture(g).lookAtScreen(call(deadline = 15_000))
        assertTrue(g.lastTimeout in 1 until 15_000)
    }

    @Test fun deniedAppFailsWithoutAsking() {
        front = bank
        val g = FakeGrabber(frame)
        val o = capture(g).lookAtScreen(call())
        assertTrue(o is ToolOutcome.Failed)
        assertEquals(0, g.asked)
    }

    @Test fun unknownForegroundFailsWithoutAsking() {
        front = null
        val g = FakeGrabber(frame)
        assertTrue(capture(g).lookAtScreen(call()) is ToolOutcome.Failed)
        assertEquals(0, g.asked)
    }

    @Test fun pausedOrOffSightFailsWithoutAsking() {
        val g = FakeGrabber(frame)
        policy.pause()
        assertTrue(capture(g).lookAtScreen(call()) is ToolOutcome.Failed)
        policy.resume(); policy.sightOn = false
        assertTrue(capture(g).lookAtScreen(call()) is ToolOutcome.Failed)
        assertEquals(0, g.asked)
    }

    @Test fun declinedConsentSaysSo() {
        val o = capture(FakeGrabber(GrabResult.Declined)).lookAtScreen(call()) as ToolOutcome.Failed
        assertEquals("the owner declined the screenshot", o.reason)
    }

    @Test fun timeoutAndErrorsFailPlainly() {
        val t = capture(FakeGrabber(GrabResult.Failed("the screenshot took too long"))).lookAtScreen(call()) as ToolOutcome.Failed
        assertEquals("the screenshot took too long", t.reason)
    }

    @Test fun lookNearCursorRefusesWithoutAsking() {
        val g = FakeGrabber(frame)
        val o = capture(g).lookNearCursor() as ToolOutcome.Failed
        assertTrue(o.reason.contains("cursor"))
        assertEquals(0, g.asked)
    }

    @Test fun nothingIsAskedUntilACallArrives() {
        val g = FakeGrabber(frame)
        capture(g)
        assertEquals(0, g.asked)
    }
}
