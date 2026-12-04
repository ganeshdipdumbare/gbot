package dev.gbot.app.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.gbot.app.GbotApp
import dev.gbot.app.net.Bot
import dev.gbot.app.net.Presence
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

fun Modifier.tap(enabled: Boolean = true, onClick: () -> Unit): Modifier = clickable(enabled = enabled, role = Role.Button, onClick = onClick)

/**
 * Press-to-shrink, like the web's whileTap.
 *
 * Both branches go through [combinedClickable] so the press reaches [src]
 * and the shrink actually plays. A hand-rolled detectTapGestures does not
 * emit press interactions, which left every long-pressable row -- the whole
 * roster -- flat on touch and silent to TalkBack.
 */
@Composable
fun Modifier.pressable(enabled: Boolean = true, onLong: (() -> Unit)? = null, onClick: () -> Unit): Modifier {
    val src = remember { MutableInteractionSource() }
    val pressed by src.collectIsPressedAsState()
    val s by animateFloatAsState(if (pressed) 0.96f else 1f, if (pressed) Motion.pressDown else Motion.pressUp, label = "press")
    val haptic = LocalHapticFeedback.current
    return this.scale(s).combinedClickable(
        interactionSource = src,
        indication = null,
        enabled = enabled,
        role = Role.Button,
        onLongClick = onLong?.let { f -> { haptic.performHapticFeedback(HapticFeedbackType.LongPress); f() } },
        onClick = onClick,
    )
}

/**
 * A placeholder that breathes while it waits, so a loading list reads as
 * "on its way" rather than "broken". Alpha only: no layout, no allocation.
 */
@Composable
fun Modifier.shimmer(): Modifier {
    val inf = rememberInfiniteTransition(label = "shimmer")
    val a by inf.animateFloat(1f, 0.45f, infiniteRepeatable(tween(720, easing = FastOutSlowInEasing), RepeatMode.Reverse), label = "a")
    return this.graphicsLayer { alpha = a }
}

enum class Variant { Primary, Soft, Ghost, Danger }

