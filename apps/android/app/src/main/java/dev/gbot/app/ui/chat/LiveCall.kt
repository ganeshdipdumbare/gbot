package dev.gbot.app.ui.chat

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.animation.core.animateFloatAsState
import dev.gbot.app.GbotApp
import dev.gbot.app.Mode
import dev.gbot.app.data.ChatKey
import dev.gbot.app.data.groupKey
import dev.gbot.app.data.keyOf
import dev.gbot.app.net.Message
import dev.gbot.app.net.json
import dev.gbot.app.net.s
import dev.gbot.app.ui.Icon
import dev.gbot.app.ui.LocalG
import dev.gbot.app.ui.Motion
import dev.gbot.app.ui.T
import dev.gbot.app.ui.tap
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import java.util.Locale

enum class CallPhase { Idle, Listening, Sending, Waiting, Speaking }

/** Cascade voice call: OS STT → send → speak → listen, with barge-in. */
class LiveCallController(
    private val app: GbotApp,
    private val chatKey: ChatKey,
) {
    var active by mutableStateOf(false); private set
    var phase by mutableStateOf(CallPhase.Idle); private set
    var level by mutableFloatStateOf(0f); private set
    var error by mutableStateOf(""); private set
    var downloadNote by mutableStateOf(""); private set

    var botVoice: String? = null
    var onSendText: (String) -> Unit = {}
    var onStop: () -> Unit = {}

    private var recognizer: SpeechRecognizer? = null
    private var restart = false
    private var busy = false
    private var speakJob: Job? = null
    private var lastSpokenId: String? = null
    private val ctx get() = app.applicationContext

    val available: Boolean get() = SpeechRecognizer.isRecognitionAvailable(ctx)

    fun setBusy(v: Boolean) {
        busy = v
        if (active && v && (phase == CallPhase.Listening || phase == CallPhase.Sending)) phase = CallPhase.Waiting
    }

    fun start() {
        if (!available) {
            error = "Voice calls need speech recognition on this phone"
            return
        }
        restart = true
        active = true
        activeChat = chatKey
        error = ""
        lastSpokenId = app.store.now.messages[chatKey].orEmpty()
            .lastOrNull { it.role == "bot" && !it.streaming }?.id
        // Warm on-device TTS; Kitten assets are optional and must not block the call.
        app.scope.launch {
            runCatching { app.voice.systemVoices() }
            if (app.mode == Mode.Local) {
                downloadNote = "Preparing voice…"
                runCatching { app.kitten.ensureReady() }
                if (active) downloadNote = ""
            }
        }
        listen()
    }

    fun hangUp() {
        restart = false
        recognizer?.runCatching { cancel(); destroy() }
        recognizer = null
        speakJob?.cancel()
        app.voice.stop()
        active = false
        if (activeChat == chatKey) activeChat = null
        phase = CallPhase.Idle
        level = 0f
        downloadNote = ""
    }

    companion object {
        /** Chat currently in a live call, so Chat read-aloud does not double-speak. */
        @Volatile var activeChat: ChatKey? = null
    }

    private fun listen() {
        if (!restart || !active) return
        phase = CallPhase.Listening
        recognizer?.runCatching { cancel(); destroy() }
        val sr = SpeechRecognizer.createSpeechRecognizer(ctx)
        sr.setRecognitionListener(object : RecognitionListener {
            override fun onResults(results: Bundle) {
                val text = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim().orEmpty()
                finishListen()
                if (text.isEmpty()) {
                    if (restart) listen()
                    return
                }
                if (busy) {
                    app.voice.stop()
                    onStop()
                }
                phase = CallPhase.Sending
                onSendText(text)
                phase = CallPhase.Waiting
            }
            override fun onError(error: Int) {
                finishListen()
                if (!restart || !active) return
                when (error) {
                    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> {
                        this@LiveCallController.error = "Microphone permission is needed"
                        hangUp()
                    }
                    SpeechRecognizer.ERROR_CLIENT, SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> {
                        app.scope.launch {
                            delay(800)
                            if (restart && active) listen()
                        }
                    }
                    SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> {
                        this@LiveCallController.error = "Speech recognition needs a network"
                        app.scope.launch {
                            delay(1500)
                            if (restart && active) listen()
                        }
                    }
                    else -> app.scope.launch {
                        delay(400)
                        if (restart && active) listen()
                    }
                }
            }
            override fun onRmsChanged(rmsdB: Float) { level = ((rmsdB + 2f) / 12f).coerceIn(0f, 1f) }
            override fun onReadyForSpeech(params: Bundle?) { this@LiveCallController.error = "" }
            override fun onBeginningOfSpeech() {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() { phase = CallPhase.Waiting }
            override fun onPartialResults(partialResults: Bundle?) {}
            override fun onEvent(eventType: Int, params: Bundle?) {}
        })
        // Do not set EXTRA_PREFER_OFFLINE: without an offline language pack many
        // phones fail recognition immediately and the call never hears you.
        sr.startListening(
            Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault().toLanguageTag())
                .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true),
        )
        recognizer = sr
    }

    private fun finishListen() {
        recognizer?.destroy()
        recognizer = null
        level = 0f
    }

    /** Speak a finished bot reply once, then resume listening. */
    fun onBotReply(m: Message) {
        if (!active || !restart) return
        if (m.role != "bot") return
        if (m.id.isNotEmpty() && m.id == lastSpokenId) return
        if (m.id.isNotEmpty()) lastSpokenId = m.id
        val text = m.content.trim()
        if (text.isEmpty()) {
            phase = CallPhase.Listening
            listen()
            return
        }
        phase = CallPhase.Speaking
        recognizer?.runCatching { cancel(); destroy() }
        recognizer = null
        speakJob?.cancel()
        speakJob = app.scope.launch {
            // Some system TTS engines never fire onDone; don't strand the call.
            runCatching {
                withTimeoutOrNull(120_000L) { app.voice.speak(text, botVoice) }
            }
            if (!restart || !active) return@launch
            // Brief pause so TTS fully stops before the mic opens.
            delay(450)
            phase = CallPhase.Listening
            listen()
        }
    }
}

