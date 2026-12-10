package com.navi.android.overlay

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/** One frame of where her window goes. `drawing` is false while she is hidden: no frames run. */
data class Frame(val x: Float, val y: Float, val alpha: Float, val drawing: Boolean, val active: Boolean)

/**
 * How she moves on the phone: idle drift where she rests, rolling where tilt steers her, a drag
 * with a short lag, a settle to the nearest edge, a sidestep and a flight. Pure Kotlin with an
 * injected clock, stepped per frame.
 *
 * Positions are the window's top-left in screen pixels. The easing is `src/shared/motion.ts`'s
 * `ease`: frame-rate independent `1 - exp(-speed * dt)`, never a snap.
 */
class FairyMotion(
    private val clock: () -> Long,
    private var screenW: Float,
    private var screenH: Float,
    private val size: Float,
) {
    private enum class Mode { IDLE, DRAG, SETTLE, FADE_OUT, HIDDEN }

    private var mode = Mode.IDLE
    private var last = clock()
    private var pos = Vec(screenW - size, (screenH - size) / 2)
    private var anchor = pos
    private var flying = false
    private var avoidBox: Box? = null
    private var alpha = 1f
    private var steerVel = Vec(0f, 0f)

    private var dragTarget = pos
    private var vel = Vec(0f, 0f)

    private var settleFrom = pos
    private var settleOver = pos
    private var settleTo = pos
    private var phaseStart = 0L
    private var hiddenUntil = 0L

    val position: Vec get() = pos
    val hidden: Boolean get() = mode == Mode.HIDDEN

    /** Resting on the right edge unless told otherwise; `y` is clamped onto the screen. */
    fun placeAt(x: Float, y: Float) {
        pos = clampToScreen(Vec(x, y)); anchor = pos
    }

    fun avoid(rect: Box?) { avoidBox = rect }

    /** The screen turned: she keeps her place in proportion to its width and height. */
    fun resize(w: Float, h: Float) {
        if (w == screenW && h == screenH) return
        val oldW = screenW; val oldH = screenH
        screenW = w; screenH = h
        fun scaled(p: Vec) = clampToScreen(Vec((p.x + size / 2) / oldW * w - size / 2, (p.y + size / 2) / oldH * h - size / 2))
        pos = scaled(pos); anchor = scaled(anchor); dragTarget = scaled(dragTarget); settleTo = scaled(settleTo); settleOver = settleTo
    }

    /** Fly so that her body (the window's centre) lands on `point`; used by pointing. */
    fun flyTo(point: Vec) {
        if (mode != Mode.IDLE) return
        anchor = clampToScreen(Vec(point.x - size / 2, point.y - size / 2))
        flying = true
    }

    /** Tilt's pull, in pixels per second: while idle her resting place rolls this way, across the screen. */
    fun steer(velocity: Vec) { steerVel = velocity }

    /** `finger` is the raw touch position; she keeps the offset she was grabbed at. */
    fun dragStart(finger: Vec) {
        if (mode != Mode.IDLE) return
        grab = Vec(finger.x - pos.x, finger.y - pos.y)
        dragTarget = pos; vel = Vec(0f, 0f); flying = false
        mode = Mode.DRAG
    }

    fun dragTo(finger: Vec) {
        if (mode == Mode.DRAG) dragTarget = clampToScreen(Vec(finger.x - grab.x, finger.y - grab.y))
    }

    /** Let go: settle to the nearest side edge, with a soft overshoot. */
    fun dragEnd() {
        if (mode != Mode.DRAG) return
        val toLeft = pos.x + size / 2 < screenW / 2
        val edgeX = if (toLeft) 0f else screenW - size
        val dir = if (edgeX < pos.x) -1f else 1f
        settleFrom = pos
        settleTo = Vec(edgeX, clampY(pos.y))
        settleOver = Vec(edgeX + dir * min(OVERSHOOT_PX, abs(edgeX - pos.x)), settleTo.y)
        phaseStart = clock()
        anchor = settleTo
        mode = Mode.SETTLE
    }

    /** Fade out over 300ms, then stay hidden for `forMs`; she drifts back in from the edge. */
    fun hide(forMs: Long = HIDE_MS) {
        if (mode == Mode.HIDDEN || mode == Mode.FADE_OUT) return
        phaseStart = clock(); hiddenUntil = phaseStart + FADE_MS + forMs
        flying = false; mode = Mode.FADE_OUT
    }

    fun step(): Frame {
        val now = clock()
        val dt = (now - last).coerceIn(0L, MAX_DT_MS)
        last = now
        when (mode) {
            Mode.HIDDEN -> {
                if (now < hiddenUntil) return Frame(pos.x, pos.y, 0f, drawing = false, active = false)
                comeBack()
            }
            Mode.FADE_OUT -> {
                alpha = 1f - ((now - phaseStart).toFloat() / FADE_MS).coerceIn(0f, 1f)
                if (alpha <= 0f) mode = Mode.HIDDEN
            }
            Mode.DRAG -> pos = smoothDamp(dt)
            Mode.SETTLE -> settle(now)
            Mode.IDLE -> idle(now, dt)
        }
        val steering = mode == Mode.IDLE && (steerVel.x != 0f || steerVel.y != 0f)
        val active = mode != Mode.IDLE || flying || steering || dist(pos, target(now)) > ACTIVE_PX
        return Frame(pos.x, pos.y, alpha, drawing = mode != Mode.HIDDEN, active = active)
    }

    // --- idle, avoid, flight -------------------------------------------------------------

    private fun comeBack() {
        val fromLeft = anchor.x + size / 2 < screenW / 2
        pos = Vec(if (fromLeft) -size else screenW, anchor.y)
        alpha = 1f; mode = Mode.IDLE
    }

    private fun idle(now: Long, dt: Long) {
        if (steerVel.x != 0f || steerVel.y != 0f) {
            anchor = clampToScreen(Vec(anchor.x + steerVel.x * dt / 1000f, anchor.y + steerVel.y * dt / 1000f))
            flying = false
        }
        val t = target(now)
        pos = ease(pos, t, dt)
        if (flying && dist(pos, t) < ARRIVE_PX) flying = false
    }

    /**
     * Where she wants to be: the anchor plus drift and bob, or, while a rect is in the way, the
     * anchor pushed clear of it with no drift (drift would carry her back into the rect and make
     * the choice flip frame to frame).
     */
    private fun target(now: Long): Vec {
        val box = avoidBox?.let { Box(it.left - AVOID_MARGIN_PX, it.top - AVOID_MARGIN_PX, it.right + AVOID_MARGIN_PX, it.bottom + AVOID_MARGIN_PX) }
        if (box != null) {
            val pushed = clear(anchor, box)
            if (pushed != anchor) return pushed
        }
        if (flying || mode != Mode.IDLE) return anchor
        val inward = if (anchor.x + size / 2 < screenW / 2) 1f else -1f
        val drifted = Vec(
            anchor.x + inward * BOB_PX * (1 + sin(2 * PI * now / BOB_PERIOD_MS).toFloat()) / 2,
            clampY(anchor.y + DRIFT_PX * sin(2 * PI * now / DRIFT_PERIOD_MS).toFloat()),
        )
        return if (box != null && Box(drifted.x, drifted.y, drifted.x + size, drifted.y + size).overlaps(box)) anchor else drifted
    }

    /** The smallest move of her box that clears `rect`, kept on screen. */
    private fun clear(p: Vec, rect: Box): Vec {
        val me = Box(p.x, p.y, p.x + size, p.y + size)
        if (!me.overlaps(rect)) return p
        val moves = listOf(
            Vec(rect.left - size, p.y), Vec(rect.right, p.y),
            Vec(p.x, rect.top - size), Vec(p.x, rect.bottom),
        ).filter { it.x >= 0 && it.y >= 0 && it.x <= screenW - size && it.y <= screenH - size }
        return moves.minByOrNull { dist(it, p) } ?: p
    }

    // --- drag and settle -----------------------------------------------------------------

    private var grab = Vec(0f, 0f)

    /** Critically damped spring (Unity's SmoothDamp form), ~120ms lag. */
    private fun smoothDamp(dt: Long): Vec {
        val h = dt / 1000f
        val w = 2f / DRAG_LAG_S
        val x = w * h
        val k = 1f / (1f + x + 0.48f * x * x + 0.235f * x * x * x)
        fun axis(p: Float, v: Float, tgt: Float): Pair<Float, Float> {
            val c = p - tgt
            val tmp = (v + w * c) * h
            return Pair(tgt + (c + tmp) * k, (v - w * tmp) * k)
        }
        val (px, vx) = axis(pos.x, vel.x, dragTarget.x)
        val (py, vy) = axis(pos.y, vel.y, dragTarget.y)
        vel = Vec(vx, vy)
        return Vec(px, py)
    }

    /** Out to a small overshoot past the edge, then back onto it; one bump, 440ms in all. */
    private fun settle(now: Long) {
        val e = (now - phaseStart).toInt()
        if (e < SETTLE_OUT_MS) {
            val p = easeOutCubic(e / SETTLE_OUT_MS.toFloat())
            pos = lerp(settleFrom, settleOver, p)
        } else if (e < SETTLE_OUT_MS + SETTLE_BACK_MS) {
            val u = (e - SETTLE_OUT_MS) / SETTLE_BACK_MS.toFloat()
            pos = lerp(settleOver, settleTo, u * u * (3 - 2 * u))
        } else {
            pos = settleTo; mode = Mode.IDLE
        }
    }

    /** Her window may hang off the screen by the empty margin around her body, so she reaches every edge. */
    private val reach get() = size * OVERHANG
    private fun clampY(y: Float) = y.coerceIn(-reach, screenH - size + reach)
    private fun clampToScreen(v: Vec) = Vec(v.x.coerceIn(-reach, screenW - size + reach), clampY(v.y))
    private fun dist(a: Vec, b: Vec) = max(abs(a.x - b.x), abs(a.y - b.y))
    private fun lerp(a: Vec, b: Vec, t: Float) = Vec(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)
    private fun easeOutCubic(t: Float) = 1 - (1 - t) * (1 - t) * (1 - t)

    /** `shared/motion.ts` `ease`, same curve and speed. */
    private fun ease(from: Vec, to: Vec, dtMs: Long): Vec =
        lerp(from, to, (1 - exp(-LERP_SPEED * dtMs / 1000.0)).toFloat())

    companion object {
        const val LERP_SPEED = 6.0
        const val DRAG_LAG_S = 0.12f
        const val SETTLE_OUT_MS = 300
        const val SETTLE_BACK_MS = 140
        const val OVERSHOOT_PX = 14f
        const val FADE_MS = 300L
        const val HIDE_MS = 30 * 60 * 1000L
        const val DRIFT_PX = 40f
        const val DRIFT_PERIOD_MS = 9000.0
        const val BOB_PX = 6f
        const val BOB_PERIOD_MS = 1600.0
        const val AVOID_MARGIN_PX = 16f
        const val ACTIVE_PX = 2f
        /** The share of her window that is empty margin on each side of her body. */
        const val OVERHANG = 0.25f
        const val ARRIVE_PX = 1f
        /** A stalled frame must not teleport her: cap what one step integrates. */
        const val MAX_DT_MS = 50L
    }
}
