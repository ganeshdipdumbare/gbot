package dev.gbot.app

import android.content.Context
import android.content.Intent
import android.media.MediaPlayer
import android.media.MediaRecorder
import android.os.Build
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice as TtsVoice
import dev.gbot.app.net.Api
import dev.gbot.app.net.VoiceInfo
import dev.gbot.app.voice.KittenTts
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.io.File
import java.util.Locale
import kotlin.coroutines.resume

/**
 * Voice, as on the web: dictation goes to the server's own speech-to-text
 * when it has one, otherwise to the phone's recognizer; reading aloud uses
 * the server's voice when set up, otherwise the best on-device neural system
 * voice (Kitten voice names map to gender). Kitten Mini assets download only
 * from a live call / settings, not on every speak.
 */
class Voice(private val context: Context) {
    private val api: Api get() = GbotApp.instance.api
    private var info: VoiceInfo? = null
    suspend fun info(): VoiceInfo = info ?: runCatching { api.voice() }.getOrDefault(VoiceInfo()).also { info = it }
    fun invalidateInfo() { info = null }

    private var tts: TextToSpeech? = null
    private var ttsReady = CompletableDeferred<Boolean>()
    private var player: MediaPlayer? = null
    private var speakDone: CompletableDeferred<Unit>? = null
    private var mediaDone: ((Unit) -> Unit)? = null
    private var lastVoiceKey: String? = null

    private fun ensureTts(): TextToSpeech {
        tts?.let { return it }
        ttsReady = CompletableDeferred()
        return TextToSpeech(context) { ttsReady.complete(it == TextToSpeech.SUCCESS) }.also { engine ->
            tts = engine
            engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(utteranceId: String?) {}
                override fun onDone(utteranceId: String?) { speakDone?.complete(Unit) }
                @Deprecated("Deprecated in Java")
                override fun onError(utteranceId: String?) { speakDone?.complete(Unit) }
                override fun onError(utteranceId: String?, errorCode: Int) { speakDone?.complete(Unit) }
            })
        }
    }

    /** The phone's voices for your language, on-device ones first. */
    suspend fun systemVoices(): List<TtsVoice> {
        val t = ensureTts()
        if (!ttsReady.await()) return emptyList()
        val lang = Locale.getDefault().language
        return runCatching { t.voices.orEmpty() }.getOrDefault(emptySet())
            .filter { it.locale.language == lang }
            .sortedWith(
                compareBy<TtsVoice>(
                    { it.isNetworkConnectionRequired },
                    { -it.quality },
                    { it.name },
                ),
            )
    }

    /** Speaks [text] and suspends until playback finishes (or is stopped). */
    suspend fun speak(text: String, voice: String?) {
        stop()
        val t = plain(text).take(4000)
        if (t.isEmpty()) return
        if (info().speak) {
            val bytes = api.speak(t, voice?.takeIf { it.isNotEmpty() })
            val f = withContext(Dispatchers.IO) { File.createTempFile("speak", ".audio", context.cacheDir).apply { writeBytes(bytes); deleteOnExit() } }
            suspendCancellableCoroutine { cont ->
                fun finish() {
                    mediaDone = null
                    if (cont.isActive) cont.resume(Unit)
                }
                mediaDone = { finish() }
                val mp = MediaPlayer().apply {
                    setDataSource(f.absolutePath)
                    setOnCompletionListener {
                        it.release(); f.delete()
                        if (player === it) player = null
                        finish()
                    }
                    setOnErrorListener { _, _, _ ->
                        release(); f.delete()
                        if (player === this) player = null
                        finish()
                        true
                    }
                    prepare()
                    start()
                }
                player = mp
                cont.invokeOnCancellation { stop() }
            }
            return
        }
        val engine = ensureTts()
        if (!ttsReady.await()) throw IllegalStateException("No voice is available on this phone")
        pickLocalVoice(engine, voice)
        engine.setSpeechRate(1.02f)
        val done = CompletableDeferred<Unit>()
        speakDone = done
        val queued = engine.speak(t, TextToSpeech.QUEUE_FLUSH, null, "gbot")
        if (queued == TextToSpeech.ERROR) {
            if (speakDone === done) speakDone = null
            return
        }
        try {
            done.await()
        } finally {
            if (speakDone === done) speakDone = null
        }
    }

    private fun pickLocalVoice(engine: TextToSpeech, voice: String?) {
        val key = voice.orEmpty()
        if (key == lastVoiceKey && engine.voice != null) return
        if (!voice.isNullOrEmpty()) {
            val exact = runCatching { engine.voices.find { it.name == voice } }.getOrNull()
            if (exact != null) {
                engine.voice = exact
                lastVoiceKey = key
                return
            }
        }
        val preferFemale = KittenTts.preferFemale(voice)
        val lang = Locale.getDefault().language
        val best = runCatching { engine.voices.orEmpty() }.getOrDefault(emptySet())
            .filter { it.locale.language == lang && !it.isNetworkConnectionRequired }
            .sortedWith(
                compareByDescending<TtsVoice> { it.quality }
                    .thenBy {
                        val n = it.name.lowercase()
                        when (preferFemale) {
                            true -> if (Regex("""(^|[^a-z])female([^a-z]|$)""").containsMatchIn(n) || n.contains("f0") || n.contains("sfg")) 0 else 1
                            false -> if (
                                (n.contains("male") && !n.contains("female")) ||
                                    n.contains("m0") || n.contains("sid")
                            ) 0 else 1
                            null -> 0
                        }
                    }
                    .thenBy { it.name },
            )
            .firstOrNull()
        if (best != null) {
            engine.voice = best
            lastVoiceKey = key
        }
    }

    fun stop() {
        player?.runCatching { stop(); release() }
        player = null
        tts?.stop()
        speakDone?.complete(Unit)
        speakDone = null
        mediaDone?.invoke(Unit)
        mediaDone = null
    }

    companion object {
        fun plain(md: String) = md
            .replace(Regex("```[\\s\\S]*?```"), " (code) ")
            .replace(Regex("`([^`]+)`"), "$1")
            .replace(Regex("\\[([^\\]]+)\\]\\([^)]+\\)"), "$1")
            .replace(Regex("[*_#>|]"), "")
            .trim()
    }
}

