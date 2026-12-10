package com.navi.android.overlay

import android.annotation.SuppressLint
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import com.navi.android.NaviApp
import com.navi.android.OverlayMetrics
import com.navi.android.fairy.FairyWindow

/**
 * Runs [FairyMotion] against the real window: a frame timer (fast while she moves, slow while she
 * idles), the touch adapter feeding [FairyGestures], and the hide/return calls to the page.
 * Everything here runs on the main thread.
 */
class FairyController(private val app: NaviApp, private val window: FairyWindow) {
    private val main = Handler(Looper.getMainLooper())
    private val clock = SystemClock::uptimeMillis
    private var motion: FairyMotion? = null
    private var gestures: FairyGestures? = null
    private var running = false
    private var wasDrawing = true
    private var lastPos: Vec? = null
    private var screenOn = true
    private var steering = false

    private val longPress = Runnable { gestures?.longPressDue(clock()) }
    private val frame = object : Runnable {
        override fun run() {
            if (!running) return
            val m = motion ?: return
            val f = m.step()
            if (f.drawing != wasDrawing) {
                wasDrawing = f.drawing
                window.visible(f.drawing && screenOn)
            }
            if (f.drawing) {
                window.moveTo(f.x.toInt(), f.y.toInt(), f.alpha)
                if (f.active) window.markActive()
                val p = Vec(f.x, f.y)
                if (p != lastPos) { lastPos = p; app.publishFairyPosition(p) }
            }
            main.postDelayed(this, if (f.active) ACTIVE_TICK_MS else IDLE_TICK_MS)
        }
    }

    fun start() {
        val (w, h) = window.screenSize()
        val size = window.sizePx.toFloat()
        app.fairySizePx = window.sizePx
        val m = FairyMotion(clock, w.toFloat(), h.toFloat(), size).also { motion = it }
        gestures = FairyGestures(ViewConfiguration.get(window.context).scaledTouchSlop.toFloat(), object : FairyGestures.Listener {
            override fun onTap() = app.publishTap()
            override fun onLongPress() = m.hide()
            override fun onDragStart(x: Float, y: Float) = m.dragStart(Vec(x, y))
            override fun onDrag(x: Float, y: Float) = m.dragTo(Vec(x, y))
            override fun onDragEnd() = m.dragEnd()
        })
        window.show(m.position.x.toInt(), m.position.y.toInt(), ::onTouch)
        app.avoidHandler = { box -> main.post { m.avoid(box) } }
        app.flyToHandler = { point -> main.post { m.flyTo(point) } }
        app.pointerHandler = { rel -> window.pointer(rel) }
        app.steerHandler = { v -> main.post { steer(m, v) } }
        app.overlayMetrics = OverlayMetrics(w.toFloat(), h.toFloat(), size, window.context.resources.displayMetrics.density)
        running = true
        main.post(frame)
    }

    /** Tilt's pull; a pull while her frames idle wakes them at once instead of on the next slow tick. */
    private fun steer(m: FairyMotion, v: Vec) {
        val was = steering
        steering = v.x != 0f || v.y != 0f
        m.steer(v)
        if (steering && !was && running) { main.removeCallbacks(frame); main.post(frame) }
    }

    /** The screen turned: her bounds and the pointing metrics follow it. */
    fun resize() {
        val m = motion ?: return
        val (w, h) = window.screenSize()
        m.resize(w.toFloat(), h.toFloat())
        app.overlayMetrics = app.overlayMetrics?.copy(screenW = w.toFloat(), screenH = h.toFloat())
        if (running) { main.removeCallbacks(frame); main.post(frame) }
    }

    /** Screen on/off pauses her frames; it never wakes her while she is hidden. */
    fun screenOn(on: Boolean) {
        screenOn = on
        window.visible(on && wasDrawing)
    }

    fun stop() {
        running = false
        main.removeCallbacksAndMessages(null)
        app.avoidHandler = null
        app.flyToHandler = null
        app.pointerHandler = null
        app.steerHandler = null
        app.overlayMetrics = null
        window.hide()
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun onTouch(@Suppress("UNUSED_PARAMETER") v: View, e: MotionEvent): Boolean {
        val g = gestures ?: return false
        when (e.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                g.down(e.rawX, e.rawY, clock())
                main.postDelayed(longPress, FairyGestures.LONG_PRESS_MS)
            }
            MotionEvent.ACTION_MOVE -> g.move(e.rawX, e.rawY)
            MotionEvent.ACTION_UP -> { main.removeCallbacks(longPress); g.up(clock()) }
            MotionEvent.ACTION_CANCEL -> { main.removeCallbacks(longPress); g.cancel() }
        }
        return true
    }

    private companion object {
        const val ACTIVE_TICK_MS = 16L
        const val IDLE_TICK_MS = 100L
    }
}
