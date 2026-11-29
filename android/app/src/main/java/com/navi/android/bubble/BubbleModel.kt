package com.navi.android.bubble

import android.view.WindowManager
import com.navi.android.core.Event
import com.navi.android.core.Remark
import com.navi.android.overlay.Vec
import org.json.JSONObject

/** One button on the bubble; `action` is what a `remark_action` frame carries (ack, dismiss, mute). */
data class BubbleButton(val action: String, val label: String)

/** What the bubble shows. `remarkId` is set when core's remark frame asked for it, so presses answer that remark. */
data class BubbleSpec(val text: String, val buttons: List<BubbleButton>, val remarkId: String? = null)

/**
 * Which core messages become bubbles, mirroring src/main/surface-events.ts and src/main/index.ts:
 * a remark (frame or event) speaks as is, a reminder gets the ⏰ and no buttons. Nothing else does.
 */
object BubblePolicy {
    /** The desktop's three answers, used when a remark arrives without choices from core. */
    val DEFAULT_BUTTONS = listOf(
        BubbleButton("ack", "Thanks"),
        BubbleButton("dismiss", "Not now"),
        BubbleButton("mute", "Stop"),
    )
    const val MAX_BUTTONS = 3

    fun forEvent(event: Event): BubbleSpec? {
        val text = try { JSONObject(event.eventJson).optString("text", "") } catch (_: org.json.JSONException) { "" }
        if (text.isEmpty()) return null
        return when (event.type) {
            "remark" -> BubbleSpec(text, DEFAULT_BUTTONS)
            "reminder" -> BubbleSpec("⏰ $text", emptyList())
            else -> null
        }
    }

    fun forRemark(frame: Remark): BubbleSpec = BubbleSpec(
        frame.text,
        frame.choices.map { BubbleButton(it.action, it.label) }.take(MAX_BUTTONS),
        frame.id,
    )
}

/** Window and timing facts the tests pin. */
object BubbleSpecs {
    /** Never focusable (the NAV-112 rule), and touches outside it go to the app beneath. */
    const val WINDOW_FLAGS = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
        WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
        WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS

    /** Same clock as the desktop's BUBBLE_VISIBLE_MS and core's ignored timer (REMARK_ANSWER_MS). */
    const val VISIBLE_MS = 30_000L
    const val FADE_MS = 180L
    const val PRESENCE_MS = 15_000L
    const val WIDTH_DP = 280
    const val MARGIN_DP = 8
}

/** Where the bubble's top-left goes: beside her, below by preference, always inside the screen. */
fun bubblePosition(fairy: Vec, fairySize: Float, width: Float, height: Float, screenW: Float, screenH: Float, gap: Float): Vec {
    val cx = fairy.x + fairySize / 2
    val x = (cx - width / 2).coerceIn(gap, maxOf(gap, screenW - width - gap))
    val below = fairy.y + fairySize + gap
    val above = fairy.y - height - gap
    val y = if (below + height <= screenH - gap) below else above
    return Vec(x, y.coerceIn(gap, maxOf(gap, screenH - height - gap)))
}

/** The platform end of the bubble; the controller drives it. */
interface BubbleView {
    fun show(spec: BubbleSpec)
    fun hide()
}

/** Schedules one delayed task and can cancel it. */
interface Timer {
    fun after(ms: Long, task: () -> Unit): () -> Unit
}

/**
 * One bubble at a time: a new one replaces the old, it goes by itself after [BubbleSpecs.VISIBLE_MS],
 * and a button press sends its `remark_action` (with the remark's id when core gave one) and ends it.
 */
class BubbleController(
    private val view: BubbleView,
    private val timer: Timer,
    private val sendAction: (action: String, remarkId: String?) -> Unit,
) {
    private var current: BubbleSpec? = null
    private var cancel: (() -> Unit)? = null

    fun show(spec: BubbleSpec) {
        cancel?.invoke()
        current = spec
        view.show(spec)
        cancel = timer.after(BubbleSpecs.VISIBLE_MS) { end() }
    }

    fun press(action: String) {
        val spec = current ?: return
        sendAction(action, spec.remarkId)
        end()
    }

    fun end() {
        cancel?.invoke(); cancel = null
        if (current == null) return
        current = null
        view.hide()
    }
}

/** Tells core every [BubbleSpecs.PRESENCE_MS] that this phone is in use, only while the screen is on and unlocked. */
class PresenceReporter(
    private val timer: Timer,
    private val usable: () -> Boolean,
    private val send: () -> Unit,
) {
    private var cancel: (() -> Unit)? = null

    fun start() {
        cancel?.invoke()
        tick()
    }

    fun stop() { cancel?.invoke(); cancel = null }

    private fun tick() {
        if (usable()) send()
        cancel = timer.after(BubbleSpecs.PRESENCE_MS) { tick() }
    }
}
