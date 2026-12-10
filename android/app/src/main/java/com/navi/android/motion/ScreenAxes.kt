package com.navi.android.motion

/**
 * Gravity in the phone's own axes, turned into the screen's axes as the screen is showing now
 * (x right, y up the picture, z out of the glass), so tilt and the summon read the same in portrait
 * and in either landscape. `rotation` is `Display.getRotation()`: 0, 1 (90), 2 (180), 3 (270).
 */
object ScreenAxes {
    fun toScreen(rotation: Int, gx: Float, gy: Float, gz: Float): FloatArray = when (rotation and 3) {
        // Turned a quarter anticlockwise: the phone's right edge is the picture's top.
        1 -> floatArrayOf(-gy, gx, gz)
        2 -> floatArrayOf(-gx, -gy, gz)
        // Turned a quarter clockwise: the phone's left edge is the picture's top.
        3 -> floatArrayOf(gy, -gx, gz)
        else -> floatArrayOf(gx, gy, gz)
    }
}
