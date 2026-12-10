package com.navi.android.chat

import com.navi.android.core.LinkState
import com.navi.android.overlay.Box
import com.navi.android.overlay.Vec
import org.junit.Assert.*
import org.junit.Test

class ChatStateTest {
    @Test fun startsClosedAndUnfocusable() {
        val s = ChatState()
        assertFalse(s.isOpen); assertFalse(s.focusable)
    }

    @Test fun tapOpensAndTappingAgainCloses() {
        val s = ChatState()
        s.toggle(); assertTrue(s.isOpen); assertTrue(s.focusable)
        s.toggle(); assertFalse(s.isOpen); assertFalse(s.focusable)
    }

    @Test fun backClosesAndStaysClosed() {
        val s = ChatState().apply { open() }
        s.close(); s.close()
        assertFalse(s.isOpen)
    }

    @Test fun inputIsEnabledOnlyWhileLinkIsLive() {
        val s = ChatState()
        assertFalse(s.inputEnabled)
        s.onLink(LinkState.LIVE); assertTrue(s.inputEnabled)
        s.onLink(LinkState.RECONNECTING); assertFalse(s.inputEnabled)
        s.onLink(LinkState.LIVE); assertTrue(s.inputEnabled)
    }

    @Test fun linkStateDoesNotOpenOrCloseThePanel() {
        val s = ChatState().apply { open() }
        s.onLink(LinkState.RECONNECTING)
        assertTrue(s.isOpen)
    }

    @Test fun panelSitsAtTheTopOfAPhoneScreenBelowTheStatusBarWithinItsWidth() {
        val p = panelFrame(1080, 2400, 3f)
        assertEquals(TOP_DP * 3f, p.top, 0.01f)
        assertTrue(p.bottom < 2400f * 0.7f)
        assertTrue(p.left >= 0f && p.right <= 1080f)
        assertEquals(1080f / 2, (p.left + p.right) / 2, 0.01f)
    }

    @Test fun panelIsCappedOnWideScreens() {
        assertEquals(MAX_WIDTH_DP * 2f, panelFrame(2000, 1200, 2f).width, 0.01f)
    }

    @Test fun clearOfDetectsOverlap() {
        val panel = Box(0f, 1000f, 500f, 2000f)
        assertTrue(fairyClearOf(panel, Vec(10f, 100f), 100f))
        assertFalse(fairyClearOf(panel, Vec(10f, 950f), 100f))
    }
}
