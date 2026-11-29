package com.navi.android.sight

import com.navi.android.core.Activity
import com.navi.android.core.SurfaceFrame
import com.navi.android.core.ToolOutcome
import com.navi.android.safety.SightPolicy

/**
 * The service-independent half of sight: what `observe_ui` answers, and when a foreground change
 * becomes an activity frame. Everything asks [SightPolicy] first.
 */
class SightObserver(
    private val policy: SightPolicy,
    private val send: (SurfaceFrame) -> Unit,
    private val debounceMs: Long = ActivityDebounce.DEFAULT_DEBOUNCE_MS,
    private val handles: HandleRegistry = HandleRegistry(),
) {
    private var state = ActivityDebounceState()
    private var current: AppInfo? = null

    /** The model's `observe_ui`: [root] is the active window's root and [pkg] its package. */
    fun observeUi(root: SourceNode?, pkg: String?): ToolOutcome {
        if (!policy.seeing) return ToolOutcome.Failed("Sight is off right now, so I can't look at the screen.")
        if (root == null || pkg == null) return ToolOutcome.Failed("I can't see any window right now.")
        if (!policy.canRead(pkg)) return ToolOutcome.Failed("I'm not allowed to look at this app.")
        val tree = UiTreeMapper(policy, handles).map(root)
        return ToolOutcome.Ok("The focused window's accessibility tree, as JSON: $tree")
    }

    fun actOnUi(): ToolOutcome =
        ToolOutcome.Failed("I can't tap or type in other apps. I can only look at the screen and point.")

    /** A foreground window change. Denied apps and paused sight count as undetermined and send nothing. */
    fun onForeground(app: AppInfo?, now: Long) {
        current = app?.takeIf { policy.canRead(it.bundleId) }
        tick(now)
    }

    /** Re-samples the current app; true while a candidate is still waiting to settle. */
    fun tick(now: Long): Boolean {
        val app = current?.takeIf { policy.canRead(it.bundleId) }
        val r = ActivityDebounce.sample(state, app, now, debounceMs)
        state = r.state
        r.event?.let { send(Activity(it.app.bundleId, it.app.name, it.at)) }
        return state.pending != null
    }
}
