package com.navi.android.core

import org.junit.Assert.*
import org.junit.Test

class ToolHostTest {
    private fun call(tool: String, deadline: Long = 15000) = Call("c1", tool, null, "ui", null, deadline)

    @Test fun unregisteredToolGetsAPlainFailure() {
        val r = ToolHost().handle(call("teleport"))
        assertFalse(r.ok); assertEquals("c1", r.callId)
        assertTrue(r.reason!!.contains("teleport"))
    }

    @Test fun registeredToolRoutesToItsHandler() {
        val host = ToolHost()
        host.register("ui", "look") { ToolOutcome.Ok("tree") }
        val r = host.handle(call("look"))
        assertTrue(r.ok); assertEquals("tree", r.data)
    }

    @Test fun failuresAndExceptionsBecomeOkFalse() {
        val host = ToolHost()
        host.register("ui", "a") { ToolOutcome.Failed("denied") }
        host.register("ui", "b") { error("boom") }
        assertEquals("denied", host.handle(call("a")).reason)
        assertFalse(host.handle(call("b")).ok)
    }

    @Test fun capabilitiesAreRegisteredAndAllowed() {
        val host = ToolHost()
        host.register("ui", "look") { ToolOutcome.Ok() }
        host.register("screen", "shot") { ToolOutcome.Ok() }
        host.register("ui", "point") { ToolOutcome.Ok() }
        assertEquals(listOf("ui", "screen"), host.capabilities())
        val seen = mutableListOf<List<String>>()
        host.onCapabilitiesChanged { seen += it }
        host.setAllowed(setOf("ui"))
        assertEquals(listOf("ui"), host.capabilities())
        assertEquals(listOf(listOf("ui")), seen)
        assertFalse(host.handle(call("shot")).ok)
        host.setAllowed(null)
        assertEquals(listOf("ui", "screen"), host.capabilities())
    }

    @Test fun pastItsDeadlineGetsAFailure() {
        var t = 0L
        val host = ToolHost { t }
        host.register("ui", "slow") { t += 5000; ToolOutcome.Ok() }
        assertTrue(host.handle(call("slow", 6000)).ok)
        val late = host.handle(call("slow", 1000))
        assertFalse(late.ok); assertTrue(late.reason!!.contains("deadline"))
        assertFalse(host.handle(call("slow", 0)).ok)
    }
}
