package com.navi.android.sight

import com.navi.android.core.Activity
import com.navi.android.core.SurfaceFrame
import com.navi.android.core.ToolOutcome
import com.navi.android.overlay.Box
import com.navi.android.safety.PolicyStore
import com.navi.android.safety.SightPolicy
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class SightObserverTest {
    private class MemStore : PolicyStore {
        val m = HashMap<String, Any>()
        override fun getBoolean(key: String, default: Boolean) = m[key] as? Boolean ?: default
        override fun putBoolean(key: String, value: Boolean) { m[key] = value }
        @Suppress("UNCHECKED_CAST")
        override fun getStrings(key: String) = m[key] as? Set<String> ?: emptySet()
        override fun putStrings(key: String, value: Set<String>) { m[key] = value }
    }

    private class Fake(
        override val className: String?,
        override val text: String? = null,
        override val description: String? = null,
        override val isPassword: Boolean = false,
        override val isClickable: Boolean = false,
        override val children: List<SourceNode> = emptyList(),
    ) : SourceNode {
        override val isEnabled = true
        override val isFocused = false
        override val bounds = Box(0f, 10f, 100f, 50f)
    }

    private val bank = "com.chase.sig.android"
    private val policy = SightPolicy(MemStore(), setOf(bank))
    private val sent = ArrayList<SurfaceFrame>()
    private val observer = SightObserver(policy, { sent += it }, debounceMs = 3_000)

    private fun login() = Fake(
        "android.widget.LinearLayout",
        children = listOf(
            Fake("android.widget.TextView", text = "Sign in"),
            Fake("android.widget.EditText", text = "ada@example.com", description = "Email"),
            Fake("android.widget.EditText", text = "hunter2", description = "Password", isPassword = true),
            Fake("android.widget.Button", text = "Log in"),
        ),
    )

    private fun tree(o: ToolOutcome): JSONObject {
        o as ToolOutcome.Ok
        val s = o.data as String
        return JSONObject(s.substringAfter("as JSON: "))
    }

    @Test fun loginFormPasswordIsSecureWithNoText() {
        val kids = tree(observer.observeUi(login(), "com.example.app")).getJSONArray("children")
        assertEquals("text", kids.getJSONObject(0).getString("role"))
        assertEquals("textField", kids.getJSONObject(1).getString("role"))
        assertEquals("ada@example.com", kids.getJSONObject(1).getString("value"))
        val pw = kids.getJSONObject(2)
        assertEquals("secureField", pw.getString("role"))
        assertTrue(pw.getBoolean("secure"))
        assertTrue(pw.isNull("title")); assertTrue(pw.isNull("value"))
        assertFalse(pw.toString().contains("hunter2"))
        assertEquals("button", kids.getJSONObject(3).getString("role"))
    }

    @Test fun handlesAreStableAcrossObservations() {
        val root = login()
        val a = tree(observer.observeUi(root, "com.example.app"))
        val b = tree(observer.observeUi(root, "com.example.app"))
        assertEquals(a.getString("handle"), b.getString("handle"))
        assertNotEquals(a.getString("handle"), a.getJSONArray("children").getJSONObject(0).getString("handle"))
    }

    @Test fun deniedAppFailsPlainlyAndSendsNoActivity() {
        assertTrue(observer.observeUi(login(), bank) is ToolOutcome.Failed)
        observer.onForeground(AppInfo("com.example.app", "Example"), 0)
        observer.onForeground(AppInfo(bank, "Chase"), 1_000)
        observer.tick(10_000)
        assertTrue(sent.isEmpty())
    }

    @Test fun pausedSightFailsAndSendsNothing() {
        observer.onForeground(AppInfo("com.example.app", "Example"), 0)
        policy.pause()
        assertTrue(observer.observeUi(login(), "com.example.app") is ToolOutcome.Failed)
        observer.onForeground(AppInfo("com.other", "Other"), 1_000)
        observer.tick(9_000)
        assertTrue(sent.isEmpty())
    }

    @Test fun actOnUiAlwaysRefuses() {
        assertTrue(observer.actOnUi() is ToolOutcome.Failed)
    }

    @Test fun rapidSwitchingSendsNothingUntilOneHolds() {
        val a = AppInfo("a", "A"); val b = AppInfo("b", "B")
        observer.onForeground(a, 0)
        observer.onForeground(b, 500); observer.onForeground(a, 1_000)
        observer.onForeground(b, 1_500); observer.onForeground(a, 2_000)
        observer.onForeground(b, 2_500)
        assertTrue(sent.isEmpty())
        assertTrue(observer.tick(5_499)); assertTrue(sent.isEmpty())
        assertFalse(observer.tick(5_500))
        assertEquals(listOf<SurfaceFrame>(Activity("b", "B", 5_500)), sent)
    }
}
