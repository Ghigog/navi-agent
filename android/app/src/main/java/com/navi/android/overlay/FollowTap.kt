package com.navi.android.overlay

/** Where she goes when something is tapped: her centre just above it, or below it near the top. */
object FollowTap {
    fun beside(tapped: Box, screenW: Float, screenH: Float, size: Float): Vec {
        val x = ((tapped.left + tapped.right) / 2).coerceIn(size / 2, screenW - size / 2)
        val above = tapped.top - size * 0.6f
        val y = if (above >= size / 2) above else tapped.bottom + size * 0.6f
        return Vec(x, y.coerceIn(size / 2, screenH - size / 2))
    }
}
