package com.navi.android.overlay

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

class FairyMotionTest {
    private var now = 0L
    private val w = 1080f
    private val h = 2400f
    private val size = 300f
    private val m = FairyMotion({ now }, w, h, size)

    private fun frame(): Frame { now += 16; return m.step() }
    private fun run(ms: Long): List<Frame> = (0 until ms / 16).map { frame() }

    @Test fun dragTrailsTheFingerThenSettlesOnTheLeftEdgeWithinBudgetWithOneOvershoot() {
        run(100)
        val start = m.position
        m.dragStart(Vec(start.x + 50, start.y + 50))
        // finger jumps to the left third; she lags behind it
        val fingerX = 150f
        m.dragTo(Vec(fingerX, start.y + 50))
        val first = frame()
        assertTrue("lags the finger", first.x > fingerX - 50 + 100)
        run(800)
        assertTrue(abs(m.position.x - (fingerX - 50)) < 5)

        m.dragEnd()
        val frames = run(450)
        val xs = frames.map { it.x }
        assertEquals(0f, xs.last() - frames.last().x, 0f)
        val settledAt = frames.indexOfFirst { it.x <= 0.01f && frames.drop(frames.indexOf(it)).all { f -> f.x <= 14.01f } }
        assertTrue(settledAt >= 0)
        assertTrue("at most one overshoot past the edge", xs.min() < 0f && xs.min() >= -14.01f)
        val crossings = xs.zipWithNext().count { (a, b) -> (a >= 0f && b < 0f) || (a < 0f && b >= 0f) }
        assertEquals(2, crossings) // out past the edge once, back once
        // within 450ms of release she is resting on the edge (idle bob moves inward only)
        assertTrue(xs.last() in 0f..6.5f)
    }

    @Test fun settleTargetIsTheNearestEdge() {
        m.dragStart(Vec(600f, 600f)); m.dragTo(Vec(700f, 600f)); run(600); m.dragEnd(); run(450)
        assertTrue("right edge", m.position.x > w - size - 20)
    }

    @Test fun avoidSidestepsBySmallestMoveSmoothly() {
        run(200)
        val before = m.position
        val rect = Box(before.x - 100, before.y - 100, before.x + 400, before.y + 150)
        m.avoid(rect)
        val frames = run(3000)
        var prev = before
        var maxStep = 0f
        for (f in frames) { maxStep = maxOf(maxStep, abs(f.x - prev.x), abs(f.y - prev.y)); prev = Vec(f.x, f.y) }
        assertTrue("no snap, max step $maxStep", maxStep < 40f)
        val end = frames.last()
        assertFalse(Box(end.x, end.y, end.x + size, end.y + size).overlaps(rect))
        // smallest clearing move is vertical here (up needs ~150+... down is 150-ish): not a huge relocation
        assertTrue(abs(end.x - before.x) < 10f || abs(end.y - before.y) < 450f)
        m.avoid(null)
        run(3000)
        assertTrue(abs(m.position.x - before.x) < 10f)
    }

    @Test fun flyToMovesHerBodyThereWithoutSnapping() {
        run(100)
        val frames = ArrayList<Frame>()
        m.flyTo(Vec(500f, 1000f))
        frames += run(2500)
        val steps = frames.zipWithNext().map { (a, b) -> maxOf(abs(b.x - a.x), abs(b.y - a.y)) }
        assertTrue(steps.max() < 60f)
        assertEquals(500f - size / 2, frames.last().x, 3f)
    }

    @Test fun longPressFadesOver300msThenHidesThirtyMinutesThenDriftsBackIn() {
        run(100)
        m.hide()
        val fade = run(300)
        assertEquals(0f, fade.last().alpha, 0.05f)
        assertTrue(fade[5].alpha in 0.1f..0.95f)
        val hiddenStart = now
        val during = run(60_000)
        assertTrue(during.all { !it.drawing })
        assertTrue(m.hidden)
        now = hiddenStart + 30 * 60 * 1000L - 100
        assertFalse("still hidden just before the end", m.step().drawing)
        now += 200
        val back = m.step()
        assertTrue(back.drawing)
        assertEquals(1f, back.alpha, 0f)
        assertTrue("starts off the edge", back.x >= w || back.x <= -size + 1)
        run(2500)
        assertTrue(m.position.x > w - size - 20 && m.position.x < w - size + 20)
    }

    @Test fun idleIsNotActiveButDragIs() {
        run(3000)
        assertFalse(frame().active)
        m.dragStart(Vec(m.position.x + 5, m.position.y + 5))
        assertTrue(frame().active)
    }

    @Test fun tiltRollsHerAcrossTheScreenAndStopsAtTheEdge() {
        run(500)
        val start = m.position
        m.steer(Vec(-1000f, 0f))
        val f = frame()
        assertTrue("steering keeps frames fast", f.active)
        run(500)
        assertTrue(m.position.x < start.x - 300)
        run(3000)
        m.steer(Vec(0f, 0f))
        run(2000)
        // Her window hangs off by its empty margin, so her body reaches the edge.
        assertTrue("held at the edge", m.position.x >= -size * FairyMotion.OVERHANG && m.position.x < -size * FairyMotion.OVERHANG + 10f)
    }

    @Test fun turningTheScreenKeepsHerPlaceInProportion() {
        run(500)
        m.resize(h, w)
        run(2000)
        val cx = m.position.x + size / 2
        assertTrue("still near the right edge", cx > h * 0.8f)
        assertTrue("on screen", m.position.y + size / 2 in 0f..w)
    }
}
