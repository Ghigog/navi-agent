package com.navi.android.core

import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

enum class LinkState(val wire: String) { CONNECTING("connecting"), LIVE("live"), RECONNECTING("reconnecting") }

/**
 * The phone's side of the core socket (ADR 0002 §§ 3 and 5), mirroring src/main/core-link.ts:
 * hello first with the token and resume point, events in, acks out, calls to the tool host, and a
 * quiet reconnect with backoff. Nothing about her mood is kept here; events are handed on as-is.
 */
class CoreLink(
    private val url: String,
    private val token: String,
    private val surfaceId: String,
    private val store: ResumeStore,
    private val tools: ToolHost,
    private val onEvent: (Event) -> Unit,
    private val onRemark: (Remark) -> Unit = {},
    /** Core's answer to a [Query]. */
    private val onReply: (Reply) -> Unit = {},
    /** `reason` is set when core closed the link for something the user can act on (4001, 4002). */
    private val onState: (LinkState, String?) -> Unit,
    private val random: () -> Double = Math::random,
    private val client: OkHttpClient = OkHttpClient.Builder().pingInterval(30, TimeUnit.SECONDS).build(),
) {
    private val worker = Executors.newSingleThreadScheduledExecutor { Thread(it, "navi-core-link") }
    private var socket: WebSocket? = null
    private var timer: ScheduledFuture<*>? = null
    private var live = false
    private var closed = false
    private var attempt = 0
    private var point = ResumePoint(0, "")

    init {
        tools.onCapabilitiesChanged { send(Caps(it)) }
    }

    fun start() = worker.execute { connect() }

    fun send(frame: SurfaceFrame) = worker.execute { if (live) socket?.send(FrameCodec.encode(frame)) }

    fun close() {
        worker.execute {
            closed = true; live = false
            timer?.cancel(false)
            socket?.close(1000, null)
            socket = null
        }
        worker.shutdown()
    }

    private fun connect() {
        if (closed) return
        if (attempt == 0) {
            onState(LinkState.CONNECTING, null)
            point = store.load() ?: point
        }
        val ws = try {
            client.newWebSocket(Request.Builder().url(url).build(), Listener())
        } catch (_: IllegalArgumentException) {
            scheduleReconnect("That core address is not valid.")
            return
        }
        socket = ws
    }

    private fun scheduleReconnect(reason: String?) {
        if (closed) return
        onState(LinkState.RECONNECTING, reason)
        // Core refusing us will not change by asking quicker: wait the long delay.
        val delay = if (reason != null) MAX_DELAY_MS else backoffDelay(attempt, random())
        attempt += 1
        timer = worker.schedule({ connect() }, delay, TimeUnit.MILLISECONDS)
    }

    private inner class Listener : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) = worker.execute {
            if (socket !== webSocket) return@execute
            // The first frame, always: hello with the token and where we got to.
            webSocket.send(FrameCodec.encode(Hello(token, surfaceId, tools.capabilities(), point.lastSeq, point.epoch)))
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            val frame = FrameCodec.decode(text) ?: return
            worker.execute { if (socket === webSocket) handle(frame) }
        }

        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = dropped(webSocket, code, reason)
        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = dropped(webSocket, 0, "")

        private fun dropped(webSocket: WebSocket, code: Int, reason: String) = worker.execute {
            if (socket !== webSocket) return@execute
            socket = null; live = false
            val why = if (code == CLOSE_AUTH || code == CLOSE_UNSUPPORTED_VERSION) reason.ifEmpty { "Core closed the link ($code)." } else null
            scheduleReconnect(why)
        }
    }

    private fun handle(frame: CoreFrame) {
        when (frame) {
            is HelloOk -> {
                val next = acceptHello(point, frame)
                if (next != point) { point = next; store.save(point) }
                live = true; attempt = 0
                onState(LinkState.LIVE, null)
            }
            is Event -> {
                if (!live || frame.seq <= point.lastSeq) return
                try { onEvent(frame) } finally {
                    point = point.copy(lastSeq = frame.seq)
                    store.save(point)
                    socket?.send(FrameCodec.encode(Ack(frame.seq)))
                }
            }
            is Call -> if (live) socket?.send(FrameCodec.encode(tools.handle(frame)))
            is Remark -> if (live) onRemark(frame)
            is Reply -> onReply(frame)
            is Ping -> Unit
        }
    }
}

/** A new epoch or a snapshot resume means our old position means nothing: start counting from 0. */
fun acceptHello(point: ResumePoint, ok: HelloOk): ResumePoint =
    if (ok.epoch != point.epoch || ok.resume == "snapshot") ResumePoint(0, ok.epoch) else point
