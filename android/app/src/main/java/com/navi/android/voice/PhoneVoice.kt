package com.navi.android.voice

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer

/**
 * Talking to her on the phone, with the phone's own recogniser: what is heard goes into the chat's
 * text box ([onHeard]). She does not speak here. She speaks only in her own voice, which lives on
 * the Mac, never in the phone's: her answers show as text (Nico, 10 Dec 2026).
 * Main thread only. Nothing is recorded or kept here; the recogniser is Android's.
 */
class PhoneVoice(
    private val context: Context,
    private val onListening: (Boolean) -> Unit,
    private val onHeard: (text: String, final: Boolean) -> Unit,
) {
    private var recognizer: SpeechRecognizer? = null
    var listening = false
        private set

    fun listen(on: Boolean) = if (on) start() else stop()

    private fun start() {
        if (listening) return
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            context.startActivity(Intent(context, MicPermissionActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            onListening(false)
            return
        }
        if (!SpeechRecognizer.isRecognitionAvailable(context)) {
            onListening(false)
            onHeard("", true)
            return
        }
        val r = recognizer ?: SpeechRecognizer.createSpeechRecognizer(context).also { recognizer = it }
        r.setRecognitionListener(Listener())
        r.startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
        })
        listening = true
        onListening(true)
    }

    /** Stops listening; whatever was heard so far still arrives as the final words. */
    private fun stop() {
        if (!listening) return
        recognizer?.stopListening()
    }

    private fun ended() {
        listening = false
        onListening(false)
    }

    fun release() {
        recognizer?.destroy(); recognizer = null
        listening = false
    }

    private inner class Listener : RecognitionListener {
        override fun onPartialResults(partial: Bundle?) {
            first(partial)?.let { onHeard(it, false) }
        }
        override fun onResults(results: Bundle?) {
            ended()
            onHeard(first(results).orEmpty(), true)
        }
        override fun onError(error: Int) {
            ended()
            onHeard("", true)
        }
        override fun onReadyForSpeech(params: Bundle?) {}
        override fun onBeginningOfSpeech() {}
        override fun onRmsChanged(rmsdB: Float) {}
        override fun onBufferReceived(buffer: ByteArray?) {}
        override fun onEndOfSpeech() {}
        override fun onEvent(eventType: Int, params: Bundle?) {}

        private fun first(b: Bundle?): String? =
            b?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
    }
}

/** Asks for the microphone once, then gets out of the way. Opened when the mic is pressed without it. */
class MicPermissionActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 1)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        finish()
    }
}
