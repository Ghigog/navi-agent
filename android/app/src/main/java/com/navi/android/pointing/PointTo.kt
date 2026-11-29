package com.navi.android.pointing

import com.navi.android.core.Call
import com.navi.android.core.ToolHandler
import com.navi.android.core.ToolOutcome
import com.navi.android.overlay.Vec
import com.navi.android.safety.SightPolicy
import com.navi.android.sight.SourceNode
import com.navi.android.sight.UiRole
import kotlin.math.hypot
import kotlin.math.roundToInt

/** The foreground window's root and package, or null when there is none to read. */
fun interface WindowSource {
    fun active(): Pair<SourceNode, String?>?
}

/**
 * `point_to`: the grid point of the shared schema (0..[GRID] on both axes) becomes screen pixels,
 * snaps to the centre of the nearest node of the current accessibility tree within [SNAP_DP], and
 * she flies there. A denied app, paused sight or no window means the tree is never read and she
 * flies to the raw point.
 *
 * The arrow is the desktop's: [onFairyPosition] feeds `naviAndroid.pointer` the destination
 * relative to her centre, in dp, so it fades by itself as the distance closes.
 */
class PointTo(
    private val policy: SightPolicy,
    private val windows: WindowSource,
    private val screenW: Float,
    private val screenH: Float,
    private val density: Float,
    private val fairySize: Float,
    private val flyTo: (Vec) -> Unit,
    private val showPointer: (Vec?) -> Unit,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private var destination: Vec? = null
    private var since = 0L

    val pointHandler = ToolHandler { call -> point(call) }

    /** There is no walk-through on the phone yet; saying so beats pretending. */
    val guideHandler = ToolHandler {
        ToolOutcome.Failed(GUIDE_REFUSAL)
    }

    fun gridToPixels(x: Double, y: Double) = Vec(
        (x.coerceIn(0.0, GRID) / GRID * screenW).toFloat(),
        (y.coerceIn(0.0, GRID) / GRID * screenH).toFloat(),
    )

    /** The centre of the nearest pointable node within [SNAP_DP] of [p], or null. */
    fun snap(p: Vec, root: SourceNode): Pair<Vec, SourceNode>? {
        val limit = SNAP_DP * density
        var best: Pair<Vec, SourceNode>? = null
        var bestD = Float.MAX_VALUE
        var budget = MAX_NODES
        fun walk(n: SourceNode, depth: Int) {
            if (--budget < 0) return
            val b = n.bounds
            if (!n.isPassword && b.width > 0 && b.height > 0 && (n.isClickable || n.children.isEmpty())) {
                val c = Vec((b.left + b.right) / 2, (b.top + b.bottom) / 2)
                val d = hypot(c.x - p.x, c.y - p.y)
                if (d <= limit && d < bestD) { bestD = d; best = c to n }
            }
            if (depth < MAX_DEPTH) n.children.forEach { walk(it, depth + 1) }
        }
        walk(root, 0)
        return best
    }

    private fun point(call: Call): ToolOutcome {
        val x = number(call.args, "x")
        val y = number(call.args, "y")
        if (x == null || y == null) return ToolOutcome.Failed("x and y must be numbers between 0 and ${GRID.toInt()}.")
        val raw = gridToPixels(x, y)
        val window = windows.active()?.takeIf { policy.canRead(it.second) }
        val hit = window?.let { snap(raw, it.first) }
        val target = hit?.first ?: raw
        destination = target; since = now()
        flyTo(target)
        val where = "(${target.x.roundToInt()}, ${target.y.roundToInt()})"
        val label = hit?.let { UiRole.of(it.second) }
        return ToolOutcome.Ok(if (label != null) "Pointing at the $label at $where on the phone's screen." else "Pointing at $where on the phone's screen.")
    }

    /** Her window's top-left changed: aim the arrow at the destination, and drop it once she is there. */
    fun onFairyPosition(topLeft: Vec) {
        val d = destination ?: return
        val dx = d.x - (topLeft.x + fairySize / 2)
        val dy = d.y - (topLeft.y + fairySize / 2)
        if (hypot(dx, dy) <= ARRIVED_DP * density || now() - since > GIVE_UP_MS) {
            destination = null
            showPointer(null)
        } else showPointer(Vec(dx / density, dy / density))
    }

    private fun number(args: Any?, key: String): Double? = when (args) {
        is org.json.JSONObject -> args.opt(key)
        is Map<*, *> -> args[key]
        else -> null
    }.let { (it as? Number)?.toDouble() ?: (it as? String)?.toDoubleOrNull() }?.takeIf { it.isFinite() }

    companion object {
        const val GUIDE_REFUSAL = "I can't walk you through steps on the phone yet. I can point at one thing at a time."
        const val GRID = 1000.0
        const val SNAP_DP = 48f
        const val ARRIVED_DP = 12f
        const val GIVE_UP_MS = 5_000L
        const val MAX_DEPTH = 12
        const val MAX_NODES = 600
    }
}
