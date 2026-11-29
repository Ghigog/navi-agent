package com.navi.android.capture

import com.navi.android.core.Call
import com.navi.android.core.ToolOutcome
import com.navi.android.safety.SightPolicy
import org.json.JSONObject

/** What one consent-and-capture round produced. */
sealed interface GrabResult {
    data class Frame(val base64: String, val width: Int, val height: Int) : GrabResult
    data object Declined : GrabResult
    data class Failed(val reason: String) : GrabResult
}

/** Asks for consent and takes exactly one frame; the MediaProjection one on the phone, a fake in tests. */
fun interface ScreenGrabber {
    fun grab(timeoutMs: Long): GrabResult
}

/**
 * `look_at_screen` and `look_near_cursor` on the phone. Sight policy and the foreground app are
 * checked before anything is asked, so a denied app or a pause never shows a consent prompt.
 */
class ScreenCapture(
    private val policy: SightPolicy,
    private val foregroundPackage: () -> String?,
    private val grabber: ScreenGrabber,
) {
    fun lookAtScreen(call: Call): ToolOutcome {
        if (!policy.seeing) return ToolOutcome.Failed("Sight is off right now, so I can't take a screenshot.")
        if (!policy.canRead(foregroundPackage())) return ToolOutcome.Failed("I'm not allowed to look at this app.")
        val budget = (call.deadlineMs - ANSWER_MARGIN_MS).coerceAtLeast(1)
        return when (val r = grabber.grab(budget)) {
            is GrabResult.Frame -> ToolOutcome.Ok(JSONObject()
                .put("content", "Captured the whole screen (${r.width}×${r.height}). The image follows.")
                .put("imageBase64", r.base64))
            GrabResult.Declined -> ToolOutcome.Failed("the owner declined the screenshot")
            is GrabResult.Failed -> ToolOutcome.Failed(r.reason)
        }
    }

    fun lookNearCursor(): ToolOutcome =
        ToolOutcome.Failed("There is no cursor on a phone, so I can't look near it. Use look_at_screen instead.")

    private companion object { const val ANSWER_MARGIN_MS = 1_500L }
}
