package com.navi.android

import android.app.Application
import android.content.Context
import com.navi.android.core.CoreLink
import com.navi.android.core.Event
import com.navi.android.core.LinkState
import com.navi.android.core.PrefsResumeStore
import com.navi.android.core.ToolHost
import com.navi.android.setup.Settings
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Process-wide owner of the core connection. Later tickets register tools on [tools] and listen
 * with [onEvent] and [onLinkState]; they never edit this file.
 */
class NaviApp : Application() {
    val tools = ToolHost()
    private val eventListeners = CopyOnWriteArrayList<(Event) -> Unit>()
    private val stateListeners = CopyOnWriteArrayList<(LinkState, String?) -> Unit>()
    @Volatile var linkState: LinkState = LinkState.CONNECTING
        private set
    private var link: CoreLink? = null

    fun onEvent(listener: (Event) -> Unit) { eventListeners += listener }
    fun onLinkState(listener: (LinkState, String?) -> Unit) { stateListeners += listener }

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
            onState = { s, r -> linkState = s; stateListeners.forEach { it(s, r) } },
        ).also { it.start() }
    }

    @Synchronized
    fun disconnect() {
        link?.close()
        link = null
    }
}