/** One dictation: start, then stop to get the words. */
class Dictation(private val context: Context, private val voice: Voice, private val api: Api, private val onText: (String) -> Unit) {
    enum class Mode { Server, Phone, None }
    enum class St { Idle, Listening, Working }

    private val _state = MutableStateFlow(St.Idle)
    val state: StateFlow<St> = _state
    private val _level = MutableStateFlow(0f)
    val level: StateFlow<Float> = _level

    var mode = Mode.None; private set
    private var recorder: MediaRecorder? = null
    private var file: File? = null
    private var recognizer: SpeechRecognizer? = null

    suspend fun prepare(): Mode {
        mode = when {
            voice.info().transcribe -> Mode.Server
            SpeechRecognizer.isRecognitionAvailable(context) -> Mode.Phone
            else -> Mode.None
        }
        return mode
    }

    fun start() {
        when (mode) {
            Mode.Server -> {
                val f = File.createTempFile("dictation", ".m4a", context.cacheDir)
                val r = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(context) else @Suppress("DEPRECATION") MediaRecorder()
                r.setAudioSource(MediaRecorder.AudioSource.MIC)
                r.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
                r.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
                r.setAudioSamplingRate(16000)
                r.setAudioEncodingBitRate(64000)
                r.setOutputFile(f.absolutePath)
                r.prepare()
                r.start()
                recorder = r
                file = f
                _state.value = St.Listening
            }
            Mode.Phone -> {
                val sr = SpeechRecognizer.createSpeechRecognizer(context)
                sr.setRecognitionListener(object : RecognitionListener {
                    override fun onResults(results: Bundle) {
                        results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.let(onText)
                        finishPhone()
                    }
                    override fun onError(error: Int) = finishPhone()
                    override fun onRmsChanged(rmsdB: Float) { _level.value = ((rmsdB + 2f) / 12f).coerceIn(0f, 1f) }
                    override fun onReadyForSpeech(params: Bundle?) {}
                    override fun onBeginningOfSpeech() {}
                    override fun onBufferReceived(buffer: ByteArray?) {}
                    override fun onEndOfSpeech() { _state.value = St.Working }
                    override fun onPartialResults(partialResults: Bundle?) {}
                    override fun onEvent(eventType: Int, params: Bundle?) {}
                })
                sr.startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault().toLanguageTag()))
                recognizer = sr
                _state.value = St.Listening
            }
            Mode.None -> {}
        }
    }

    /** Recording level for the mic button, 0..1; poll while listening. */
    fun sample() {
        recorder?.let { r -> _level.value = (runCatching { r.maxAmplitude }.getOrDefault(0) / 12000f).coerceIn(0f, 1f) }
    }

    suspend fun stop() {
        recognizer?.let { it.stopListening(); _state.value = St.Working; return }
        val r = recorder ?: return
        val f = file
        recorder = null
        runCatching { r.stop() }
        r.release()
        _level.value = 0f
        _state.value = St.Working
        try {
            if (f != null && f.length() > 0) {
                val text = api.transcribe(withContext(Dispatchers.IO) { f.readBytes() }, "audio/mp4")
                if (text.isNotBlank()) onText(text)
            }
        } finally {
            f?.delete()
            _state.value = St.Idle
        }
    }

    private fun finishPhone() {
        recognizer?.destroy()
        recognizer = null
        _level.value = 0f
        _state.value = St.Idle
    }

    fun cancel() {
        recorder?.runCatching { stop(); release() }
        recorder = null
        file?.delete()
        finishPhone()
    }
}
