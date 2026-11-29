package com.navi.android.core

const val FIRST_DELAY_MS = 1000L
const val MAX_DELAY_MS = 30_000L

/** 1 s doubling to 30 s, shaved by up to a fifth so surfaces do not retry in step (core-link.ts). */
fun backoffDelay(attempt: Int, random: Double): Long {
    val base = minOf(MAX_DELAY_MS, FIRST_DELAY_MS shl minOf(attempt, 10))
    return Math.round(base * (1 - 0.2 * random))
}
