package com.navi.android.capture

import android.content.Context
import android.content.Intent
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

/**
 * Hands one capture round from the tool thread to the translucent consent activity and the
 * foreground service, and back. Android 14 wants consent per capture, so every [grab] opens the
 * activity; nothing starts a projection otherwise.
 */
class CaptureBroker(private val context: Context) : ScreenGrabber {
    override fun grab(timeoutMs: Long): GrabResult {
        val pending = CompletableFuture<GrabResult>()
        synchronized(lock) {
            if (current != null) return GrabResult.Failed("I'm already taking a screenshot.")
            current = pending
        }
        try {
            context.startActivity(Intent(context, CaptureActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            return pending.get(timeoutMs, TimeUnit.MILLISECONDS)
        } catch (e: TimeoutException) {
            context.stopService(Intent(context, CaptureService::class.java))
            return GrabResult.Failed("the screenshot took too long")
        } catch (e: Exception) {
            return GrabResult.Failed("I couldn't start the screenshot.")
        } finally {
            synchronized(lock) { current = null }
        }
    }

    companion object {
        private val lock = Any()
        private var current: CompletableFuture<GrabResult>? = null

        internal fun complete(result: GrabResult) { synchronized(lock) { current }?.complete(result) }
    }
}