@Composable
fun rememberLiveCall(
    chatKey: ChatKey,
    botVoice: String?,
    onSendText: (String) -> Unit,
    onStop: () -> Unit,
    busy: Boolean,
): LiveCallController {
    val app = GbotApp.instance
    val call = remember(chatKey) { LiveCallController(app, chatKey) }
    call.botVoice = botVoice
    call.onSendText = onSendText
    call.onStop = onStop
    LaunchedEffect(busy) { call.setBusy(busy) }
    LaunchedEffect(chatKey) {
        // Event bus (server SSE + local LocalBrain). Decode Message so omitted
        // default fields (role=bot with encodeDefaults=false) still match.
        launch {
            app.events.bus.collect { e ->
                if (!call.active) return@collect
                if (e.s("type") != "message_done") return@collect
                val raw = e["data"] as? JsonObject ?: return@collect
                val m = runCatching { json.decodeFromJsonElement(Message.serializer(), raw) }.getOrNull() ?: return@collect
                if (m.role != "bot") return@collect
                val k = e.s("groupId")?.let(::groupKey) ?: e.s("botId") ?: keyOf(m)
                if (k != chatKey) return@collect
                call.onBotReply(m)
            }
        }
        // Store backup: local emits can race the collector; finished bot rows
        // in this chat still drive speak.
        app.store.state.collectLatest { s ->
            if (!call.active) return@collectLatest
            val latest = s.messages[chatKey].orEmpty()
                .lastOrNull { it.role == "bot" && !it.streaming && it.content.isNotBlank() }
                ?: return@collectLatest
            call.onBotReply(latest)
        }
    }
    DisposableEffect(call) { onDispose { call.hangUp() } }
    return call
}

@Composable
fun LiveCallButton(call: LiveCallController) {
    if (!call.available) return
    val g = LocalG.current
    val ctx = LocalContext.current
    val ring by animateFloatAsState(1f + call.level * 0.6f, Motion.snap(), label = "callLevel")
    val perm = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        if (ok) call.start() else GbotApp.instance.toast("Voice calls need the microphone", true)
    }
    fun toggle() {
        if (call.active) call.hangUp()
        else if (ctx.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) perm.launch(Manifest.permission.RECORD_AUDIO)
        else call.start()
    }
    Box(Modifier.size(36.dp), contentAlignment = Alignment.Center) {
        if (call.active && call.phase == CallPhase.Listening) {
            Box(Modifier.size(36.dp).scale(ring).clip(CircleShape).background(g.live.copy(alpha = 0.3f)))
        }
        Box(
            Modifier.size(36.dp).clip(CircleShape).background(if (call.active) g.live else Color.Transparent).tap { toggle() },
            contentAlignment = Alignment.Center,
        ) {
            Icon("waveform", size = 18.dp, color = if (call.active) Color.White else g.ink3)
        }
    }
}

@Composable
fun LiveCallOverlay(call: LiveCallController) {
    val g = LocalG.current
    val label = when (call.phase) {
        CallPhase.Listening -> "Listening…"
        CallPhase.Sending, CallPhase.Waiting -> "Thinking…"
        CallPhase.Speaking -> "Speaking…"
        CallPhase.Idle -> "On a call"
    }
    Row(
        Modifier.fillMaxWidth().padding(bottom = 8.dp).clip(RoundedCornerShape(16.dp))
            .background(g.surface).padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(40.dp).clip(CircleShape).background(g.live.copy(alpha = 0.15f)), contentAlignment = Alignment.Center) {
            Icon("waveform", size = 20.dp, color = g.live)
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text("Voice call", style = T.body, color = g.ink)
            Text(call.error.ifEmpty { call.downloadNote.ifEmpty { label } }, style = T.small, color = g.ink3)
        }
        Box(
            Modifier.clip(RoundedCornerShape(50)).background(g.danger).tap { call.hangUp() }.padding(horizontal = 14.dp, vertical = 8.dp),
        ) { Text("Hang up", style = T.small, color = Color.White) }
    }
}