@Composable
fun GButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, variant: Variant = Variant.Primary, enabled: Boolean = true, icon: String? = null, small: Boolean = false) {
    val g = LocalG.current
    val (bg, fg) = when (variant) {
        Variant.Primary -> g.emphasis to g.onEmphasis
        Variant.Soft -> g.surface to g.ink
        Variant.Ghost -> Color.Transparent to g.ink2
        Variant.Danger -> g.danger.copy(alpha = 0.1f) to g.danger
    }
    Row(
        modifier.heightIn(min = if (small) 32.dp else 42.dp).clip(RoundedCornerShape(50)).background(bg)
            .then(if (variant == Variant.Soft) Modifier.border(1.dp, g.line, RoundedCornerShape(50)) else Modifier)
            .pressable(enabled, onClick = onClick).padding(horizontal = if (small) 12.dp else 16.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center,
    ) {
        val c = if (enabled) fg else fg.copy(alpha = 0.4f)
        if (icon != null) { Icon(icon, size = if (small) 14.dp else 16.dp, color = c); Spacer(Modifier.width(6.dp)) }
        Text(text, color = c, fontSize = if (small) 13.sp else 14.5.sp, fontWeight = FontWeight.Medium, maxLines = 1)
    }
}

@Composable
fun IconBtn(icon: String, label: String, onClick: () -> Unit, modifier: Modifier = Modifier, tint: Color = LocalG.current.ink2, filled: Boolean = false, size: Dp = 40.dp, enabled: Boolean = true) {
    val g = LocalG.current
    Box(
        modifier.size(size).clip(CircleShape).background(if (filled) g.surface2 else Color.Transparent)
            .semantics { contentDescription = label }
            .clickable(enabled = enabled, role = Role.Button, onClickLabel = label, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { Icon(icon, size = if (size < 36.dp) 17.dp else 19.dp, color = if (enabled) tint else tint.copy(alpha = 0.35f)) }
}

@Composable
fun Field(
    value: String, onChange: (String) -> Unit, modifier: Modifier = Modifier, placeholder: String = "",
    singleLine: Boolean = true, minLines: Int = 1, password: Boolean = false, mono: Boolean = false,
    keyboard: KeyboardType = KeyboardType.Text, ime: ImeAction = ImeAction.Default, onDone: (() -> Unit)? = null, enabled: Boolean = true,
) {
    val g = LocalG.current
    var show by remember { mutableStateOf(false) }
    val src = remember { MutableInteractionSource() }
    val focused by src.collectIsFocusedAsState()
    val style = TextStyle(color = g.ink, fontSize = 15.sp, lineHeight = 21.sp, fontFamily = if (mono) FontFamily.Monospace else FontFamily.Default)
    BasicTextField(
        value, onChange, enabled = enabled, singleLine = singleLine, minLines = minLines, textStyle = style,
        cursorBrush = SolidColor(g.live),
        visualTransformation = if (password && !show) PasswordVisualTransformation() else VisualTransformation.None,
        keyboardOptions = KeyboardOptions(keyboardType = if (password) KeyboardType.Password else keyboard, imeAction = ime, autoCorrectEnabled = !password && !mono && keyboard == KeyboardType.Text),
        keyboardActions = KeyboardActions(onAny = { onDone?.invoke() }),
        modifier = modifier.fillMaxWidth(),
        interactionSource = src,
        decorationBox = { inner ->
            Row(
                Modifier.fillMaxWidth().heightIn(min = 42.dp).clip(RoundedCornerShape(12.dp)).background(g.surface)
                    .border(1.dp, if (focused) g.ink3 else g.line, RoundedCornerShape(12.dp))
                    .padding(start = 12.dp, end = if (password) 4.dp else 12.dp, top = 10.dp, bottom = 10.dp),
                verticalAlignment = if (singleLine) Alignment.CenterVertically else Alignment.Top,
            ) {
                Box(Modifier.weight(1f)) {
                    if (value.isEmpty()) Text(placeholder, style = style.copy(color = g.ink3))
                    inner()
                }
                if (password) Box(Modifier.size(28.dp).clip(CircleShape).clickable { show = !show }, contentAlignment = Alignment.Center) {
                    Icon(if (show) "eyeOff" else "eye", size = 18.dp, color = g.ink2)
                }
            }
        },
    )
}

@Composable
fun Label(text: String, hint: String? = null) {
    val g = LocalG.current
    Row(Modifier.padding(bottom = 6.dp), verticalAlignment = Alignment.Bottom) {
        Text(text, style = T.label, color = g.ink)
        if (hint != null) Text("  $hint", style = T.tiny, color = g.ink3, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
fun Toggle(checked: Boolean, onChange: (Boolean) -> Unit, enabled: Boolean = true) {
    val g = LocalG.current
    Switch(checked, onChange, enabled = enabled, colors = SwitchDefaults.colors(checkedTrackColor = g.live, checkedThumbColor = Color.White, uncheckedTrackColor = g.line, uncheckedThumbColor = Color.White, uncheckedBorderColor = Color.Transparent))
}

@Composable
fun Chip(label: String, on: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val g = LocalG.current
    Box(
        modifier.height(30.dp).clip(RoundedCornerShape(50)).background(if (on) g.emphasis else g.surface)
            .border(1.dp, if (on) Color.Transparent else g.line, RoundedCornerShape(50)).pressable(onClick = onClick).padding(horizontal = 12.dp),
        contentAlignment = Alignment.Center,
    ) { Text(label, color = if (on) g.onEmphasis else g.ink2, fontSize = 13.sp, fontWeight = FontWeight.Medium, maxLines = 1) }
}

@Composable
fun Panel(modifier: Modifier = Modifier, padding: Dp = 14.dp, content: @Composable ColumnScope.() -> Unit) {
    val g = LocalG.current
    Column(
        modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).border(1.dp, g.line, RoundedCornerShape(16.dp)).padding(padding),
        verticalArrangement = Arrangement.spacedBy(10.dp), content = content,
    )
}

@Composable
fun SectionTitle(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier.padding(start = 2.dp, top = 10.dp), style = T.small.copy(fontWeight = FontWeight.SemiBold), color = LocalG.current.ink2)
}

@Composable
fun ErrorText(text: String?) { if (!text.isNullOrBlank()) Text(text, style = T.small, color = LocalG.current.danger) }

@Composable
fun TopBar(title: String, onBack: (() -> Unit)?, subtitle: String? = null, lead: (@Composable () -> Unit)? = null, actions: @Composable RowScope.() -> Unit = {}) {
    val g = LocalG.current
    Column(Modifier.fillMaxWidth().background(g.bg).statusBarsPadding()) {
        Row(Modifier.fillMaxWidth().height(52.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            if (onBack != null) IconBtn("back", "Back", onBack, tint = g.ink)
            else Spacer(Modifier.width(12.dp))
            if (lead != null) { lead(); Spacer(Modifier.width(8.dp)) }
            Column(Modifier.weight(1f)) {
                Text(title, style = T.body.copy(fontWeight = FontWeight.SemiBold, fontSize = 16.sp, letterSpacing = (-0.2).sp), color = g.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (!subtitle.isNullOrEmpty()) Text(subtitle, style = T.tiny, color = g.ink3, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            actions()
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(g.line.copy(alpha = g.line.alpha * 0.7f)))
    }
}

/**
 * The gbot Crew Mark, matching the app icon: an obsidian tile holding the
 * white arch main bot with solid pill eyes and colorful teammates (mint,
 * coral, grape) peeking behind. Tap it and it hops; at rest it sits still.
 */
@Composable
fun GbotLogo(size: Int = 30, onClick: (() -> Unit)? = null) {
    val g = LocalG.current
    val hop = remember { Animatable(1f) }
    val scope = rememberCoroutineScope()
    Box(
        Modifier.size(maxOf(44, size).dp)
            .pressable { scope.launch { hop.snapTo(0f); hop.animateTo(1f, tween(560, easing = LinearEasing)) }; onClick?.invoke() }
            .semantics { contentDescription = "gbot" },
        contentAlignment = Alignment.Center,
    ) {
        val h = hop.value
        val air = ((h - 0.10f) / 0.62f).coerceIn(0f, 1f)
        val up = if (h > 0.10f && h < 0.72f) 0.20f * (4f * air * (1f - air)) else 0f
        val squash = if (h >= 1f) 0f else keyframe(h, 0f to 0f, .09f to 1f, .2f to 0f, .7f to 0f, .78f to 1f, 1f to 0f)
        Box(
            Modifier.size(size.dp).graphicsLayer {
                translationY = -up * this.size.height
                scaleX = 1f + 0.10f * squash
                scaleY = 1f - 0.10f * squash
                transformOrigin = TransformOrigin(0.5f, 1f)
            },
        ) {
            Canvas(Modifier.matchParentSize()) {
                val unit = this.size.minDimension / 120f
                withTransform({ scale(unit, unit, Offset.Zero) }) {
                    val r = CornerRadius(28f)
                    val tile = Path().apply {
                        addRoundRect(RoundRect(Rect(0f, 0f, 120f, 120f), r))
                    }
                    // Light paper: soft contact shadow so the tile sits on the page.
                    if (!g.dark) withTransform({ scale(0.94f, 0.28f, Offset(60f, 120f)) }) {
                        drawCircle(
                            Brush.radialGradient(
                                0f to Color.Black.copy(alpha = 0.22f), 0.6f to Color.Black.copy(alpha = 0.08f),
                                1f to Color.Transparent, center = Offset(60f, 122f), radius = 60f,
                            ),
                            60f, Offset(60f, 122f),
                        )
                    }
                    drawPath(
                        tile,
                        Brush.verticalGradient(
                            0f to Color(0xFF202024),
                            1f to Color(0xFF111113),
                            startY = 0f, endY = 120f,
                        ),
                    )
                    clipPath(tile) {
                        // Back-left teammate: mint circle
                        drawCircle(
                            Brush.verticalGradient(listOf(Color(0xFF4ADEA8), Color(0xFF1FA876)), startY = 35f, endY = 75f),
                            radius = 20f, center = Offset(37f, 55f),
                        )
                        // Back-right teammate: coral rounded square
                        drawRoundRect(
                            Brush.verticalGradient(listOf(Color(0xFFFF8368), Color(0xFFEB5336)), startY = 34f, endY = 70f),
                            topLeft = Offset(64f, 34f), size = Size(36f, 36f), cornerRadius = CornerRadius(12f),
                        )
                        // Top-center teammate: grape circle
                        drawCircle(
                            Brush.verticalGradient(listOf(Color(0xFF9F7AEA), Color(0xFF7C3AED)), startY = 18.5f, endY = 47.5f),
                            radius = 14.5f, center = Offset(60f, 33f),
                        )
                        // Subtle drop shadow behind hero arch
                        val archShadow = Path().apply {
                            moveTo(33f, 99f); lineTo(33f, 69f)
                            cubicTo(33f, 52f, 45f, 41f, 60f, 41f)
                            cubicTo(75f, 41f, 87f, 52f, 87f, 69f)
                            lineTo(87f, 99f)
                            cubicTo(87f, 101.5f, 85f, 103f, 82.5f, 103f)
                            lineTo(37.5f, 103f)
                            cubicTo(35f, 103f, 33f, 101.5f, 33f, 99f)
                            close()
                        }
                        drawPath(archShadow, Color.Black.copy(alpha = 0.32f))
                        // Foreground hero: white arch
                        val arch = Path().apply {
                            moveTo(33f, 95f); lineTo(33f, 66f)
                            cubicTo(33f, 49f, 45f, 38f, 60f, 38f)
                            cubicTo(75f, 38f, 87f, 49f, 87f, 66f)
                            lineTo(87f, 95f)
                            cubicTo(87f, 98f, 84.8f, 100f, 81.8f, 100f)
                            lineTo(38.2f, 100f)
                            cubicTo(35.2f, 100f, 33f, 98f, 33f, 95f)
                            close()
                        }
                        drawPath(
                            arch,
                            Brush.verticalGradient(listOf(Color.White, Color(0xFFE6E5E0)), startY = 38f, endY = 100f),
                        )
                        // Pill eyes matching gbot character rig
                        drawRoundRect(Color(0xFF16131C), Offset(47.2f, 59.4f), Size(7.6f, 15.2f), CornerRadius(3.8f))
                        drawRoundRect(Color(0xFF16131C), Offset(65.2f, 59.4f), Size(7.6f, 15.2f), CornerRadius(3.8f))
                    }
                    drawPath(tile, Color.White.copy(alpha = 0.11f), style = Stroke(1.8f))
                }
            }
        }
    }
}

/** Piecewise-linear keyframes: (at, value) pairs. */
private fun keyframe(p: Float, vararg k: Pair<Float, Float>): Float {
    for (i in 1 until k.size) if (p <= k[i].first) {
        val (a, va) = k[i - 1]; val (b, vb) = k[i]
        return va + (vb - va) * ((p - a) / (b - a)).coerceIn(0f, 1f)
    }
    return k.last().second
}

/** A titled screen with a scrolling body that stays clear of the keyboard. */
@Composable
fun Screen(title: String, onBack: (() -> Unit)?, subtitle: String? = null, actions: @Composable RowScope.() -> Unit = {}, footer: (@Composable () -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    val g = LocalG.current
    Column(Modifier.fillMaxSize().background(g.bg).imePadding()) {
        TopBar(title, onBack, subtitle, actions = actions)
        Column(
            Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(top = 14.dp, bottom = 28.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp), content = content,
        )
        if (footer != null) Column(Modifier.fillMaxWidth().background(g.bg)) {
            Box(Modifier.fillMaxWidth().height(1.dp).background(g.line.copy(alpha = g.line.alpha * 0.7f)))
            Box(Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 16.dp, vertical = 10.dp)) { footer() }
        }
        else Spacer(Modifier.navigationBarsPadding())
    }
}

@Composable
fun Empty(text: String, seed: String = "empty-int") {
    Column(Modifier.fillMaxWidth().padding(vertical = 24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Gbot(dev.gbot.app.net.Look(shape = "cloud", hue = "cream", eyes = "dot"), seed, 52, mood = "sleepy")
        Spacer(Modifier.height(8.dp))
        Text(text, style = T.small, color = LocalG.current.ink2)
    }
}

/**
 * A centred card over the screen, for a short form or a step in progress.
 * It scrolls when tall and stays clear of the keyboard, so a form opened
 * from far down a list is never out of view.
 */
@Composable
fun Popup(onDismiss: () -> Unit, dismissable: Boolean = true, content: @Composable ColumnScope.() -> Unit) {
    val g = LocalG.current
    androidx.compose.ui.window.Dialog(
        onDismissRequest = onDismiss,
        properties = androidx.compose.ui.window.DialogProperties(dismissOnBackPress = dismissable, dismissOnClickOutside = dismissable, usePlatformDefaultWidth = false),
    ) {
        Box(Modifier.fillMaxSize().imePadding().padding(20.dp), contentAlignment = Alignment.Center) {
            Column(
                Modifier.widthIn(max = 480.dp).fillMaxWidth().clip(RoundedCornerShape(22.dp))
                    .background(if (g.dark) Color(0xFF262626) else Color.White)
                    .verticalScroll(rememberScrollState()).padding(18.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                content = content,
            )
        }
    }
}

@Composable
fun Confirm(
    title: String, text: String, confirm: String, onConfirm: () -> Unit, onDismiss: () -> Unit, danger: Boolean = true,
    extra: (@Composable () -> Unit)? = null,
) {
    val g = LocalG.current
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title, style = T.h2) },
        text = {
            androidx.compose.foundation.layout.Column(verticalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(14.dp)) {
                Text(text, style = T.body, color = g.ink2)
                extra?.invoke()
            }
        },
        confirmButton = { TextButton({ onDismiss(); onConfirm() }) { Text(confirm, color = if (danger) g.danger else g.ink, fontWeight = FontWeight.SemiBold) } },
        dismissButton = { TextButton(onDismiss) { Text("Cancel", color = g.ink2) } },
        containerColor = if (g.dark) Color(0xFF2A2A2A) else Color.White,
    )
}

/** Runs a server call; shows a toast on success (if given) and on failure. */
fun CoroutineScope.attempt(ok: String? = null, fail: String? = null, block: suspend () -> Unit) = launch {
    try { block(); if (ok != null) GbotApp.instance.toast(ok) }
    catch (e: Exception) { GbotApp.instance.toast(e.message ?: fail ?: "Something went wrong", error = true) }
}

// Presence and time, as the web shows them.
val presenceText = mapOf("idle" to "", "thinking" to "Thinking…", "working" to "Working…", "waiting" to "Needs you", "blocked" to "Stuck", "done" to "Done!")

fun moodOf(p: Presence?, bot: Bot? = null, nowMs: Long = System.currentTimeMillis()): String {
    val s = p?.state ?: "idle"
    if (s != "idle") return s
    val last = bot?.lastMessage?.createdAt ?: bot?.createdAt
    val at = last?.let { runCatching { Instant.parse(it) }.getOrNull() }
    if (at != null && Duration.between(at, Instant.ofEpochMilli(nowMs)).toHours() > 12) return "sleepy"
    return "idle"
}

fun parseTime(iso: String?): Instant? = iso?.let { runCatching { Instant.parse(it) }.getOrNull() ?: runCatching { java.time.OffsetDateTime.parse(it).toInstant() }.getOrNull() }

/** Now, in millis, nudged forward every 30s by [NowTicker]. */
val LocalNow = compositionLocalOf { System.currentTimeMillis() }

/** Keeps every relative time under it honest without a timer per row. */
@Composable
fun NowTicker(content: @Composable () -> Unit) {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(30_000)
            now = System.currentTimeMillis()
        }
    }
    CompositionLocalProvider(LocalNow provides now, content = content)
}

/** Roster timestamp: clock time today, "Yesterday", or "MMM d". */
@Composable
fun timeAgoLive(iso: String?): String {
    val now = LocalNow.current
    return remember(iso, now) { timeAgo(iso, now) }
}

fun timeAgo(iso: String?, nowMs: Long = System.currentTimeMillis()): String {
    val at = parseTime(iso) ?: return ""
    val z = ZoneId.systemDefault()
    val day = at.atZone(z).toLocalDate()
    val today = Instant.ofEpochMilli(nowMs).atZone(z).toLocalDate()
    return when {
        day == today -> DateTimeFormatter.ofPattern("H:mm").withZone(z).format(at)
        day == today.minusDays(1) -> "Yesterday"
        else -> DateTimeFormatter.ofPattern("MMM d").withZone(z).format(at)
    }
}

fun stampOf(iso: String): String {
    val at = parseTime(iso) ?: return ""
    val z = ZoneId.systemDefault()
    val today = at.atZone(z).toLocalDate() == java.time.LocalDate.now(z)
    return if (today) DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withZone(z).format(at)
    else DateTimeFormatter.ofPattern("EEE, MMM d · h:mm a").withZone(z).format(at)
}

val PaddingNone = PaddingValues(0.dp)
