package com.navi.android.chat

import com.navi.android.core.LinkState
import com.navi.android.overlay.Box
import com.navi.android.overlay.Vec

/**
 * What the compact chat is, apart from the views: open or closed, and whether she can be reached.
 * The window is focusable only while open; the input is enabled only while the link is live
 * (ADR 0002 § 8), so a draft typed before a drop stays in the box but cannot be sent.
 */
class ChatState {
    var isOpen = false
        private set
    var link = LinkState.CONNECTING
        private set

    val focusable get() = isOpen
    val inputEnabled get() = link == LinkState.LIVE

    fun open() { isOpen = true }
    fun close() { isOpen = false }
    /** A tap on her: opens the chat, or closes it if it is already up. */
    fun toggle() { isOpen = !isOpen }
    fun onLink(state: LinkState) { link = state }
}

/**
 * The compact panel at its tallest: phone width, at the top of the screen below the status bar,
 * where the keyboard never covers it. The window is shrunk to the glass that is showing. Screen pixels.
 */
fun panelFrame(screenW: Int, screenH: Int, density: Float): Box {
    val margin = 8 * density
    val width = minOf(screenW - 2 * margin, MAX_WIDTH_DP * density)
    val height = screenH * 0.55f
    val left = (screenW - width) / 2f
    val top = TOP_DP * density
    return Box(left, top, left + width, top + height)
}

/** Where to put the panel so she stays beside it: the panel is bottom-anchored; she moves clear of it. */
fun fairyClearOf(panel: Box, fairy: Vec, size: Float): Boolean =
    !Box(fairy.x, fairy.y, fairy.x + size, fairy.y + size).overlaps(panel)

const val MAX_WIDTH_DP = 420f
/** Below the status bar. */
const val TOP_DP = 32f
