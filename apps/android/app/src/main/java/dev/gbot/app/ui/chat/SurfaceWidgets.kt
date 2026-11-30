package dev.gbot.app.ui.chat

import androidx.a2ui.compose.runtime.A2uiComponentProperties
import androidx.a2ui.compose.runtime.A2uiComponentReference
import androidx.a2ui.compose.runtime.A2uiComponentScope
import androidx.a2ui.compose.runtime.A2uiProperty
import androidx.a2ui.compose.ui.A2uiComponent
import androidx.a2ui.compose.ui.catalog.A2uiBasicCatalogV1
import androidx.a2ui.compose.ui.catalog.A2uiBasicCatalogV1.AccessibilityAttributes
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.gbot.app.ui.G
import dev.gbot.app.ui.LocalG
import dev.gbot.app.ui.T
import dev.gbot.app.ui.expandArcs
import dev.gbot.app.ui.pressable

/*
 * Generic A2UI primitives crafted in gbot's own design language (site/styles.css):
 * crisp elevated --card (#fff / #222) with hairline border and whisper shadow,
 * uppercase monospace kickers & labels, tight-tracked tabular figures,
 * monochrome-first icons in soft squircles, status-dot pills, and one solid
 * ink pill (--emphasis) for active controls.
 */

internal data class ToneColors(
    val dot: Color,
    val fg: Color,
    val soft: Color,
)

internal fun cardBg(g: G): Color = if (g.dark) Color(0xFF222222) else Color.White

private val MonoKicker = TextStyle(
    fontFamily = FontFamily.Monospace,
    fontSize = 10.5.sp,
    lineHeight = 14.sp,
    fontWeight = FontWeight.SemiBold,
    letterSpacing = 0.6.sp,
)

internal fun toneOf(g: G, tone: String?): ToneColors = when (tone?.lowercase()?.trim()) {
    "accent" -> ToneColors(
        dot = g.live,
        fg = g.live,
        soft = g.liveSoft,
    )
    "warm" -> ToneColors(
        dot = g.warning,
        fg = g.warning,
        soft = g.warning.copy(alpha = if (g.dark) 0.16f else 0.10f),
    )
    "cool" -> ToneColors(
        dot = g.accent,
        fg = g.accent,
        soft = g.accent.copy(alpha = if (g.dark) 0.16f else 0.09f),
    )
    "good" -> ToneColors(
        dot = g.success,
        fg = g.success,
        soft = g.success.copy(alpha = if (g.dark) 0.16f else 0.10f),
    )
    "warn" -> ToneColors(
        dot = g.warning,
        fg = g.warning,
        soft = g.warning.copy(alpha = if (g.dark) 0.16f else 0.10f),
    )
    "bad" -> ToneColors(
        dot = g.danger,
        fg = g.danger,
        soft = g.danger.copy(alpha = if (g.dark) 0.16f else 0.10f),
    )
    else -> ToneColors(
        dot = g.ink3,
        fg = g.ink2,
        soft = g.surface,
    )
}

private fun isSemanticTone(tone: String?): Boolean =
    !tone.isNullOrBlank() &&
        !tone.equals("default", ignoreCase = true) &&
        !tone.equals("neutral", ignoreCase = true) &&
        !tone.equals("muted", ignoreCase = true)

private fun Modifier.describedOpt(a: AccessibilityAttributes?): Modifier =
    a?.label?.let { l -> semantics { contentDescription = l } } ?: this

/** Elevated --card container matching gbot.site (--r-card, hairline border, whisper shadow). */
internal object PTonedCard : A2uiComponent {
    private val ToneProp = A2uiProperty.string("tone", required = false)
    override val name = "Card"
    override val description = "A crisp elevated card container."
    override val properties: List<A2uiProperty<*>> = listOf(
        A2uiBasicCatalogV1.Card.ChildProperty,
        ToneProp,
        A2uiBasicCatalogV1.Card.AccessibilityProperty,
    )

