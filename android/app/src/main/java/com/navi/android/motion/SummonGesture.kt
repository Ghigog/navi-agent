package com.navi.android.motion

/**
 * The summon: raise the phone toward the sky until the screen faces down, then bring it back.
 * Fed the gravity direction as a unit vector in the screen's axes ([ScreenAxes]: x right, y up the
 * picture, z out of the glass: flat and face up is z = 1, face down is z = -1). Pure Kotlin, so it runs
 * on the JVM.
 *
 * It arms only after the phone has been held face up or upright for [ARM_MS], so a phone already
 * lying face down never fires. Face down for longer than [MAX_DOWN_MS] is a phone put down, not a
 * summon, and disarms it until it is held normally again.
 */
class SummonGesture {
    sealed interface Outcome {
        data object None : Outcome
        /** Face down, then back. `downMs` is how long the screen faced down. */
        data class Summon(val downMs: Long) : Outcome
        /** Face down but not a summon; `why` says which rule stopped it. */
        data class Miss(val why: String) : Outcome
    }

    private enum class State { UNARMED, ARMED, DOWN, COOLDOWN }

    private var state = State.UNARMED
    private var since = 0L
    private var normalSince = -1L

    fun sample(gx: Float, gy: Float, gz: Float, at: Long): Outcome {
        val normal = gz > NORMAL_Z
        if (normal) { if (normalSince < 0) normalSince = at } else normalSince = -1L
        when (state) {
            State.UNARMED -> if (normalSince >= 0 && at - normalSince >= ARM_MS) state = State.ARMED
            State.ARMED -> if (gz < DOWN_Z) { state = State.DOWN; since = at }
            State.DOWN -> {
                val down = at - since
                if (down > MAX_DOWN_MS) { state = State.UNARMED; return Outcome.Miss("face down ${down}ms, put down") }
                if (gz > BACK_Z || gy > BACK_Y) {
                    if (down < MIN_DOWN_MS) { state = State.ARMED; return Outcome.Miss("face down only ${down}ms") }
                    state = State.COOLDOWN; since = at
                    return Outcome.Summon(down)
                }
            }
            State.COOLDOWN -> if (at - since >= COOLDOWN_MS) state = if (normal) State.ARMED else State.UNARMED
        }
        return Outcome.None
    }

    companion object {
        /** Face up or upright enough to arm: the screen tipped less than ~107° from the sky. */
        const val NORMAL_Z = -0.3f
        const val ARM_MS = 300L
        /** Screen facing down: ~45° or more below the horizon. */
        const val DOWN_Z = -0.7f
        /** Back: the screen faces up a little, or the phone stands upright. */
        const val BACK_Z = 0.2f
        const val BACK_Y = 0.8f
        const val MIN_DOWN_MS = 80L
        const val MAX_DOWN_MS = 2500L
        const val COOLDOWN_MS = 1500L
    }
}
