package com.navi.android.bubble

import android.view.WindowManager
import com.navi.android.core.Event
import com.navi.android.core.Remark
import com.navi.android.core.RemarkChoice
import com.navi.android.overlay.Vec
import org.junit.Assert.*
import org.junit.Test

class BubbleTest {
    private fun event(type: String, text: String) = Event(1, 0, 0, type, """{"type":"$type","text":"$text"}""")

    private class FakeTimer : Timer {
        val tasks = mutableListOf<Pair<Long, () -> Unit>>()
        override fun after(ms: Long, task: () -> Unit): () -> Unit {
            val entry = ms to task
            tasks += entry
            return { tasks.remove(entry) }
        }
        fun fire() { val t = tasks.toList(); tasks.clear(); t.forEach { it.second() } }
    }

    private class FakeView : BubbleView {
        val log = mutableListOf<String>()
        override fun show(spec: BubbleSpec) { log += "show:${spec.text}" }
        override fun hide() { log += "hide" }
    }

    @Test fun remarkAndReminderEventsBecomeBubbles() {
        val remark = BubblePolicy.forEvent(event("remark", "hi"))!!
        assertEquals("hi", remark.text)
        assertEquals(listOf("Thanks", "Not now", "Stop"), remark.buttons.map { it.label })
        val reminder = BubblePolicy.forEvent(event("reminder", "call mum"))!!
        assertEquals("⏰ call mum", reminder.text)
        assertTrue(reminder.buttons.isEmpty())
    }

    @Test fun otherEventsAndEmptyTextAreNotBubbles() {
        assertNull(BubblePolicy.forEvent(event("delta", "x")))
        assertNull(BubblePolicy.forEvent(event("remark", "")))
    }

    @Test fun remarkFrameKeepsCoreChoicesAndIdUpToThree() {
        val spec = BubblePolicy.forRemark(Remark("r1", "hey", List(4) { RemarkChoice("ack", "b$it") }))
        assertEquals("r1", spec.remarkId)
        assertEquals(3, spec.buttons.size)
    }

    @Test fun windowIsNeverFocusable() {
        assertTrue(BubbleSpecs.WINDOW_FLAGS and WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE != 0)
        assertTrue(BubbleSpecs.WINDOW_FLAGS and WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL != 0)
    }

    @Test fun dismissesItselfAfterThirtySeconds() {
        val timer = FakeTimer(); val view = FakeView()
        val c = BubbleController(view, timer) { _, _ -> }
        c.show(BubbleSpec("a", emptyList()))
        assertEquals(BubbleSpecs.VISIBLE_MS, timer.tasks.single().first)
        timer.fire()
        assertEquals(listOf("show:a", "hide"), view.log)
    }

    @Test fun notNowSendsDismissAndHides() {
        val timer = FakeTimer(); val view = FakeView(); val sent = mutableListOf<Pair<String, String?>>()
        val c = BubbleController(view, timer) { a, id -> sent += a to id }
        c.show(BubblePolicy.forRemark(Remark("r9", "t", listOf(RemarkChoice("dismiss", "Not now")))))
        c.press("dismiss")
        assertEquals(listOf("dismiss" to "r9"), sent)
        assertEquals("hide", view.log.last())
        assertTrue(timer.tasks.isEmpty())
    }

    @Test fun newBubbleReplacesOldAndRestartsTheClock() {
        val timer = FakeTimer(); val view = FakeView()
        val c = BubbleController(view, timer) { _, _ -> }
        c.show(BubbleSpec("a", emptyList())); c.show(BubbleSpec("b", emptyList()))
        assertEquals(1, timer.tasks.size)
        timer.fire()
        assertEquals(listOf("show:a", "show:b", "hide"), view.log)
    }

    @Test fun pressWithNothingShowingSendsNothing() {
        val sent = mutableListOf<String>()
        BubbleController(FakeView(), FakeTimer()) { a, _ -> sent += a }.press("ack")
        assertTrue(sent.isEmpty())
    }

    @Test fun staysBesideHerAndInsideTheScreen() {
        // 390 x 800 phone, 120px fairy at the right edge, near the bottom.
        val p = bubblePosition(Vec(270f, 650f), 120f, 280f, 100f, 390f, 800f, 8f)
        assertTrue(p.x >= 8f && p.x + 280f <= 390f - 8f)
        assertTrue(p.y + 100f <= 650f)          // flipped above her: no room below
        val top = bubblePosition(Vec(0f, 0f), 120f, 280f, 100f, 390f, 800f, 8f)
        assertEquals(128f, top.y, 0f)           // below her
        assertEquals(8f, top.x, 0f)
    }

    @Test fun presenceIsSentEveryFifteenSecondsOnlyWhileUsable() {
        val timer = FakeTimer(); var usable = true; var sent = 0
        val r = PresenceReporter(timer, { usable }) { sent++ }
        r.start()
        assertEquals(1, sent); assertEquals(15_000L, timer.tasks.single().first)
        usable = false; timer.fire()
        assertEquals(1, sent)
        usable = true; timer.fire()
        assertEquals(2, sent)
        r.stop()
        assertTrue(timer.tasks.isEmpty())
    }
}
