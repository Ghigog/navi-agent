package com.navi.android.settings

import com.navi.android.core.FrameCodec
import com.navi.android.core.Query
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** The page's messages as src/renderer/android-settings.ts sends them, and the replies it reads. */
class SettingsRelayTest {
    @Test fun anInvokeBecomesARelayQuery() {
        val m = SettingsRelay.parse("""{"t":"invoke","id":3,"channel":"settings:save","args":[{"voice":"p276"}]}""")
        assertTrue(m is SettingsRelay.Invoke)
        val raw = FrameCodec.encode(Query(9, SettingsRelay.QUERY, SettingsRelay.queryArgs(m as SettingsRelay.Invoke)))
        val expected = """{"t":"query","id":9,"name":"settings:relay","args":{"channel":"settings:save","args":[{"voice":"p276"}]}}"""
        assertTrue(raw, JSONObject(expected).similar(JSONObject(raw)))
    }

    @Test fun copyAndCloseStayOnThePhone() {
        assertEquals(SettingsRelay.Copy("tok"), SettingsRelay.parse("""{"t":"copy","text":"tok"}"""))
        assertSame(SettingsRelay.Close, SettingsRelay.parse("""{"t":"close"}"""))
        assertNull(SettingsRelay.parse("""{"t":"what"}"""))
        assertNull(SettingsRelay.parse("not json"))
    }

    @Test fun replyDataIsJsonForThePage() {
        assertNull(SettingsRelay.dataJson(null))
        assertNull(SettingsRelay.dataJson(JSONObject.NULL))
        assertEquals("\"hi\"", SettingsRelay.dataJson("hi"))
        assertEquals("true", SettingsRelay.dataJson(true))
        assertEquals("[1]", SettingsRelay.dataJson(JSONArray().put(1)))
        assertEquals(
            "window.naviSettingsHost && window.naviSettingsHost.reply(2, false, null, \"Mac away\")",
            SettingsRelay.replyScript(2, false, null, "Mac away"),
        )
    }
}
