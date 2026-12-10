package com.navi.android.settings

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * The phone's half of her Settings (src/shared/settings-relay.ts): the page's `invoke` messages
 * become a `settings:relay` query for core, which asks the Mac; the Mac's answer goes back into the
 * page as JSON. Pure (org.json only).
 */
object SettingsRelay {
    const val QUERY = "settings:relay"

    sealed interface Message
    data class Invoke(val id: Int, val channel: String, val args: JSONArray) : Message
    data class Copy(val text: String) : Message
    object Close : Message

    /** Null for anything that is not a message the page sends. */
    fun parse(json: String): Message? = try {
        val m = JSONObject(json)
        when (m.optString("t")) {
            "invoke" -> Invoke(m.getInt("id"), m.getString("channel"), m.optJSONArray("args") ?: JSONArray())
            "copy" -> Copy(m.optString("text"))
            "close" -> Close
            else -> null
        }
    } catch (_: JSONException) {
        null
    }

    /** The query's args: which of the Mac's Settings handlers, and what to give it. */
    fun queryArgs(invoke: Invoke): JSONObject = JSONObject().put("channel", invoke.channel).put("args", invoke.args)

    /** A reply's data as JSON text for the page; null when there is none. */
    fun dataJson(data: Any?): String? = when (data) {
        null, JSONObject.NULL -> null
        is JSONObject, is JSONArray -> data.toString()
        is String -> JSONObject.quote(data)
        else -> data.toString()
    }

    /** The JavaScript that hands the page one answer. */
    fun replyScript(id: Int, ok: Boolean, data: Any?, reason: String?): String {
        val json = dataJson(data)
        val dataArg = if (json == null) "null" else JSONObject.quote(json)
        val reasonArg = if (reason == null) "null" else JSONObject.quote(reason)
        return "window.naviSettingsHost && window.naviSettingsHost.reply($id, $ok, $dataArg, $reasonArg)"
    }
}
