package com.navi.android.core

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** Frames copied from test/protocol.test.ts, so the two codecs stay in step. */
class FrameCodecTest {
    @Test fun helloMatchesTheDesktopShapeWithKindAndroid() {
        val raw = FrameCodec.encode(Hello("tok", "android-1a2b", listOf("screen", "ui"), 4182, "e9f1"))
        val j = JSONObject(raw)
        assertEquals("hello", j.getString("t"))
        assertEquals(1, j.getInt("v"))
        assertEquals("tok", j.getString("token"))
        assertEquals("android", j.getJSONObject("surface").getString("kind"))
        assertEquals("android-1a2b", j.getJSONObject("surface").getString("id"))
        assertEquals(4182, j.getLong("lastSeq"))
        assertEquals("e9f1", j.getString("epoch"))
        assertEquals(listOf("screen", "ui"), List(2) { j.getJSONArray("capabilities").getString(it) })
    }

    @Test fun encodesTheSimpleSurfaceFrames() {
        fun same(expected: String, frame: SurfaceFrame) =
            assertTrue(frame.toString(), JSONObject(expected).similar(JSONObject(FrameCodec.encode(frame))))
        same("""{"t":"ack","seq":5}""", Ack(5))
        same("""{"t":"presence","foreground":true}""", Presence(true))
        same("""{"t":"answer","id":3,"yes":false}""", Answer(3, false))
        same("""{"t":"feedback","turn":2,"up":true}""", Feedback(2, true))
        same("""{"t":"remark_action","action":"mute"}""", RemarkAction("mute"))
        same("""{"t":"cancel","halt":true}""", Cancel(true))
        same("""{"t":"cancel"}""", Cancel())
        same("""{"t":"send","text":"hi"}""", Send("hi"))
        same("""{"t":"caps","capabilities":["ui"]}""", Caps(listOf("ui")))
    }

    @Test fun encodesResultsAndActivity() {
        val no = JSONObject(FrameCodec.encode(Result("c1", false, reason = "nope")))
        assertFalse(no.getBoolean("ok")); assertEquals("nope", no.getString("reason")); assertFalse(no.has("data"))
        val a = JSONObject(FrameCodec.encode(Activity("com.x", "X", 99)))
        assertEquals("com.x", a.getJSONObject("event").getJSONObject("app").getString("bundleId"))
        assertEquals(99, a.getJSONObject("event").getLong("at"))
    }

    @Test fun decodesCoreFrames() {
        val ok = FrameCodec.decode("""{"t":"hello_ok","v":1,"core":"0.1","epoch":"e1","head":9,"resume":"replay"}""")
        assertEquals(HelloOk(1, "0.1", "e1", 9, "replay"), ok)
        val ev = FrameCodec.decode("""{"t":"event","seq":3,"at":1,"turn":2,"event":{"type":"emotion","tint":{"r":1,"g":2,"b":3}}}""") as Event
        assertEquals(3, ev.seq); assertEquals("emotion", ev.type)
        assertEquals(3, JSONObject(ev.eventJson).getJSONObject("tint").getInt("b"))
        val call = FrameCodec.decode("""{"t":"call","callId":"c","tool":"look","args":{},"needs":"ui","deadlineMs":15000}""") as Call
        assertEquals("look", call.tool); assertEquals(15000, call.deadlineMs)
        assertSame(Ping, FrameCodec.decode("""{"t":"ping"}"""))
        assertEquals(Reply(4, false, null, "no"), FrameCodec.decode("""{"t":"reply","id":4,"ok":false,"reason":"no"}"""))
    }

    @Test fun dropsWhatItDoesNotUnderstand() {
        for (raw in listOf("{nope", "[]", """{"t":"dance"}""", """{"t":"event","seq":"x"}""")) assertNull(raw, FrameCodec.decode(raw))
    }
}
