package com.navi.android.chat

import com.navi.android.core.*
import org.junit.Assert.*
import org.junit.Test

class ChatBridgeTest {
    private val sent = mutableListOf<SurfaceFrame>()
    private val delivered = mutableListOf<String>()
    private var hidden = 0
    private val bridge = ChatBridge({ sent += it }, { delivered += it }, { hidden++ })
    private fun event(type: String, turn: Int = 0, json: String = """{"type":"$type"}""") = Event(1, 0, turn, type, json)

    @Test fun sendBecomesASendFrame() {
        bridge.onMessage("""{"t":"send","text":"hello"}""")
        assertEquals(listOf<SurfaceFrame>(Send("hello")), sent)
    }

    @Test fun micAndSizeAndSentReachTheirCallbacks() {
        val listens = mutableListOf<Boolean>()
        val sizes = mutableListOf<Float>()
        val said = mutableListOf<String>()
        val b = ChatBridge({ sent += it }, { delivered += it }, { hidden++ }, { listens += it }, { sizes += it }, { said += it })
        b.onMessage("""{"t":"listen","on":true}""")
        b.onMessage("""{"t":"size","height":124}""")
        b.onMessage("""{"t":"send","text":"hi"}""")
        assertEquals(listOf(true), listens)
        assertEquals(listOf(124f), sizes)
        assertEquals(listOf("hi"), said)
        assertEquals(listOf<SurfaceFrame>(Send("hi")), sent)
    }

    @Test fun aTouchOnTheBoxAsksForTheKeyboard() {
        var asked = 0
        val b = ChatBridge({ sent += it }, { delivered += it }, { hidden++ }, keyboard = { asked++ })
        b.onMessage("""{"t":"keyboard"}""")
        assertEquals(1, asked)
        assertTrue(sent.isEmpty())
    }

    @Test fun blankSendsAreDropped() {
        bridge.onMessage("""{"t":"send","text":"  "}""")
        assertTrue(sent.isEmpty())
    }

    @Test fun deltasAreHandedOnUnchanged() {
        bridge.onEvent(event("delta", json = """{"type":"delta","text":"he"}"""))
        bridge.onEvent(event("delta", json = """{"type":"delta","text":"llo"}"""))
        assertEquals(listOf("""{"type":"delta","text":"he"}""", """{"type":"delta","text":"llo"}"""), delivered)
        assertTrue(sent.isEmpty())
    }

    @Test fun answerAndFeedbackAndCancelGoToCore() {
        bridge.onEvent(event("done", turn = 4))
        bridge.onMessage("""{"t":"approve","liked":true}""")
        bridge.onMessage("""{"t":"confirm","id":7,"said":false}""")
        bridge.onMessage("""{"t":"cancel"}""")
        assertEquals(listOf<SurfaceFrame>(Feedback(4, true), Answer(7, false), Cancel()), sent)
    }

    @Test fun readyReplaysLastProviderThenLastEmotion() {
        bridge.onEvent(event("emotion", json = """{"type":"emotion","n":1}"""))
        bridge.onEvent(event("provider", json = """{"type":"provider","n":1}"""))
        bridge.onEvent(event("emotion", json = """{"type":"emotion","n":2}"""))
        delivered.clear()
        bridge.onMessage("""{"t":"ready"}""")
        assertEquals(listOf("""{"type":"provider","n":1}""", """{"type":"emotion","n":2}"""), delivered)
    }

    @Test fun hideAndGarbage() {
        bridge.onMessage("""{"t":"hide"}""")
        bridge.onMessage("not json")
        assertEquals(1, hidden)
        assertTrue(sent.isEmpty())
    }
}
