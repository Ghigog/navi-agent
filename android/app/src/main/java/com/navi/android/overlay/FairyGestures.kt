package com.navi.android.overlay

import kotlin.math.hypot

/**
 * Classifies raw touches on her window into tap, drag and long-press. Takes plain numbers (the
 * controller adapts MotionEvent) so it runs on the JVM. Coordinates are raw screen pixels.
 *
 * A move under `slop` is still a tap; 500ms held without moving is a long-press. The controller
 * schedules [longPressDue] for that moment.
 */
class FairyGestures(private val slop: Float, private val listener: Listener) {
    interface Listener {
        fun onTap()
        fun onLongPress()
        fun onDragStart(x: Float, y: Float)
        fun onDrag(x: Float, y: Float)
        fun onDragEnd()
    }

    private enum class State { NONE, PENDING, DRAGGING, SPENT }

    private var state = State.NONE
    private var downX = 0f
    private var downY = 0f
    private var downAt = 0L

    fun down(x: Float, y: Float, at: Long) {
        state = State.PENDING; downX = x; downY = y; downAt = at
    }

    fun move(x: Float, y: Float) {
        when (state) {
            State.PENDING -> if (hypot(x - downX, y - downY) > slop) {
                state = State.DRAGGING
                listener.onDragStart(downX, downY)
                listener.onDrag(x, y)
            }
            State.DRAGGING -> listener.onDrag(x, y)
            else -> {}
        }
    }

    fun up(at: Long) {
        when (state) {
            State.PENDING -> if (at - downAt < LONG_PRESS_MS) listener.onTap()
            State.DRAGGING -> listener.onDragEnd()
            else -> {}
        }
        state = State.NONE
    }

    fun cancel() {
        if (state == State.DRAGGING) listener.onDragEnd()
        state = State.NONE
    }

    /** Called when the long-press timer fires; does nothing if the touch has moved or ended. */
    fun longPressDue(now: Long) {
        if (state == State.PENDING && now - downAt >= LONG_PRESS_MS) {
            state = State.SPENT
            listener.onLongPress()
        }
    }

    companion object { const val LONG_PRESS_MS = 500L }
}
