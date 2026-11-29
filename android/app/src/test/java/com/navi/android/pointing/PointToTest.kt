package com.navi.android.pointing

import com.navi.android.core.Call
import com.navi.android.core.ToolOutcome
import com.navi.android.overlay.Box
import com.navi.android.overlay.Vec
import com.navi.android.safety.PolicyStore
import com.navi.android.safety.SightPolicy
import com.navi.android.sight.SourceNode
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class PointToTest {
    private class MemStore : PolicyStore {
        val m = HashMap<String, Any>()
        override fun getBoolean(key: String, default: Boolean) = m[key] as? Boolean ?: default
        override fun putBoolean(key: String, value: Boolean) { m[key] = value }
        @Suppress("UNCHECKED_CAST")
        override fun getStrings(key: String) = m[key] as? Set<String> ?: emptySet()
        override fun putStrings(key: String, value: Set<String>) { m[key] = value }
    }

    private class Fake(
        override val bounds: Box,
        override val className: String? = "android.widget.Button",
        override val isPassword: Boolean = false,
        override val children: List<SourceNode> = emptyList(),
    ) : SourceNode {
        override val text: String? = null
        override val description: String? = null
        override val isEnabled = true
        override val isFocused = false
        override val isClickable get() = children.isEmpty()
    }

    private val bank = "com.chase.sig.android"
    private val policy = SightPolicy(MemStore(), setOf(bank))
    private var pkg: String? = "com.example.app"
    private var root: SourceNode? = null
    private val flown = ArrayList<Vec>()
    private val arrows = ArrayList<Vec?>()
    private var clock = 0L

    // 1000x2000 px screen at density 2: 48dp = 96px. Grid (500, 500) is pixel (500, 1000).
    private val pointTo = PointTo(
        policy, { root?.let { it to pkg } }, 1000f, 2000f, 2f, 240f,
        { flown += it }, { arrows += it }, { clock },
    )

    private fun call(x: Any, y: Any) = Call("c", "point_to", JSONObject().put("x", x).put("y", y), "pointing", null, 5_000)

    @Test fun `grid becomes pixels and is clamped to the screen`() {
        assertEquals(Vec(500f, 1000f), pointTo.gridToPixels(500.0, 500.0))
        assertEquals(Vec(1000f, 0f), pointTo.gridToPixels(2000.0, -5.0))
    }

    @Test fun `snaps to the centre of a button 20dp away and reports ok`() {
        // centre (540, 1000): 40px = 20dp from the point
        root = Fake(Box(0f, 0f, 1000f, 2000f), "android.widget.FrameLayout", children = listOf(Fake(Box(440f, 960f, 640f, 1040f))))
        val r = pointTo.pointHandler.handle(call(500, 500))
        assertTrue(r is ToolOutcome.Ok)
        assertEquals(listOf(Vec(540f, 1000f)), flown)
    }

    @Test fun `flies to the raw point when nothing is within 48dp`() {
        root = Fake(Box(0f, 0f, 1000f, 2000f), "android.widget.FrameLayout", children = listOf(Fake(Box(700f, 960f, 900f, 1040f))))
        assertTrue(pointTo.pointHandler.handle(call(500, 500)) is ToolOutcome.Ok)
        assertEquals(listOf(Vec(500f, 1000f)), flown)
    }

    @Test fun `picks the nearest of several and never snaps to a password field`() {
        root = Fake(Box(0f, 0f, 1000f, 2000f), "android.widget.FrameLayout", children = listOf(
            Fake(Box(480f, 980f, 520f, 1020f), isPassword = true),
            Fake(Box(560f, 980f, 600f, 1020f)),
            Fake(Box(420f, 980f, 460f, 1020f)),
        ))
        pointTo.pointHandler.handle(call(500, 500))
        assertEquals(Vec(440f, 1000f), flown.single())
    }

    @Test fun `a denied app is never read and she flies to the raw point`() {
        pkg = bank
        root = object : SourceNode by Fake(Box(440f, 960f, 640f, 1040f)) {
            override val children: List<SourceNode> get() = throw AssertionError("tree was read")
            override val bounds: Box get() = throw AssertionError("tree was read")
        }
        assertTrue(pointTo.pointHandler.handle(call(500, 500)) is ToolOutcome.Ok)
        assertEquals(listOf(Vec(500f, 1000f)), flown)
    }

    @Test fun `bad arguments fail in plain words`() {
        assertTrue(pointTo.pointHandler.handle(call("left", 1)) is ToolOutcome.Failed)
        assertTrue(flown.isEmpty())
    }

    @Test fun `guide_through refuses with a reason`() {
        val r = pointTo.guideHandler.handle(call(1, 1))
        assertTrue((r as ToolOutcome.Failed).reason.isNotBlank())
    }

    @Test fun `the arrow aims along the flight and clears on arrival`() {
        pointTo.pointHandler.handle(call(500, 500)) // destination (500, 1000)
        pointTo.onFairyPosition(Vec(0f, 880f))      // centre (120, 1000): 380px = 190dp to the right
        assertEquals(Vec(190f, 0f), arrows.last())
        pointTo.onFairyPosition(Vec(380f, 880f))    // centre (500, 1000): arrived
        assertNull(arrows.last())
        val n = arrows.size
        pointTo.onFairyPosition(Vec(0f, 0f))        // no destination any more
        assertEquals(n, arrows.size)
    }
}
