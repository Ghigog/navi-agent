package com.navi.android.core

import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

class CoreLinkTest {
    private class MemoryStore(var point: ResumePoint?) : ResumeStore {
        override fun load() = point
        override fun save(point: ResumePoint) { this.point = point }
    }

    private val server = MockWebServer()
    private var link: CoreLink? = null
    @Volatile private var serverSide: WebSocket? = null

    @After fun tearDown() {
        link?.close()
        serverSide?.close(1000, null)
        server.shutdown()
    }

    @Test fun helloIsFirstThenEventIsHandedOnUnchangedAndAcked() {
        val received = LinkedBlockingQueue<String>()
        server.enqueue(MockResponse().withWebSocketUpgrade(object : WebSocketListener() {
            override fun onMessage(webSocket: WebSocket, text: String) {
                serverSide = webSocket
                received.add(text)
                if (JSONObject(text).getString("t") == "hello") {
                    webSocket.send("""{"t":"hello_ok","v":1,"core":"c","epoch":"e1","head":9,"resume":"replay"}""")
                    webSocket.send("""{"t":"event","seq":8,"at":1,"turn":1,"event":{"type":"emotion","emotion":"joy","tint":{"r":9,"g":8,"b":7}}}""")
                    webSocket.send("""{"t":"call","callId":"k","tool":"nothing","args":{},"needs":"x","deadlineMs":1000}""")
                }
            }
        }))
        val store = MemoryStore(ResumePoint(7, "e1"))
        val events = LinkedBlockingQueue<Event>()
        link = CoreLink(
            url = server.url("/").toString().replace("http", "ws"), token = "tok", surfaceId = "android-test",
            store = store, tools = ToolHost(), onEvent = { events.add(it) }, onState = { _, _ -> },
        ).also { it.start() }

        val hello = JSONObject(received.poll(5, TimeUnit.SECONDS)!!)
        assertEquals("hello", hello.getString("t"))
        assertEquals(1, hello.getInt("v"))
        assertEquals("android", hello.getJSONObject("surface").getString("kind"))
        assertEquals("tok", hello.getString("token"))
        assertEquals(7, hello.getLong("lastSeq"))
        assertEquals("e1", hello.getString("epoch"))

        val ev = events.poll(5, TimeUnit.SECONDS)!!
        assertEquals(7, JSONObject(ev.eventJson).getJSONObject("tint").getInt("b"))
        assertTrue(JSONObject("""{"t":"ack","seq":8}""").similar(JSONObject(received.poll(5, TimeUnit.SECONDS)!!)))
        val result = JSONObject(received.poll(5, TimeUnit.SECONDS)!!)
        assertEquals("result", result.getString("t")); assertFalse(result.getBoolean("ok"))
        assertEquals(ResumePoint(8, "e1"), store.point)
    }

    @Test fun anEpochChangeResetsTheResumePoint() {
        val ok = HelloOk(1, "c", "new", 3, "replay")
        assertEquals(ResumePoint(0, "new"), acceptHello(ResumePoint(50, "old"), ok))
        assertEquals(ResumePoint(0, "e"), acceptHello(ResumePoint(50, "e"), ok.copy(epoch = "e", resume = "snapshot")))
        assertEquals(ResumePoint(50, "e"), acceptHello(ResumePoint(50, "e"), ok.copy(epoch = "e")))
    }
}
