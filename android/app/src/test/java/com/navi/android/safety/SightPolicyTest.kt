package com.navi.android.safety

import com.navi.android.core.ToolHost
import com.navi.android.core.ToolOutcome
import org.junit.Assert.*
import org.junit.Test

class SightPolicyTest {
    private class MemStore : PolicyStore {
        val m = HashMap<String, Any>()
        override fun getBoolean(key: String, default: Boolean) = m[key] as? Boolean ?: default
        override fun putBoolean(key: String, value: Boolean) { m[key] = value }
        @Suppress("UNCHECKED_CAST")
        override fun getStrings(key: String) = m[key] as? Set<String> ?: emptySet()
        override fun putStrings(key: String, value: Set<String>) { m[key] = value }
    }

    private val banks = setOf("com.chase.sig.android")
    private fun policy(store: PolicyStore = MemStore()) = SightPolicy(store, banks)

    @Test fun bankingDeniedOrdinaryAllowed() {
        val p = policy()
        assertFalse(p.canRead("com.chase.sig.android"))
        assertTrue(p.canRead("com.android.chrome"))
    }

    @Test fun sightOffDeniesEverything() {
        val p = policy(); p.sightOn = false
        assertFalse(p.canRead("com.android.chrome"))
    }

    @Test fun ownerAdditionsDenyAndCanBeRemoved() {
        val p = policy(); p.deny(" My.Bank ")
        assertFalse(p.canRead("my.bank"))
        p.allow("my.bank"); assertTrue(p.canRead("my.bank"))
        p.allow("com.chase.sig.android"); assertFalse(p.canRead("com.chase.sig.android"))
    }

    @Test fun pauseDeniesEverythingUntilResume() {
        val p = policy(); p.pause()
        assertFalse(p.canRead("com.android.chrome"))
        p.resume(); assertTrue(p.canRead("com.android.chrome"))
    }

    @Test fun pauseSticksEvenIfSwitchIsFlippedOn() {
        val p = policy(); p.pause(); p.sightOn = true
        assertFalse(p.canRead("com.android.chrome"))
    }

    @Test fun pauseAndAdditionsSurviveRestart() {
        val store = MemStore()
        policy(store).apply { pause(); deny("my.bank") }
        val again = policy(store)
        assertTrue(again.paused); assertFalse(again.canRead("com.android.chrome"))
        assertTrue("my.bank" in again.denied)
    }

    @Test fun passwordNodeBecomesSecureFieldWithNothingElse() {
        val r = policy().redactPassword(SightNode("textField", "hunter2", "hunter2", "Password", true))
        assertEquals("secureField", r.role)
        assertNull(r.text); assertNull(r.value); assertNull(r.description)
    }

    @Test fun ordinaryNodeUntouched() {
        val n = SightNode("button", "OK")
        assertSame(n, policy().redactPassword(n))
    }

    @Test fun nullPackageIsNotReadable() = assertFalse(policy().canRead(null))

    @Test fun capsDropUiAndScreenWhilePausedOrOff() {
        val p = policy(); val host = ToolHost()
        host.register("ui", "observe_ui") { ToolOutcome.Ok() }
        host.register("screen", "look_at_screen") { ToolOutcome.Ok() }
        host.register("pointing", "point_to") { ToolOutcome.Ok() }
        val seen = mutableListOf<List<String>>()
        SightCapabilities.bind(p, host)
        host.onCapabilitiesChanged { seen += it }
        p.pause()
        assertEquals(listOf("pointing"), seen.last())
        p.resume()
        assertEquals(listOf("ui", "screen", "pointing"), seen.last())
        p.sightOn = false
        assertEquals(listOf("pointing"), seen.last())
    }

    @Test fun pausedAtStartupStartsWithoutSightCaps() {
        val store = MemStore(); policy(store).pause()
        val host = ToolHost(); host.register("ui", "observe_ui") { ToolOutcome.Ok() }
        SightCapabilities.bind(policy(store), host)
        assertEquals(emptyList<String>(), host.capabilities())
    }
}
