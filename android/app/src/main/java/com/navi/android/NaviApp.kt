package com.navi.android

import android.app.Application
import android.content.Context
import com.navi.android.capture.CaptureBroker
import com.navi.android.capture.ScreenCapture
import com.navi.android.core.CoreLink
import com.navi.android.core.ToolHandler
import com.navi.android.core.Event
import com.navi.android.core.Remark
import com.navi.android.core.LinkState
import com.navi.android.core.PrefsResumeStore
import com.navi.android.core.Query
import com.navi.android.core.Reply
import com.navi.android.core.SurfaceFrame
import com.navi.android.core.ToolHost
import com.navi.android.overlay.Box
import com.navi.android.overlay.Vec
import com.navi.android.safety.DefaultDenyList
import com.navi.android.safety.PrefsPolicyStore
import com.navi.android.safety.SightCapabilities
import com.navi.android.safety.SightPolicy
import com.navi.android.setup.Settings
import java.util.concurrent.CopyOnWriteArrayList

/** What pointing needs of the overlay: screen and her window size in pixels, and the density. */
data class OverlayMetrics(val screenW: Float, val screenH: Float, val fairySize: Float, val density: Float)

/**
 * Process-wide owner of the core connection. Later tickets register tools on [tools] and listen
 * with [onEvent] and [onLinkState]; they never edit this file.
 */
class NaviApp : Application() {
    val tools = ToolHost()

    /** What Navi may see. Every reader asks `sight.canRead(pkg)` before reading. */
    val sight: SightPolicy by lazy {
        SightPolicy(PrefsPolicyStore.of(this), DefaultDenyList.load(this)).also { SightCapabilities.bind(it, tools) }
    }

    /** The package in front, as the accessibility service last saw it; screenshots check it first. */
    @Volatile var foregroundPackage: String? = null

    override fun onCreate() {
        super.onCreate()
        val capture = ScreenCapture(sight, { foregroundPackage }, CaptureBroker(this))
        tools.register("screen", "look_at_screen", ToolHandler { capture.lookAtScreen(it) })
        tools.register("screen", "look_near_cursor", ToolHandler { capture.lookNearCursor() })
    }

    private val eventListeners = CopyOnWriteArrayList<(Event) -> Unit>()
    private val remarkListeners = CopyOnWriteArrayList<(Remark) -> Unit>()
    private val stateListeners = CopyOnWriteArrayList<(LinkState, String?) -> Unit>()
    @Volatile var linkState: LinkState = LinkState.CONNECTING
        private set
    private var link: CoreLink? = null

    private val tapListeners = CopyOnWriteArrayList<() -> Unit>()
    private val summonListeners = CopyOnWriteArrayList<() -> Unit>()
    private val positionListeners = CopyOnWriteArrayList<(Vec) -> Unit>()

    /** Set by the overlay while it runs; null otherwise. Use [avoid] and [flyTo]. */
    @Volatile internal var avoidHandler: ((Box?) -> Unit)? = null
    @Volatile internal var flyToHandler: ((Vec) -> Unit)? = null
    @Volatile internal var pointerHandler: ((Vec?) -> Unit)? = null
    @Volatile internal var steerHandler: ((Vec) -> Unit)? = null
    @Volatile internal var overlayMetrics: OverlayMetrics? = null

    /** She was tapped: the compact chat subscribes. */
    fun onTap(listener: () -> Unit) { tapListeners += listener }

    /** Her window's top-left in screen pixels, each time it moves. */
    fun onFairyPosition(listener: (Vec) -> Unit) { positionListeners += listener }
    fun removeTapListener(listener: () -> Unit) { tapListeners -= listener }
    fun removePositionListener(listener: (Vec) -> Unit) { positionListeners -= listener }

    /** Ease her aside by the smallest move that clears `rect`; null lets her go back. */
    fun avoid(rect: Box?) { avoidHandler?.invoke(rect) }

    /** Fly her body to `point` (screen pixels). */
    fun flyTo(point: Vec) { flyToHandler?.invoke(point) }

    /** Aim the pointing arrow at `relative` (dp from her centre); null clears it. */
    fun pointer(relative: Vec?) { pointerHandler?.invoke(relative) }

    internal fun publishTap() = tapListeners.forEach { it() }

    /** The phone was raised screen-down and brought back: the compact chat opens. */
    fun onSummon(listener: () -> Unit) { summonListeners += listener }
    fun removeSummonListener(listener: () -> Unit) { summonListeners -= listener }
    internal fun publishSummon() = summonListeners.forEach { it() }

    /** Tilt's pull on her, in screen pixels per second. */
    fun steer(velocity: Vec) { steerHandler?.invoke(velocity) }
    internal fun publishFairyPosition(p: Vec) = positionListeners.forEach { it(p) }

    fun onEvent(listener: (Event) -> Unit) { eventListeners += listener }
    fun onRemark(listener: (Remark) -> Unit) { remarkListeners += listener }

    fun onLinkState(listener: (LinkState, String?) -> Unit) { stateListeners += listener }
    fun removeEventListener(listener: (Event) -> Unit) { eventListeners -= listener }
    fun removeLinkListener(listener: (LinkState, String?) -> Unit) { stateListeners -= listener }
    fun removeRemarkListener(listener: (Remark) -> Unit) { remarkListeners -= listener }

    /** Send a frame to core; dropped while the link is not live. */
    fun send(frame: SurfaceFrame) { link?.send(frame) }

    private val queries = java.util.concurrent.ConcurrentHashMap<Int, (Reply) -> Unit>()
    private val nextQuery = java.util.concurrent.atomic.AtomicInteger(1)

    /**
     * Ask core and get one answer: core's reply, or a failed one at once when core can't be
     * reached now, or later if the link drops before it answered. [done] runs on the link's thread.
     */
    fun query(name: String, args: Any?, done: (Reply) -> Unit) {
        val id = nextQuery.getAndIncrement()
        if (linkState != LinkState.LIVE || link == null) return done(Reply(id, false, null, UNREACHABLE))
        queries[id] = done
        send(Query(id, name, args))
    }

    private fun failQueries() {
        for (id in queries.keys.toList()) queries.remove(id)?.invoke(Reply(id, false, null, UNREACHABLE))
    }

    /** Her window's side in pixels, set by the overlay. */
    @Volatile internal var fairySizePx = 0

    /** Connect (or reconnect after settings changed). */
    @Synchronized
    fun connect() {
        link?.close()
        val settings = Settings(this)
        if (!settings.configured) return
        link = CoreLink(
            url = settings.coreUrl(),
            token = settings.token,
            surfaceId = settings.installId,
            store = PrefsResumeStore(getSharedPreferences("navi_resume", Context.MODE_PRIVATE)),
            tools = tools,
            onEvent = { e -> eventListeners.forEach { it(e) } },
            onRemark = { r -> remarkListeners.forEach { it(r) } },
            onReply = { r -> queries.remove(r.id)?.invoke(r) },
            onState = { s, r ->
                linkState = s
                if (s != LinkState.LIVE) failQueries()
                stateListeners.forEach { it(s, r) }
            },
        ).also { it.start() }
    }

    @Synchronized
    fun disconnect() {
        link?.close()
        link = null
        failQueries()
    }

    private companion object { const val UNREACHABLE = "Can't reach home right now. Is Navi running on your Mac?" }
}
