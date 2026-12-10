package com.navi.android.core

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * The ADR 0002 frames the phone uses, mirroring src/shared/protocol.ts. Pure Kotlin (org.json only):
 * surface frames are encoded, core frames decoded.
 */
const val PROTOCOL_VERSION = 1
const val CLOSE_AUTH = 4001
const val CLOSE_UNSUPPORTED_VERSION = 4002

// ── surface → core ──────────────────────────────────────────────────────────────────────────

sealed interface SurfaceFrame

data class Hello(
    val token: String,
    val surfaceId: String,
    val capabilities: List<String>,
    val lastSeq: Long,
    val epoch: String,
    val v: Int = PROTOCOL_VERSION,
) : SurfaceFrame

data class Send(val text: String, val context: JSONObject? = null) : SurfaceFrame
data class Cancel(val halt: Boolean = false) : SurfaceFrame
data class Answer(val id: Int, val yes: Boolean) : SurfaceFrame
data class Feedback(val turn: Int, val up: Boolean) : SurfaceFrame
data class RemarkAction(val action: String, val id: String? = null) : SurfaceFrame
data class Result(val callId: String, val ok: Boolean, val data: Any? = null, val reason: String? = null) : SurfaceFrame
data class Ack(val seq: Long) : SurfaceFrame
data class Presence(val foreground: Boolean) : SurfaceFrame
data class Activity(val bundleId: String, val name: String, val at: Long) : SurfaceFrame
data class Caps(val capabilities: List<String>) : SurfaceFrame
/** Ask core for something it holds or can reach; answered by one [Reply] with the same id. */
data class Query(val id: Int, val name: String, val args: Any? = null) : SurfaceFrame

// ── core → surface ──────────────────────────────────────────────────────────────────────────

sealed interface CoreFrame

data class HelloOk(val v: Int, val core: String, val epoch: String, val head: Long, val resume: String) : CoreFrame

/** `eventJson` is the wire event exactly as core sent it; `type` is its discriminator. */
data class Event(val seq: Long, val at: Long, val turn: Int, val type: String, val eventJson: String) : CoreFrame

data class Call(
    val callId: String,
    val tool: String,
    val args: Any?,
    val needs: String,
    val context: JSONObject?,
    val deadlineMs: Long,
) : CoreFrame

/** An unprompted remark for this surface, with the buttons core offers (`id` is the action each sends). */
data class Remark(val id: String, val text: String, val choices: List<RemarkChoice>) : CoreFrame
data class RemarkChoice(val action: String, val label: String)

object Ping : CoreFrame
data class Reply(val id: Int, val ok: Boolean, val data: Any?, val reason: String?) : CoreFrame

object FrameCodec {
    fun encode(frame: SurfaceFrame): String = JSONObject().apply {
        when (frame) {
            is Hello -> {
                put("t", "hello"); put("v", frame.v); put("token", frame.token)
                put("surface", JSONObject().put("id", frame.surfaceId).put("kind", "android"))
                put("capabilities", JSONArray(frame.capabilities))
                put("lastSeq", frame.lastSeq); put("epoch", frame.epoch)
            }
            is Send -> { put("t", "send"); put("text", frame.text); frame.context?.let { put("context", it) } }
            is Cancel -> { put("t", "cancel"); if (frame.halt) put("halt", true) }
            is Answer -> { put("t", "answer"); put("id", frame.id); put("yes", frame.yes) }
            is Feedback -> { put("t", "feedback"); put("turn", frame.turn); put("up", frame.up) }
            is RemarkAction -> { put("t", "remark_action"); put("action", frame.action); frame.id?.let { put("id", it) } }
            is Result -> {
                put("t", "result"); put("callId", frame.callId); put("ok", frame.ok)
                if (frame.data != null) put("data", frame.data)
                frame.reason?.let { put("reason", it) }
            }
            is Ack -> { put("t", "ack"); put("seq", frame.seq) }
            is Presence -> { put("t", "presence"); put("foreground", frame.foreground) }
            is Activity -> {
                put("t", "activity")
                put("event", JSONObject()
                    .put("app", JSONObject().put("bundleId", frame.bundleId).put("name", frame.name))
                    .put("at", frame.at))
            }
            is Caps -> { put("t", "caps"); put("capabilities", JSONArray(frame.capabilities)) }
            is Query -> { put("t", "query"); put("id", frame.id); put("name", frame.name); frame.args?.let { put("args", it) } }
        }
    }.toString()

    /** Null for anything that is not a frame the phone understands; a bad frame is dropped, not fatal. */
    fun decode(raw: String): CoreFrame? = try {
        val f = JSONObject(raw)
        when (f.getString("t")) {
            "hello_ok" -> HelloOk(f.getInt("v"), f.getString("core"), f.getString("epoch"), f.getLong("head"), f.getString("resume"))
            "event" -> {
                val e = f.getJSONObject("event")
                Event(f.getLong("seq"), f.getLong("at"), f.optInt("turn", 0), e.getString("type"), e.toString())
            }
            "call" -> Call(
                f.getString("callId"), f.getString("tool"), f.opt("args"), f.optString("needs", ""),
                f.optJSONObject("context"), f.getLong("deadlineMs"),
            )
            "remark" -> Remark(f.getString("id"), f.getString("text"), f.getJSONArray("choices").let { a ->
                (0 until a.length()).map { a.getJSONObject(it) }.map { RemarkChoice(it.getString("id"), it.getString("label")) }
            })
            "ping" -> Ping
            "reply" -> Reply(f.getInt("id"), f.getBoolean("ok"), f.opt("data"), if (f.has("reason")) f.getString("reason") else null)
            else -> null
        }
    } catch (_: JSONException) {
        null
    }
}
