package com.sillyrealms.android

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.webkit.JavaScriptReplyProxy
import org.json.JSONObject

/** Bound to a single trusted management document by MainActivity. */
class StageSpeech(private val activity: Activity) {
    private class Attempt(val id: String, val language: String, val reply: JavaScriptReplyProxy) {
        var recognizer: SpeechRecognizer? = null
    }
    private var active: Attempt? = null
    private var permissionPending = false

    fun handle(data: JSONObject, reply: JavaScriptReplyProxy) {
        val id = data.optString("id")
        if (id.isEmpty() || id.length > 128) return
        when (data.optString("action")) {
            "start" -> {
                cancel()
                val request = Attempt(id, data.optString("language"), reply)
                active = request
                if (activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) listen(request)
                else if (!permissionPending) {
                    permissionPending = true
                    activity.requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), PERMISSION)
                }
            }
            "stop" -> active?.takeIf { it.id == id }?.let {
                if (it.recognizer == null) finish(it) else it.recognizer?.stopListening()
            }
            "cancel" -> if (active?.id == id) cancel()
        }
    }

    fun permission(granted: Boolean) {
        permissionPending = false
        active?.let { if (granted) listen(it) else finish(it, "voicePermission") }
    }

    private fun emit(item: Attempt, phase: String, key: String? = null, value: Any? = null, confirmedText: String? = null) {
        if (item !== active) return
        val event = JSONObject().put("id", item.id).put("phase", phase)
        if (key != null) event.put(key, value)
        if (confirmedText != null) event.put("confirmedText", confirmedText)
        item.reply.postMessage(event.toString())
    }

    private fun finish(item: Attempt, error: String? = null) {
        if (active !== item) return
        if (error == null) emit(item, "end") else emit(item, "error", "code", error)
        cancel()
    }

    fun cancel() {
        val item = active ?: return
        active = null
        item.recognizer?.cancel()
        item.recognizer?.destroy()
    }

    fun leave() { active?.let { emit(it, "cancelled"); cancel() } }

    private fun listen(item: Attempt) {
        if (!SpeechRecognizer.isRecognitionAvailable(activity)) { finish(item, "voiceUnavailable"); return }
        try {
            val engine = SpeechRecognizer.createSpeechRecognizer(activity)
            item.recognizer = engine
            engine.setRecognitionListener(object : RecognitionListener {
                fun text(bundle: Bundle?, finalResult: Boolean) {
                    bundle?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
                        ?.let { text -> emit(item, "result", "text", text, if (finalResult) text else null) }
                }
                override fun onPartialResults(results: Bundle?) = text(results, false)
                override fun onResults(results: Bundle?) { text(results, true); finish(item) }
                override fun onError(error: Int) = finish(item, when (error) {
                    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "voicePermission"
                    SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> "voiceUnavailable"
                    SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> null
                    else -> "voiceFailed"
                })
                override fun onRmsChanged(rmsdB: Float) { if (rmsdB.isFinite()) emit(item,"level","level",((rmsdB + 2) / 12).coerceIn(0f,1f)) }
                override fun onReadyForSpeech(params: Bundle?) {}
                override fun onBeginningOfSpeech() {}
                override fun onEndOfSpeech() {}
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEvent(eventType: Int, params: Bundle?) {}
            })
            engine.startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, item.language)
                putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            })
        } catch (_: SecurityException) { finish(item,"voicePermission") }
        catch (_: RuntimeException) { finish(item,"voiceFailed") }
    }

    companion object { const val PERMISSION = 4178 }
}
