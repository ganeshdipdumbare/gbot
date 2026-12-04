package dev.gbot.app.voice

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * KittenTTS Mini (~80–160 MB ONNX) for on-device, human-ish speech.
 *
 * Downloads model assets on first use into app files. Full IPA→ONNX
 * synthesis needs a native phonemizer (espeak); until that lands, [ready]
 * means assets are cached and [Voice] prefers the best on-device neural
 * system voice while keeping Kitten voice names (Bella, Jasper, …).
 */
class KittenTts(private val context: Context) {
    enum class Status { Missing, Downloading, Ready, Failed }

    data class Progress(val status: Status, val fraction: Float = 0f, val error: String? = null)

    private val dir = File(context.filesDir, "kitten-tts-mini").apply { mkdirs() }
    private val onnx = File(dir, "kitten_tts_mini_v0_1.onnx")
    private val voicesFile = File(dir, "voices.npz")
    private val config = File(dir, "config.json")

    private val _progress = MutableStateFlow(
        when {
            onnx.isFile && voicesFile.isFile && onnx.length() > 1_000_000L -> Progress(Status.Ready, 1f)
            else -> Progress(Status.Missing)
        },
    )
    val progress: StateFlow<Progress> = _progress

    val ready: Boolean get() = _progress.value.status == Status.Ready

    private val mu = Mutex()
    private val http = OkHttpClient.Builder()
        .connectTimeout(30, TimeUnit.SECONDS)
        .readTimeout(10, TimeUnit.MINUTES)
        .build()

    /** Bella / Jasper / Luna / Bruno / Rosie / Hugo / Kiki / Leo */
    val voiceNames: List<String> = VOICES

    suspend fun ensureReady(): Boolean = withContext(Dispatchers.IO) {
        mu.withLock {
            if (ready) return@withContext true
            _progress.value = Progress(Status.Downloading, 0f)
            try {
                download(BASE + "config.json", config)
                download(BASE + "voices.npz", voicesFile) { f -> _progress.value = Progress(Status.Downloading, 0.15f + f * 0.1f) }
                download(BASE + "kitten_tts_mini_v0_1.onnx", onnx) { f -> _progress.value = Progress(Status.Downloading, 0.25f + f * 0.75f) }
                if (!onnx.isFile || onnx.length() < 1_000_000L) error("model incomplete")
                _progress.value = Progress(Status.Ready, 1f)
                true
            } catch (e: Exception) {
                _progress.value = Progress(Status.Failed, error = e.message ?: "Couldn't download KittenTTS")
                false
            }
        }
    }

    private fun download(url: String, dest: File, onFrac: ((Float) -> Unit)? = null) {
        if (dest.isFile && dest.length() > 0 && (dest.name != "kitten_tts_mini_v0_1.onnx" || dest.length() > 1_000_000L)) {
            onFrac?.invoke(1f)
            return
        }
        val tmp = File(dest.absolutePath + ".part")
        val req = Request.Builder().url(url).header("User-Agent", "gbot-android").build()
        http.newCall(req).execute().use { res ->
            if (!res.isSuccessful) error("download ${res.code}")
            val body = res.body ?: error("empty body")
            val total = body.contentLength().takeIf { it > 0 } ?: -1L
            tmp.outputStream().use { out ->
                body.byteStream().use { inp ->
                    val buf = ByteArray(64 * 1024)
                    var read = 0L
                    while (true) {
                        val n = inp.read(buf)
                        if (n < 0) break
                        out.write(buf, 0, n)
                        read += n
                        if (total > 0) onFrac?.invoke((read.toFloat() / total).coerceIn(0f, 1f))
                    }
                }
            }
        }
        if (!tmp.renameTo(dest)) {
            dest.delete()
            tmp.copyTo(dest, overwrite = true)
            tmp.delete()
        }
        onFrac?.invoke(1f)
    }

    companion object {
        private const val BASE = "https://huggingface.co/KittenML/kitten-tts-mini-0.1/resolve/main/"
        val VOICES = listOf("Bella", "Jasper", "Luna", "Bruno", "Rosie", "Hugo", "Kiki", "Leo")

        /** Map a Kitten (or bot) voice name onto preferred Android TTS traits. */
        fun preferFemale(name: String?): Boolean? = when (name?.lowercase()) {
            "bella", "luna", "rosie", "kiki" -> true
            "jasper", "bruno", "hugo", "leo" -> false
            else -> null
        }
    }
}
