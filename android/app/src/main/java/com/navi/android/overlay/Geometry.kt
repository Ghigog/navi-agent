package com.navi.android.overlay

/** Plain screen-pixel geometry, so the motion model runs on the JVM without android.graphics. */
data class Vec(val x: Float, val y: Float)

data class Box(val left: Float, val top: Float, val right: Float, val bottom: Float) {
    val width get() = right - left
    val height get() = bottom - top
    fun overlaps(o: Box) = left < o.right && o.left < right && top < o.bottom && o.top < bottom
}
