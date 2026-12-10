package com.navi.android.sight

import android.accessibilityservice.AccessibilityService
import android.graphics.Rect
import android.os.Handler
import android.os.Looper
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import com.navi.android.NaviApp
import com.navi.android.core.ToolHandler
import com.navi.android.core.ToolOutcome
import com.navi.android.pointing.PointTo
import com.navi.android.overlay.Box
import com.navi.android.overlay.FollowTap

/** Navi's eyes: the UI tree, the foreground app, and what is being touched (so she sidesteps it). */
class NaviAccessibilityService : AccessibilityService() {
    private val ui = Handler(Looper.getMainLooper())
    private val app get() = application as NaviApp
    private lateinit var observer: SightObserver
    private val tick = object : Runnable {
        override fun run() { if (observer.tick(System.currentTimeMillis())) ui.postDelayed(this, TICK_MS) }
    }
    @Volatile private var current: PointTo? = null
    private val release = Runnable { app.avoid(null) }

    override fun onServiceConnected() {
        observer = SightObserver(app.sight, send = { app.send(it) })
        app.tools.register("ui", "observe_ui", ToolHandler { run { observer.observeUi(rootNode(), rootInActiveWindow?.packageName?.toString()) } })
        app.tools.register("ui", "act_on_ui", ToolHandler { observer.actOnUi() })
        registerPointing()
    }

    /** Built per call: the overlay's size is only known while she is on screen. */
    private fun registerPointing() {
        fun pointing(): PointTo? = app.overlayMetrics?.let { m ->
            PointTo(
                app.sight,
                { rootInActiveWindow?.let { AndroidNode(it) to it.packageName?.toString() } },
                m.screenW, m.screenH, m.density, m.fairySize,
                flyTo = { app.flyTo(it) }, showPointer = { app.pointer(it) },
            ).also { current = it }
        }
        app.onFairyPosition { current?.onFairyPosition(it) }
        app.tools.register("pointing", "point_to", ToolHandler { call ->
            pointing()?.pointHandler?.handle(call) ?: ToolOutcome.Failed("I'm not on screen right now, so I can't point.")
        })
        app.tools.register("pointing", "guide_through", ToolHandler {
            ToolOutcome.Failed(PointTo.GUIDE_REFUSAL)
        })
    }

    private fun rootNode(): SourceNode? = rootInActiveWindow?.let { AndroidNode(it) }

    override fun onAccessibilityEvent(event: AccessibilityEvent) {
        if (!::observer.isInitialized) return
        when (event.eventType) {
            AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED -> foreground(event)
            AccessibilityEvent.TYPE_VIEW_CLICKED -> event.source?.let { follow(boundsOf(it)) }
            AccessibilityEvent.TYPE_VIEW_FOCUSED,
            AccessibilityEvent.TYPE_VIEW_SCROLLED -> event.source?.let { avoid(boundsOf(it)) }
            AccessibilityEvent.TYPE_WINDOWS_CHANGED -> imeBounds()?.let { avoid(it) } ?: ui.post(release)
        }
    }

    private fun foreground(event: AccessibilityEvent) {
        val pkg = event.packageName?.toString() ?: return
        if (pkg == packageName) return
        val label = try {
            packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)).toString()
        } catch (e: Exception) { pkg }
        app.foregroundPackage = pkg
        observer.onForeground(AppInfo(pkg, label), System.currentTimeMillis())
        ui.removeCallbacks(tick)
        ui.postDelayed(tick, TICK_MS)
    }

    private fun avoid(box: Box) {
        if (!app.sight.seeing) return
        app.avoid(box)
        ui.removeCallbacks(release)
        ui.postDelayed(release, HOLD_MS)
    }

    /**
     * You tapped something: she flies to just beside it, and keeps clear of it. Android tells no
     * app where a finger is on another app, so she follows what was tapped, not the finger.
     */
    private fun follow(box: Box) {
        if (!app.sight.seeing) return
        val m = app.overlayMetrics ?: return
        app.flyTo(FollowTap.beside(box, m.screenW, m.screenH, m.fairySize))
        avoid(box)
    }

    private fun boundsOf(n: AccessibilityNodeInfo): Box {
        val r = Rect(); n.getBoundsInScreen(r); return Box(r.left.toFloat(), r.top.toFloat(), r.right.toFloat(), r.bottom.toFloat())
    }

    private fun imeBounds(): Box? = windows.firstOrNull { it.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD }
        ?.let { w -> Rect().also { w.getBoundsInScreen(it) }.let { Box(it.left.toFloat(), it.top.toFloat(), it.right.toFloat(), it.bottom.toFloat()) } }

    override fun onInterrupt() {}

    override fun onDestroy() {
        ui.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    private inner class AndroidNode(private val n: AccessibilityNodeInfo) : SourceNode {
        override val className get() = n.className?.toString()
        override val text get() = n.text?.toString()
        override val description get() = n.contentDescription?.toString()
        override val isPassword get() = n.isPassword
        override val isEnabled get() = n.isEnabled
        override val isFocused get() = n.isFocused
        override val isClickable get() = n.isClickable
        override val bounds get() = boundsOf(n)
        override val children get() = (0 until n.childCount).mapNotNull { n.getChild(it) }.map { AndroidNode(it) }
        override fun equals(other: Any?) = other is AndroidNode && other.n == n
        override fun hashCode() = n.hashCode()
    }

    private companion object { const val TICK_MS = 1_000L; const val HOLD_MS = 2_500L }
}
