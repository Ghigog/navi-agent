package com.navi.android.chat

import com.navi.android.core.Answer
import com.navi.android.core.Cancel
import com.navi.android.core.Event
import com.navi.android.core.Feedback
import com.navi.android.core.Send
import com.navi.android.core.SurfaceFrame
import org.json.JSONException
import org.json.JSONObject

/**
 * Turns the page's `NaviChatBridge.post` messages (src/renderer/android-chat.ts) into frames for
 * core, and remembers the last provider and emotion events so `ready` can replay them, as
 * `replayState` does on desktop. It never produces a reply of its own.
 */
class ChatBridge(
    private val send: (SurfaceFrame) -> Unit,
    /** Pushes a wire event (JSON) into the page. */
    private val deliver: (String) -> Unit,
    private val hide: () -> Unit,
    /** The mic in the pill was pressed: listen, or stop listening. */
    private val listen: (Boolean) -> Unit = {},
    /** How tall the glass is now, in CSS px from the top of the page. */
    private val resize: (Float) -> Unit = {},
    /** Something was sent, typed or said. */
    private val sent: (String) -> Unit = {},
    /** The text box was touched: raise the keyboard. */
    private val keyboard: () -> Unit = {},
) {
    private var lastProvider: String? = null
    private var lastEmotion: String? = null
    private var lastTurn = 0

    /** Every event from core, whether or not the panel is open, so the header is right when it opens. */
    fun onEvent(e: Event) {
        when (e.type) {
            "provider" -> lastProvider = e.eventJson
            "emotion" -> lastEmotion = e.eventJson
        }
        if (e.turn > 0) lastTurn = e.turn
        deliver(e.eventJson)
    }

    fun onMessage(json: String) {
        val m = try { JSONObject(json) } catch (_: JSONException) { return }
        when (m.optString("t")) {
            "ready" -> { lastProvider?.let(deliver); lastEmotion?.let(deliver) }
            "send" -> m.optString("text").takeIf { it.isNotBlank() }?.let { sent(it); send(Send(it)) }
            "cancel" -> send(Cancel())
            "approve" -> send(Feedback(lastTurn, m.optBoolean("liked")))
            "confirm" -> send(Answer(m.optInt("id"), m.optBoolean("said")))
            "hide" -> hide()
            "listen" -> listen(m.optBoolean("on"))
            "keyboard" -> keyboard()
            "size" -> resize(m.optDouble("height", 0.0).toFloat())
        }
    }
}