    @Composable
    override fun A2uiComponentScope.Content(properties: A2uiComponentProperties, modifier: Modifier) {
        val g = LocalG.current
        val childId = properties[A2uiBasicCatalogV1.Card.ChildProperty] ?: return
        val accessibility = properties.bind(A2uiBasicCatalogV1.Card.AccessibilityProperty)
        val shape = RoundedCornerShape(22.dp)
        val bg = cardBg(g)
        Box(
            modifier
                .fillMaxWidth()
                .shadow(
                    elevation = if (g.dark) 0.dp else 2.dp,
                    shape = shape,
                    ambientColor = Color.Black.copy(alpha = 0.08f),
                    spotColor = Color.Black.copy(alpha = 0.08f),
                )
                .clip(shape)
                .background(bg)
                .border(0.75.dp, g.line, shape)
                .padding(18.dp)
                .describedOpt(accessibility),
        ) {
            Child(A2uiComponentReference(childId))
        }
    }
}

/** Standard A2UI Tabs using gbot.site's ink-pill active state (--emphasis / --on-emphasis). */
internal object PTabs : A2uiBasicCatalogV1.Tabs {
    @Composable
    override fun A2uiComponentScope.TypedContent(
        tabs: List<A2uiBasicCatalogV1.Tabs.Tab>,
        accessibility: AccessibilityAttributes?,
        modifier: Modifier,
    ) {
        if (tabs.isEmpty()) return
        val g = LocalG.current
        var selected by remember(tabs.size) { mutableIntStateOf(0) }
        val idx = selected.coerceIn(0, tabs.lastIndex)
        Column(modifier.fillMaxWidth().describedOpt(accessibility)) {
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                tabs.forEachIndexed { i, tab ->
                    val on = i == idx
                    Box(
                        Modifier
                            .clip(RoundedCornerShape(50))
                            .background(if (on) g.emphasis else g.surface)
                            .pressable(true) { selected = i }
                            .padding(horizontal = 14.dp, vertical = 7.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            tab.title,
                            style = T.tiny.copy(fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.1).sp),
                            color = if (on) g.onEmphasis else g.ink2,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
            Spacer(Modifier.height(14.dp))
            Child(A2uiComponentReference(tabs[idx].childId))
        }
    }
}

/** Monochrome-first icon; lg/xl sizes sit in gbot.site's .app-icon squircle tile. */
internal object PIcon : A2uiComponent {
    private val NameProp = A2uiProperty.dynamicValue("name", required = true)
    private val SizeProp = A2uiProperty.string("size", required = false)
    private val ToneProp = A2uiProperty.string("tone", required = false)

    override val name = "Icon"
    override val description = "A vector icon by semantic name or 24x24 SVG path."
    override val properties: List<A2uiProperty<*>> = listOf(
        NameProp, SizeProp, ToneProp, A2uiBasicCatalogV1.Card.AccessibilityProperty,
    )

    @Composable
    override fun A2uiComponentScope.Content(properties: A2uiComponentProperties, modifier: Modifier) {
        val g = LocalG.current
        val raw = properties.bind(NameProp) ?: return
        val sizeName = properties[SizeProp]?.lowercase()?.trim()
        val tone = properties[ToneProp]
        val accessibility = properties.bind(A2uiBasicCatalogV1.Card.AccessibilityProperty)
        val color = if (isSemanticTone(tone)) toneOf(g, tone).fg else g.ink

        @Composable
        fun DrawGlyph(dp: Dp, mod: Modifier) {
            when (raw) {
                is String -> SurfaceGlyph(raw, mod, size = dp, color = color)
                is Map<*, *> -> {
                    val svg = raw["path"] as? String ?: return
                    SurfaceSvgPath(svg, mod, size = dp, color = color)
                }
            }
        }

        if (sizeName == "lg" || sizeName == "xl") {
            val boxDp = if (sizeName == "xl") 46.dp else 38.dp
            val iconDp = if (sizeName == "xl") 24.dp else 20.dp
            Box(
                modifier
                    .size(boxDp)
                    .clip(RoundedCornerShape(13.dp))
                    .background(g.surface)
                    .describedOpt(accessibility),
                contentAlignment = Alignment.Center,
            ) {
                DrawGlyph(iconDp, Modifier)
            }
        } else {
            val dp = if (sizeName == "sm") 15.dp else 19.dp
            DrawGlyph(dp, modifier.describedOpt(accessibility))
        }
    }
}

/** Status-dot pill matching gbot.site's .live and .chip-dot indicators. */
internal object PBadge : A2uiComponent {
    private val TextProp = A2uiProperty.dynamicString("text", required = true)
    private val ToneProp = A2uiProperty.string("tone", required = false)
    private val IconProp = A2uiProperty.string("icon", required = false)

    override val name = "Badge"
    override val description = "A compact status pill with a subtle indicator dot."
    override val properties: List<A2uiProperty<*>> = listOf(
        TextProp, ToneProp, IconProp, A2uiBasicCatalogV1.Card.AccessibilityProperty,
    )

    @Composable
    override fun A2uiComponentScope.Content(properties: A2uiComponentProperties, modifier: Modifier) {
        val g = LocalG.current
        val text = properties.bind(TextProp)?.takeIf { it.isNotBlank() } ?: return
        val tone = properties[ToneProp]
        val accessibility = properties.bind(A2uiBasicCatalogV1.Card.AccessibilityProperty)
        val semantic = isSemanticTone(tone)
        val colors = toneOf(g, tone)
        Row(
            modifier
                .clip(RoundedCornerShape(50))
                .background(if (semantic) colors.soft else g.surface)
                .padding(horizontal = 10.dp, vertical = 4.dp)
                .describedOpt(accessibility),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            if (semantic) {
                Box(Modifier.size(6.5.dp).clip(CircleShape).background(colors.dot))
            }
            Text(
                text,
                style = T.tiny.copy(
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    fontFeatureSettings = "tnum",
                ),
                color = if (semantic) colors.fg else g.ink2,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** Editorial metric block: uppercase monospace label (.apps dt) + crisp tabular value. */
internal object PStat : A2uiComponent {
    private val LabelProp = A2uiProperty.dynamicString("label", required = true)
    private val ValueProp = A2uiProperty.dynamicString("value", required = true)
    private val DetailProp = A2uiProperty.dynamicString("detail", required = false)
    private val ToneProp = A2uiProperty.string("tone", required = false)
    private val IconProp = A2uiProperty.string("icon", required = false)

    override val name = "Stat"
    override val description = "A compact metric with monospace label, tabular value, and optional detail."
    override val properties: List<A2uiProperty<*>> = listOf(
        LabelProp, ValueProp, DetailProp, ToneProp, IconProp, A2uiBasicCatalogV1.Card.AccessibilityProperty,
    )

    @Composable
    override fun A2uiComponentScope.Content(properties: A2uiComponentProperties, modifier: Modifier) {
        val g = LocalG.current
        val label = properties.bind(LabelProp) ?: return
        val value = properties.bind(ValueProp) ?: return
        val detail = properties.bind(DetailProp)
        val tone = properties[ToneProp]
        val icon = properties[IconProp]
        val accessibility = properties.bind(A2uiBasicCatalogV1.Card.AccessibilityProperty)
        val semantic = tone?.lowercase()?.trim()
        val valColor = when (semantic) {
            "good" -> g.success
            "bad" -> g.danger
            "warn" -> g.warning
            else -> g.ink
        }
        Column(
            modifier
                .padding(vertical = 2.dp)
                .describedOpt(accessibility),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                if (!icon.isNullOrBlank()) {
                    SurfaceGlyph(icon, size = 12.dp, color = g.ink3)
                }
                Text(
                    label.uppercase(),
                    style = MonoKicker,
                    color = g.ink3,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Text(
                value,
                style = T.body.copy(
                    fontSize = 16.sp,
                    fontWeight = FontWeight.SemiBold,
                    lineHeight = 20.sp,
                    letterSpacing = (-0.2).sp,
                    fontFeatureSettings = "tnum",
                ),
                color = valColor,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (!detail.isNullOrBlank()) {
                Text(
                    detail,
                    style = T.tiny.copy(fontSize = 12.sp, fontFeatureSettings = "tnum"),
                    color = g.ink3,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

/** Crisp horizontal progress track using --emphasis ink (or semantic color). */
internal object PProgress : A2uiComponent {
    private val ValueProp = A2uiProperty.dynamicNumber("value", required = true)
    private val LabelProp = A2uiProperty.dynamicString("label", required = false)
    private val CaptionProp = A2uiProperty.dynamicString("caption", required = false)
    private val ToneProp = A2uiProperty.string("tone", required = false)

    override val name = "Progress"
    override val description = "A horizontal progress bar."
    override val properties: List<A2uiProperty<*>> = listOf(
        ValueProp, LabelProp, CaptionProp, ToneProp, A2uiBasicCatalogV1.Card.AccessibilityProperty,
    )

    @Composable
    override fun A2uiComponentScope.Content(properties: A2uiComponentProperties, modifier: Modifier) {
        val g = LocalG.current
        val raw = properties.bind(ValueProp)?.toFloat() ?: return
        val label = properties.bind(LabelProp)
        val caption = properties.bind(CaptionProp)
        val tone = properties[ToneProp]
        val accessibility = properties.bind(A2uiBasicCatalogV1.Card.AccessibilityProperty)
        val frac = (if (raw > 1f) raw / 100f else raw).coerceIn(0f, 1f)
        val fill = if (isSemanticTone(tone)) toneOf(g, tone).fg else g.emphasis
        Column(modifier.fillMaxWidth().describedOpt(accessibility), verticalArrangement = Arrangement.spacedBy(7.dp)) {
            if (!label.isNullOrBlank() || !caption.isNullOrBlank()) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Text(label.orEmpty(), style = T.small.copy(fontWeight = FontWeight.Medium), color = g.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (!caption.isNullOrBlank()) {
                        Spacer(Modifier.width(8.dp))
                        Text(caption, style = MonoKicker, color = g.ink3, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
            Box(Modifier.fillMaxWidth().height(5.dp).clip(RoundedCornerShape(50)).background(g.surface2)) {
                Box(Modifier.fillMaxWidth(frac).height(5.dp).clip(RoundedCornerShape(50)).background(fill))
            }
        }
    }
}

/** Editorial Canvas line or bar chart with monospace ticks and ringed endpoint dot. */
internal object PChart : A2uiComponent {
    private val ValuesProp = A2uiProperty.numberList("values", required = true)
    private val LabelsProp = A2uiProperty.stringList("labels", required = false)
    private val VariantProp = A2uiProperty.string("variant", required = false)
    private val ToneProp = A2uiProperty.string("tone", required = false)
    private val CaptionProp = A2uiProperty.dynamicString("caption", required = false)

    override val name = "Chart"
    override val description = "A compact line or bar chart."
    override val properties: List<A2uiProperty<*>> = listOf(
        ValuesProp, LabelsProp, VariantProp, ToneProp, CaptionProp, A2uiBasicCatalogV1.Card.AccessibilityProperty,
    )

    @Composable
    override fun A2uiComponentScope.Content(properties: A2uiComponentProperties, modifier: Modifier) {
        val g = LocalG.current
        val values = properties[ValuesProp]?.map { it.toFloat() }?.takeIf { it.size >= 2 } ?: return
        val labels = properties[LabelsProp].orEmpty()
        val variant = properties[VariantProp]?.lowercase()?.trim() ?: "line"
        val tone = properties[ToneProp]
        val caption = properties.bind(CaptionProp)
        val accessibility = properties.bind(A2uiBasicCatalogV1.Card.AccessibilityProperty)
        val stroke = if (isSemanticTone(tone)) toneOf(g, tone).fg else g.ink
        val dotRing = cardBg(g)

        Column(modifier.fillMaxWidth().describedOpt(accessibility), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (!caption.isNullOrBlank()) {
                Text(caption.uppercase(), style = MonoKicker, color = g.ink3, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Canvas(Modifier.fillMaxWidth().height(64.dp)) {
                val w = size.width
                val h = size.height
                val minV = values.min()
                val maxV = values.max()
                val span = (maxV - minV).takeIf { it > 1e-4f } ?: 1f

                drawLine(g.line, Offset(0f, h - 0.5f), Offset(w, h - 0.5f), strokeWidth = 1f)

                if (variant == "bar") {
                    val gap = 6.dp.toPx()
                    val bw = ((w - gap * (values.size - 1)) / values.size).coerceAtLeast(4.dp.toPx())
                    val baseMin = minOf(0f, minV)
                    val barSpan = (maxV - baseMin).takeIf { it > 1e-4f } ?: 1f
                    val radius = CornerRadius(3.dp.toPx(), 3.dp.toPx())
                    values.forEachIndexed { i, v ->
                        val frac = ((v - baseMin) / barSpan).coerceIn(0.06f, 1f)
                        val bh = frac * (h - 6.dp.toPx())
                        val x = i * (bw + gap)
                        val peak = v == maxV
                        drawRoundRect(
                            color = if (peak) stroke else stroke.copy(alpha = 0.22f),
                            topLeft = Offset(x, h - bh),
                            size = Size(bw, bh),
                            cornerRadius = radius,
                        )
                    }
                } else {
                    val padX = 4.dp.toPx()
                    val padY = 8.dp.toPx()
                    val usableW = (w - padX * 2f).coerceAtLeast(4f)
                    val usableH = (h - padY * 2f).coerceAtLeast(4f)
                    val stepX = usableW / (values.size - 1).coerceAtLeast(1)
                    val pts = values.mapIndexed { i, v ->
                        val norm = (v - minV) / span
                        Offset(padX + i * stepX, padY + (1f - norm) * usableH)
                    }
                    val line = Path().apply {
                        moveTo(pts.first().x, pts.first().y)
                        for (i in 1 until pts.size) {
                            val prev = pts[i - 1]
                            val curr = pts[i]
                            val cx = (prev.x + curr.x) / 2f
                            cubicTo(cx, prev.y, cx, curr.y, curr.x, curr.y)
                        }
                    }
                    val fill = Path().apply {
                        addPath(line)
                        lineTo(pts.last().x, h)
                        lineTo(pts.first().x, h)
                        close()
                    }
                    drawPath(
                        fill,
                        brush = Brush.verticalGradient(listOf(stroke.copy(alpha = 0.08f), Color.Transparent), startY = 0f, endY = h),
                    )
                    drawPath(
                        line,
                        color = stroke,
                        style = Stroke(width = 1.75.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round),
                    )
                    val last = pts.last()
                    drawCircle(color = dotRing, radius = 4.5.dp.toPx(), center = last)
                    drawCircle(color = stroke, radius = 3.dp.toPx(), center = last)
                }
            }
            if (labels.isNotEmpty()) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    labels.take(8).forEach { lbl ->
                        Text(
                            lbl.uppercase(),
                            style = MonoKicker.copy(fontSize = 10.sp, fontWeight = FontWeight.Medium),
                            color = g.ink3,
                            maxLines = 1,
                            textAlign = TextAlign.Center,
                        )
                    }
                }
            }
        }
    }
}

/* ── Native vector glyphs for Icon / Badge / Stat ─────────────────────── */

private class VectorGlyph(val stroke: List<String>, val fill: List<String> = emptyList())

private val surfaceGlyphs: Map<String, VectorGlyph> = mapOf(
    // Weather
    "sun" to VectorGlyph(listOf("M12 7a5 5 0 1 0 0 10a5 5 0 1 0 0-10Z", "M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41")),
    "partlycloudy" to VectorGlyph(listOf("M12 2v2M4.93 4.93l1.41 1.41M20 12h2M19.07 4.93l-1.41 1.41M15.95 12.65a4 4 0 0 0-6.85-3.4", "M7 19h10a4 4 0 0 0 0-8h-.5a5.5 5.5 0 0 0-10.6 1.5A3.5 3.5 0 0 0 7 19Z")),
    "cloud" to VectorGlyph(listOf("M6.5 19h11a4.5 4.5 0 0 0 .5-8.97A6 6 0 0 0 6.3 8.6 4 4 0 0 0 6.5 19Z")),
    "rain" to VectorGlyph(listOf("M6.5 15h11a4 4 0 0 0 .4-7.98A5.5 5.5 0 0 0 7.1 5.9 3.5 3.5 0 0 0 6.5 15Z", "M8 18l-1 3M12 18l-1 3M16 18l-1 3")),
    "storm" to VectorGlyph(listOf("M6.5 15h11a4 4 0 0 0 .4-7.98A5.5 5.5 0 0 0 7.1 5.9 3.5 3.5 0 0 0 6.5 15Z", "M13 15l-2 4h3l-2 4")),
    "snow" to VectorGlyph(listOf("M6.5 15h11a4 4 0 0 0 .4-7.98A5.5 5.5 0 0 0 7.1 5.9 3.5 3.5 0 0 0 6.5 15Z", "M8 18h.01M12 19h.01M16 18h.01M10 21h.01M14 21h.01")),
    "fog" to VectorGlyph(listOf("M4 10h16M3 14h18M6 18h12")),
    "wind" to VectorGlyph(listOf("M9.59 4.59A2 2 0 1 1 11 8H2M12.59 19.41A2 2 0 1 0 14 16H2M17.73 7.73A2.5 2.5 0 1 1 19.5 12H2")),
    "moon" to VectorGlyph(listOf("M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z")),
    "drop" to VectorGlyph(listOf("M12 2.7l5.7 6.3a7 7 0 1 1-11.4 0L12 2.7Z")),
    "thermometer" to VectorGlyph(listOf("M14 14.76V3.5a2 2 0 0 0-4 0v11.26a4 4 0 1 0 4 0Z")),
    // Travel & places
    "flight" to VectorGlyph(listOf("M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5Z")),
    "train" to VectorGlyph(listOf("M6 4h12a2 2 0 0 1 2 2v9a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V6a2 2 0 0 1 2-2ZM4 11h16M8 18l-2 3M16 18l2 3M8.5 15h.01M15.5 15h.01")),
    "car" to VectorGlyph(listOf("M5 11l2-5h10l2 5M3 11h18v6a1 1 0 0 1-1 1h-1a2 2 0 0 1-4 0H9a2 2 0 0 1-4 0H4a1 1 0 0 1-1-1v-6ZM6.5 14.5h.01M17.5 14.5h.01")),
    "location" to VectorGlyph(listOf("M12 21s-6.5-5.2-6.5-11a6.5 6.5 0 1 1 13 0c0 5.8-6.5 11-6.5 11Z", "M12 7.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5Z")),
    "globe" to VectorGlyph(listOf("M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18Z", "M3 12h18M12 3c2.5 2.6 2.5 15.4 0 18M12 3c-2.5 2.6-2.5 15.4 0 18")),
    // Status, calendar, commerce, finance
    "check" to VectorGlyph(listOf("M5 12.5l4.5 4.5L19 7.5")),
    "close" to VectorGlyph(listOf("M6 6l12 12M18 6L6 18")),
    "warning" to VectorGlyph(listOf("M12 3L2.5 20h19L12 3ZM12 9v5M12 17h.01")),
    "error" to VectorGlyph(listOf("M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18Z", "M12 8v5M12 16h.01")),
    "info" to VectorGlyph(listOf("M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18Z", "M12 11v6M12 8h.01")),
    "clock" to VectorGlyph(listOf("M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17Z", "M12 7.5V12l3 2")),
    "calendar" to VectorGlyph(listOf("M4 6h16a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1ZM8 3v4M16 3v4M3 10h18")),
    "bell" to VectorGlyph(listOf("M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15L6 16ZM10 20.5a2 2 0 0 0 4 0")),
    "star" to VectorGlyph(listOf("M12 3l2.7 5.5 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.8 1-6.1-4.4-4.3 6.1-.9L12 3Z")),
    "heart" to VectorGlyph(listOf("M12 20.5l-7.2-6.8A4.8 4.8 0 0 1 12 7.3a4.8 4.8 0 0 1 7.2 6.4L12 20.5Z")),
    "flame" to VectorGlyph(listOf("M12 2.5c2 3 5.5 5.2 5.5 10a5.5 5.5 0 1 1-11 0c0-2.1.8-4 2.2-5.4.3 1.4 1.2 2.4 2.3 2.4-.5-2.6.2-5.1 1-7Z")),
    "bolt" to VectorGlyph(listOf("M13 2L4 14h7l-1 8 9-12h-7l1-8Z")),
    "package" to VectorGlyph(listOf("M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3ZM12 12l8-4.5M12 12v9M12 12L4 7.5")),
    "cart" to VectorGlyph(listOf("M3 4h2l2.4 10.5a1 1 0 0 0 1 .8h9.2a1 1 0 0 0 1-.8L20 7H6M9 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2ZM17 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z")),
    "payment" to VectorGlyph(listOf("M3 6h18a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1ZM2 10h20M6 14h4")),
    "trendup" to VectorGlyph(listOf("M3 17l6-6 4 4 8-8M15 7h6v6")),
    "trenddown" to VectorGlyph(listOf("M3 7l6 6 4-4 8 8M15 17h6v-6")),
    "mail" to VectorGlyph(listOf("M3 6h18a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1ZM3 7l9 6 9-6")),
    "phone" to VectorGlyph(listOf("M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z")),
    "person" to VectorGlyph(listOf("M12 5a4 4 0 1 0 0 8a4 4 0 1 0 0-8Z", "M4 20a8 8 0 0 1 16 0")),
    "users" to VectorGlyph(listOf("M9 5.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7ZM3 19a6 6 0 0 1 12 0M16 5.5a3.5 3.5 0 0 1 0 7M18 19a6 6 0 0 0-2.5-4.9")),
    "home" to VectorGlyph(listOf("M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1v-9.5Z")),
    "search" to VectorGlyph(listOf("M11 4.5a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13Z", "M20 20l-4.2-4.2")),
    "spark" to VectorGlyph(listOf("M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8Z")),
    "arrowforward" to VectorGlyph(listOf("M5 12h14M13 6l6 6-6 6")),
    "arrowback" to VectorGlyph(listOf("M19 12H5M11 6l-6 6 6 6")),
)

private val glyphAliases: Map<String, String> = mapOf(
    "sunny" to "sun", "clear" to "sun", "wb_sunny" to "sun",
    "partly_cloudy" to "partlycloudy", "partly-cloudy" to "partlycloudy",
    "cloudy" to "cloud", "overcast" to "cloud",
    "rainy" to "rain", "drizzle" to "rain", "showers" to "rain", "water_drop" to "drop",
    "thunder" to "storm", "thunderstorm" to "storm", "lightning" to "bolt",
    "snowy" to "snow", "mist" to "fog", "haze" to "fog", "windy" to "wind",
    "night" to "moon", "clear_night" to "moon", "humidity" to "drop", "temp" to "thermometer",
    "plane" to "flight", "airplane" to "flight", "pin" to "location", "locationon" to "location", "location_on" to "location",
    "done" to "check", "event" to "calendar", "calendartoday" to "calendar", "calendar_today" to "calendar",
    "time" to "clock", "schedule" to "clock", "notifications" to "bell",
    "favorite" to "heart", "fire" to "flame", "energy" to "bolt",
    "parcel" to "package", "box" to "package", "delivery" to "package",
    "shoppingcart" to "cart", "shopping_cart" to "cart", "card" to "payment",
    "trend_up" to "trendup", "trending_up" to "trendup", "up" to "trendup",
    "trend_down" to "trenddown", "trending_down" to "trenddown", "down" to "trenddown",
    "call" to "phone", "accountcircle" to "person", "account_circle" to "person",
    "arrow_forward" to "arrowforward", "arrow_back" to "arrowback",
)

private val parsedSurfaceGlyphs = HashMap<String, Pair<List<Path>, List<Path>>>()

private fun resolveGlyph(raw: String): Pair<List<Path>, List<Path>> {
    val norm = raw.trim().lowercase().replace(" ", "_")
    val key = glyphAliases[norm] ?: norm
    return parsedSurfaceGlyphs.getOrPut(key) {
        val g = surfaceGlyphs[key] ?: surfaceGlyphs["spark"]!!
        val strokes = g.stroke.mapNotNull { runCatching { PathParser().parsePathString(expandArcs(it)).toPath() }.getOrNull() }
        val fills = g.fill.mapNotNull { runCatching { PathParser().parsePathString(expandArcs(it)).toPath() }.getOrNull() }
        strokes to fills
    }
}

@Composable
internal fun SurfaceGlyph(name: String, modifier: Modifier = Modifier, size: Dp = 20.dp, color: Color = LocalG.current.ink) {
    val (stroke, fill) = resolveGlyph(name)
    Canvas(modifier.size(size)) {
        val u = this.size.minDimension / 24f
        withTransform({ scale(u, u, Offset.Zero) }) {
            val st = Stroke(width = 1.75f, cap = StrokeCap.Round, join = StrokeJoin.Round)
            stroke.forEach { drawPath(it, color, style = st) }
            fill.forEach { drawPath(it, color) }
        }
    }
}

@Composable
private fun SurfaceSvgPath(svgPath: String, modifier: Modifier = Modifier, size: Dp = 20.dp, color: Color = LocalG.current.ink) {
    val path = remember(svgPath) {
        runCatching { PathParser().parsePathString(expandArcs(svgPath)).toPath() }.getOrNull()
    } ?: return
    Canvas(modifier.size(size)) {
        val u = this.size.minDimension / 24f
        withTransform({ scale(u, u, Offset.Zero) }) {
            drawPath(path, color, style = Stroke(width = 1.75f, cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
    }
}
