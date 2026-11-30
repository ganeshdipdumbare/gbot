package dev.gbot.app.ui.bot3d

import dev.gbot.app.ui.eyeSizes
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

// The bots' geometry, ported line for line from the web rig in
// packages/characters/src/gl.ts: full-depth sculpted 3D bodies with
// surface-projected curved eyes.

internal const val U = 0.01f         // one unit of the 100-box, in world units
internal const val EYE_LIFT = 0.0045f
private const val GAMMA_R = 0.88
private const val GAMMA_Z = 0.92
private const val SQ_P = 3.4
private const val SQ_C = 0.37
private const val CLOUD_GAMMA_R = 0.78
private const val CLOUD_GAMMA_Z = 0.62
private const val PILL_HALF_L = 0.20
private const val PILL_R = 0.28
private const val CIRCLE_R = 0.41
private const val RADII_BINS = 256
private const val TAU = PI * 2

private fun spow(v: Double, e: Double): Double = if (v < 0.0) -Math.pow(-v, e) else Math.pow(v, e)

private typealias Pt = DoubleArray

private fun p(x: Double, y: Double) = doubleArrayOf(x, y)

private fun arc(cx: Double, cy: Double, r: Double, from: Double, to: Double, steps: Int): List<Pt> =
    (0..steps).map { i -> val a = from + (to - from) * i / steps; p(cx + r * cos(a), cy + r * sin(a)) }

private fun quad(a: Pt, c: Pt, b: Pt, steps: Int): List<Pt> = (0..steps).map { i ->
    val t = i.toDouble() / steps; val u = 1 - t
    p(u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1])
}

private fun cubic(a: Pt, c1: Pt, c2: Pt, b: Pt, steps: Int): List<Pt> = (0..steps).map { i ->
    val t = i.toDouble() / steps; val u = 1 - t
    p(
        u * u * u * a[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * b[0],
        u * u * u * a[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * b[1],
    )
}

private fun straight(a: Pt, b: Pt, steps: Int = 6): List<Pt> =
    (0..steps).map { i -> p(a[0] + (b[0] - a[0]) * i / steps, a[1] + (b[1] - a[1]) * i / steps) }

private fun rounded(points: List<Pt>, r: Double): List<Pt> {
    val n = points.size
    fun toward(a: Pt, b: Pt): Pt {
        val dx = a[0] - b[0]; val dy = a[1] - b[1]
        val t = min(r / hypot(dx, dy), 0.5)
        return p(b[0] + dx * t, b[1] + dy * t)
    }
    val out = ArrayList<Pt>()
    var prev: Pt? = null; var first: Pt? = null
    for (i in 0 until n) {
        val p0 = points[(i - 1 + n) % n]; val p1 = points[i]; val p2 = points[(i + 1) % n]
        val a = toward(p0, p1); val b = toward(p2, p1)
        if (prev != null) out += straight(prev, a) else first = a
        out += quad(a, p1, b, 12)
        prev = b
    }
    return out + straight(prev!!, first!!)
}

private fun regular(sides: Int, radius: Double, cx: Double, cy: Double, rot: Double): List<Pt> =
    (0 until sides).map { i -> val a = rot + i * TAU / sides; p(cx + radius * cos(a), cy + radius * sin(a)) }

private fun flower(petals: Int, cx: Double, cy: Double, ring: Double): List<Pt> {
    val pts = regular(petals, ring, cx, cy, -PI / 2)
    val out = ArrayList<Pt>()
    for (i in 0 until petals) {
        val a = pts[i]; val b = pts[(i + 1) % petals]
        val mx = (a[0] + b[0]) / 2; val my = (a[1] + b[1]) / 2
        val start = atan2(a[1] - my, a[0] - mx)
        out += arc(mx, my, hypot(a[0] - b[0], a[1] - b[1]) / 2, start, start + PI, 16)
    }
    return out
}

private class Raw(val pts: List<Pt>, val face: Pt, val eyeScale: Float)

private val raw: Map<String, Raw> = mapOf(
    "circle" to Raw(arc(50.0, 50.0, 41.0, 0.0, TAU, 72), p(50.0, 48.0), 1f),
    "square" to Raw(
        cubic(p(50.0, 10.0), p(80.0, 10.0), p(90.0, 20.0), p(90.0, 50.0), 20) +
            cubic(p(90.0, 50.0), p(90.0, 80.0), p(80.0, 90.0), p(50.0, 90.0), 20) +
            cubic(p(50.0, 90.0), p(20.0, 90.0), p(10.0, 80.0), p(10.0, 50.0), 20) +
            cubic(p(10.0, 50.0), p(10.0, 20.0), p(20.0, 10.0), p(50.0, 10.0), 20),
        p(50.0, 48.0), 1f,
    ),
    "triangle" to Raw(rounded(listOf(p(50.0, 10.0), p(93.0, 86.0), p(7.0, 86.0)), 15.0), p(50.0, 62.0), 0.9f),
    "hexagon" to Raw(rounded(regular(6, 44.0, 50.0, 50.0, -PI / 2), 11.0), p(50.0, 49.0), 1f),
    "cloud" to Raw(flower(7, 50.0, 51.0, 30.0), p(50.0, 50.0), 0.95f),
    "pill" to Raw(
        straight(p(30.0, 22.0), p(70.0, 22.0)) +
            arc(70.0, 50.0, 28.0, -PI / 2, PI / 2, 28) +
            straight(p(70.0, 78.0), p(30.0, 78.0)) +
            arc(30.0, 50.0, 28.0, PI / 2, 3 * PI / 2, 28),
        p(50.0, 49.0), 0.95f,
    ),
    "arch" to Raw(
        arc(50.0, 52.0, 38.0, PI, TAU, 40) +
            straight(p(88.0, 52.0), p(88.0, 80.0)) +
            quad(p(88.0, 80.0), p(88.0, 90.0), p(78.0, 90.0), 10) +
            straight(p(78.0, 90.0), p(22.0, 90.0)) +
            quad(p(22.0, 90.0), p(12.0, 90.0), p(12.0, 80.0), 10) +
            straight(p(12.0, 80.0), p(12.0, 52.0)),
        p(50.0, 54.0), 1f,
    ),
    "diamond" to Raw(rounded(listOf(p(50.0, 7.0), p(93.0, 50.0), p(50.0, 93.0), p(7.0, 50.0)), 13.0), p(50.0, 49.0), 0.85f),
)

private fun dedupe(pts: List<Pt>): MutableList<Pt> {
    val out = ArrayList<Pt>()
    for (q in pts) {
        val last = out.lastOrNull()
        if (last == null || hypot(q[0] - last[0], q[1] - last[1]) > 0.05) out += q
    }
    val a = out.first(); val b = out.last()
    if (hypot(a[0] - b[0], a[1] - b[1]) <= 0.05) out.removeAt(out.size - 1)
    return out
}

private fun shapeDepth(shape: String): Float = when (shape) {
    "circle" -> CIRCLE_R.toFloat()
    "pill" -> PILL_R.toFloat()
    "square" -> SQ_C.toFloat()
    "hexagon", "arch" -> 0.36f
    "cloud" -> 0.25f
    else -> 0.34f
}

private fun buildRadii(xs: FloatArray, ys: FloatArray, cx: Float, cy: Float): FloatArray {
    val radii = FloatArray(RADII_BINS)
    val n = xs.size
    for (k in 0 until RADII_BINS) {
        val a = -PI + k * TAU / RADII_BINS
        val dx = cos(a); val dy = sin(a)
        var best = Double.POSITIVE_INFINITY
        for (i in 0 until n) {
            val j = (i + 1) % n
            val px = xs[i] - cx.toDouble(); val py = ys[i] - cy.toDouble()
            val ex = xs[j] - xs[i].toDouble(); val ey = ys[j] - ys[i].toDouble()
            val denom = dx * ey - dy * ex
            if (abs(denom) < 1e-9) continue
            val t = (px * ey - py * ex) / denom
            val u = (px * dy - py * dx) / denom
            if (t > 0 && u >= -1e-5 && u <= 1 + 1e-5 && t < best) best = t
        }
        radii[k] = if (best.isFinite()) best.toFloat() else 0.35f
    }
    return radii
}

/** A body outline standing upright: y up, feet on the floor, centred on x. */
internal class Outline(
    val shape: String,
    val xs: FloatArray, val ys: FloatArray,
    val height: Float, val width: Float,
    val cx: Float, val cy: Float, val depth: Float, val avgR: Float,
    val faceX: Float, val faceY: Float, val eyeScale: Float,
    val radii: FloatArray?,
)

internal fun outline(shape: String): Outline {
    val key = if (shape in raw) shape else "circle"
    val b = raw.getValue(key)
    val pts = dedupe(b.pts)
    val floor = pts.maxOf { it[1] }
    val flat = pts.map { p((it[0] - 50) * U, (floor - it[1]) * U) }.toMutableList()
    var area = 0.0
    for (i in flat.indices) {
        val a = flat[i]; val c = flat[(i + 1) % flat.size]
        area += a[0] * c[1] - c[0] * a[1]
    }
    if (area < 0) flat.reverse()
    var height = 0.0; var width = 0.0
    for (q in flat) { height = max(height, q[1]); width = max(width, abs(q[0])) }
    val xs = FloatArray(flat.size) { flat[it][0].toFloat() }
    val ys = FloatArray(flat.size) { flat[it][1].toFloat() }
    val cx = 0f
    val cy = when (key) {
        "circle" -> CIRCLE_R.toFloat()
        "pill" -> PILL_R.toFloat()
        "square" -> 0.4f
        "triangle" -> 0.28f
        "cloud" -> ((floor - 51) * U).toFloat()
        else -> (height * 0.5).toFloat()
    }
    var sumR = 0.0
    for (i in xs.indices) sumR += hypot((xs[i] - cx).toDouble(), (ys[i] - cy).toDouble())
    val avgR = (sumR / xs.size).toFloat()
    val analytic = key == "circle" || key == "pill" || key == "square"
    return Outline(
        key, xs, ys,
        height.toFloat(), (width * 2).toFloat(),
        cx, cy, shapeDepth(key), avgR,
        ((b.face[0] - 50) * U).toFloat(), ((floor - b.face[1]) * U).toFloat(), b.eyeScale,
        if (analytic) null else buildRadii(xs, ys, cx, cy),
    )
}

private fun rayRadius(radii: FloatArray, dx: Double, dy: Double): Double {
    val a = atan2(dy, dx)
    var f = ((a + PI) / TAU) * RADII_BINS % RADII_BINS
    if (f < 0) f += RADII_BINS
    val i0 = floor(f).toInt() % RADII_BINS
    val i1 = (i0 + 1) % RADII_BINS
    val t = f - floor(f)
    return radii[i0] + (radii[i1] - radii[i0]) * t
}

private fun cloudBlend(absSinPhi: Double): Double {
    val t = min(1.0, absSinPhi / 0.78)
    return t * t * (3.0 - 2.0 * t)
}

internal fun surfaceZ(o: Outline, x: Double, y: Double): Double {
    val dy = y - o.cy
    return when (o.shape) {
        "circle" -> sqrt(max(0.0, CIRCLE_R * CIRCLE_R - x * x - dy * dy))
        "pill" -> {
            val dx = max(0.0, abs(x) - PILL_HALF_L)
            sqrt(max(0.0, PILL_R * PILL_R - dx * dx - dy * dy))
        }
        "square" -> {
            val u = (abs(x) / 0.4).pow(SQ_P) + (abs(dy) / 0.4).pow(SQ_P)
            SQ_C * max(0.0, 1.0 - u).pow(1.0 / SQ_P)
        }
        else -> {
            val dx = x - o.cx
            val r = hypot(dx, dy)
            if (r < 1e-6) o.depth.toDouble()
            else {
                val rawR = rayRadius(o.radii!!, dx, dy)
                if (o.shape == "cloud") {
                    var rr = o.avgR.toDouble()
                    var sinPhi = 1.0
                    repeat(4) {
                        val rho = min(0.995, r / rr)
                        val cosPhi = rho.pow(1.0 / CLOUD_GAMMA_R)
                        sinPhi = sqrt(max(0.0, 1.0 - cosPhi * cosPhi))
                        rr = rawR + (o.avgR - rawR) * cloudBlend(sinPhi)
                    }
                    o.depth * sinPhi.pow(CLOUD_GAMMA_Z)
                } else {
                    val rho = min(0.995, r / rawR)
                    val cosPhi = rho.pow(1.0 / GAMMA_R)
                    val sinPhi = sqrt(max(0.0, 1.0 - cosPhi * cosPhi))
                    o.depth * sinPhi.pow(GAMMA_Z)
                }
            }
        }
    }
}

internal fun surfacePoint(o: Outline, x: Double, y: Double, out: FloatArray, off: Int) {
    val z = surfaceZ(o, x, y)
    val eps = 0.005
    val dzdx = (surfaceZ(o, x + eps, y) - surfaceZ(o, x - eps, y)) / (2 * eps)
    val dzdy = (surfaceZ(o, x, y + eps) - surfaceZ(o, x, y - eps)) / (2 * eps)
    var nx = -dzdx; var ny = -dzdy; var nz = 1.0
    val l = sqrt(nx * nx + ny * ny + nz * nz).takeIf { it > 0 } ?: 1.0
    nx /= l; ny /= l; nz /= l
    out[off] = (x + nx * EYE_LIFT).toFloat()
    out[off + 1] = (y + ny * EYE_LIFT).toFloat()
    out[off + 2] = (z + nz * EYE_LIFT).toFloat()
}

private fun vertexShade(y: Float, height: Float): Float {
    val t = (y / height).coerceIn(0f, 1f)
    return 0.86f + 0.14f * t * (2f - t)
}

/** Interleaved position(3) normal(3) shade(1), plus triangle indices. */
internal class MeshData(val verts: FloatArray, val index: ShortArray)

internal const val STRIDE = 7

private fun buildSphere(o: Outline): MeshData {
    val segs = 48; val rings = 28
    val v = FloatArray((rings + 1) * segs * STRIDE)
    for (j in 0..rings) {
        val phi = (PI / 2) * (1 - 2.0 * j / rings)
        val cp = cos(phi); val sp = sin(phi)
        for (i in 0 until segs) {
            val th = i * TAU / segs
            val nx = (cp * cos(th)).toFloat(); val ny = (cp * sin(th)).toFloat(); val nz = sp.toFloat()
            val off = (j * segs + i) * STRIDE
            v[off] = CIRCLE_R.toFloat() * nx
            v[off + 1] = o.cy + CIRCLE_R.toFloat() * ny
            v[off + 2] = CIRCLE_R.toFloat() * nz
            v[off + 3] = nx; v[off + 4] = ny; v[off + 5] = nz
            v[off + 6] = vertexShade(v[off + 1], o.height)
        }
    }
    val idx = ArrayList<Int>(rings * segs * 6)
    for (j in 0 until rings) for (i in 0 until segs) {
        val a = j * segs + i; val b = j * segs + (i + 1) % segs
        val c = (j + 1) * segs + i; val d = (j + 1) * segs + (i + 1) % segs
        idx += listOf(a, c, d, a, d, b)
    }
    return MeshData(v, ShortArray(idx.size) { idx[it].toShort() })
}

private fun buildCapsule(o: Outline): MeshData {
    val capSteps = 12; val cylSteps = 8; val radial = 40
    val profile = ArrayList<DoubleArray>()
    for (s in 0..capSteps) {
        val a = PI - (PI / 2) * s / capSteps
        profile += doubleArrayOf(-PILL_HALF_L + PILL_R * cos(a), PILL_R * sin(a), cos(a), sin(a))
    }
    for (s in 1 until cylSteps) {
        val x = -PILL_HALF_L + 2 * PILL_HALF_L * s / cylSteps
        profile += doubleArrayOf(x, PILL_R, 0.0, 1.0)
    }
    for (s in 0..capSteps) {
        val a = (PI / 2) * (1.0 - s.toDouble() / capSteps)
        profile += doubleArrayOf(PILL_HALF_L + PILL_R * cos(a), PILL_R * sin(a), cos(a), sin(a))
    }
    val rings = profile.size
    val v = FloatArray(rings * radial * STRIDE)
    for (j in 0 until rings) {
        val pr = profile[j]
        val x = pr[0].toFloat(); val r = pr[1]; val nx = pr[2].toFloat(); val nr = pr[3]
        for (i in 0 until radial) {
            val th = i * TAU / radial
            val ct = cos(th); val st = sin(th)
            val off = (j * radial + i) * STRIDE
            v[off] = x
            v[off + 1] = o.cy + (r * ct).toFloat()
            v[off + 2] = (r * st).toFloat()
            v[off + 3] = nx
            v[off + 4] = (nr * ct).toFloat()
            v[off + 5] = (nr * st).toFloat()
            v[off + 6] = vertexShade(v[off + 1], o.height)
        }
    }
    val idx = ArrayList<Int>((rings - 1) * radial * 6)
    for (j in 0 until rings - 1) for (i in 0 until radial) {
        val a = j * radial + i; val b = j * radial + (i + 1) % radial
        val c = (j + 1) * radial + i; val d = (j + 1) * radial + (i + 1) % radial
        idx += listOf(a, b, d, a, d, c)
    }
    return MeshData(v, ShortArray(idx.size) { idx[it].toShort() })
}

private fun buildSuperellipsoid(o: Outline): MeshData {
    val segs = 56; val rings = 28
    val e = 2.0 / SQ_P
    val a = 0.4; val b = 0.4; val c = SQ_C
    val v = FloatArray((rings + 1) * segs * STRIDE)
    for (j in 0..rings) {
        val phi = (PI / 2) * (1 - 2.0 * j / rings)
        val cp = cos(phi); val sp = sin(phi)
        val cpe = spow(cp, e); val spe = spow(sp, e)
        val cpn = spow(cp, 2 - e); val spn = spow(sp, 2 - e)
        for (i in 0 until segs) {
            val th = i * TAU / segs
            val ct = cos(th); val st = sin(th)
            val off = (j * segs + i) * STRIDE
            v[off] = (a * cpe * spow(ct, e)).toFloat()
            v[off + 1] = o.cy + (b * cpe * spow(st, e)).toFloat()
            v[off + 2] = (c * spe).toFloat()
            if (j == 0) { v[off + 3] = 0f; v[off + 4] = 0f; v[off + 5] = 1f }
            else if (j == rings) { v[off + 3] = 0f; v[off + 4] = 0f; v[off + 5] = -1f }
            else {
                val nx = cpn * spow(ct, 2 - e) / a
                val ny = cpn * spow(st, 2 - e) / b
                val nz = spn / c
                val l = sqrt(nx * nx + ny * ny + nz * nz).takeIf { it > 0 } ?: 1.0
                v[off + 3] = (nx / l).toFloat(); v[off + 4] = (ny / l).toFloat(); v[off + 5] = (nz / l).toFloat()
            }
            v[off + 6] = vertexShade(v[off + 1], o.height)
        }
    }
    val idx = ArrayList<Int>(rings * segs * 6)
    for (j in 0 until rings) for (i in 0 until segs) {
        val p0 = j * segs + i; val p1 = j * segs + (i + 1) % segs
        val p2 = (j + 1) * segs + i; val p3 = (j + 1) * segs + (i + 1) % segs
        idx += listOf(p0, p2, p3, p0, p3, p1)
    }
    return MeshData(v, ShortArray(idx.size) { idx[it].toShort() })
}

private fun buildDome(o: Outline): MeshData {
    val n = o.xs.size; val rings = 24
    val count = (rings + 1) * n
    val v = FloatArray(count * STRIDE)
    val isCloud = o.shape == "cloud"
    val gR = if (isCloud) CLOUD_GAMMA_R else GAMMA_R
    val gZ = if (isCloud) CLOUD_GAMMA_Z else GAMMA_Z
    for (j in 0..rings) {
        val phi = (PI / 2) * (1 - 2.0 * j / rings)
        val s = max(0.0, cos(phi)).pow(gR)
        val sp = sin(phi)
        val z = (o.depth * if (sp < 0) -(-sp).pow(gZ) else sp.pow(gZ)).toFloat()
        // Smooth the scalloped cloud petals into a clean, crease-free cushion across the face.
        val blend = if (isCloud) cloudBlend(abs(sp)) else 0.0
        for (i in 0 until n) {
            val off = (j * n + i) * STRIDE
            val dx = (o.xs[i] - o.cx).toDouble(); val dy = (o.ys[i] - o.cy).toDouble()
            val scale = if (blend > 0.0) {
                val ri = hypot(dx, dy).takeIf { it > 0.0 } ?: 1.0
                s * (ri + (o.avgR - ri) * blend) / ri
            } else s
            v[off] = (o.cx + dx * scale).toFloat()
            v[off + 1] = (o.cy + dy * scale).toFloat()
            v[off + 2] = z
            v[off + 6] = vertexShade(v[off + 1], o.height)
        }
    }
    val idx = ArrayList<Int>(rings * n * 6)
    for (j in 0 until rings) for (i in 0 until n) {
        val a = j * n + i; val b = j * n + (i + 1) % n
        val c = (j + 1) * n + i; val d = (j + 1) * n + (i + 1) % n
        idx += listOf(a, c, d, a, d, b)
    }
    for (t in 0 until idx.size step 3) {
        val ia = idx[t] * STRIDE; val ib = idx[t + 1] * STRIDE; val ic = idx[t + 2] * STRIDE
        val abx = v[ib] - v[ia]; val aby = v[ib + 1] - v[ia + 1]; val abz = v[ib + 2] - v[ia + 2]
        val acx = v[ic] - v[ia]; val acy = v[ic + 1] - v[ia + 1]; val acz = v[ic + 2] - v[ia + 2]
        val nx = aby * acz - abz * acy
        val ny = abz * acx - abx * acz
        val nz = abx * acy - aby * acx
        v[ia + 3] += nx; v[ia + 4] += ny; v[ia + 5] += nz
        v[ib + 3] += nx; v[ib + 4] += ny; v[ib + 5] += nz
        v[ic + 3] += nx; v[ic + 4] += ny; v[ic + 5] += nz
    }
    for (i in 0 until count) {
        val off = i * STRIDE
        if (i < n) { v[off + 3] = 0f; v[off + 4] = 0f; v[off + 5] = 1f }
        else if (i >= rings * n) { v[off + 3] = 0f; v[off + 4] = 0f; v[off + 5] = -1f }
        else {
            val nx = v[off + 3]; val ny = v[off + 4]; val nz = v[off + 5]
            val l = sqrt(nx * nx + ny * ny + nz * nz).takeIf { it > 0f } ?: 1f
            v[off + 3] = nx / l; v[off + 4] = ny / l; v[off + 5] = nz / l
        }
    }
    return MeshData(v, ShortArray(idx.size) { idx[it].toShort() })
}

/** Full-depth sculpted 3D body, matching packages/characters/src/gl.ts. */
internal fun sculpt(o: Outline): MeshData = when (o.shape) {
    "circle" -> buildSphere(o)
    "pill" -> buildCapsule(o)
    "square" -> buildSuperellipsoid(o)
    else -> buildDome(o)
}

/** A flat 2D template mesh in the face plane: xy pairs, triangles. */
internal class Flat(val xy: FloatArray, val index: ShortArray)

/** The open eye: a subdivided rounded rect so curved triangles hug the body smoothly. */
internal fun eyeGeometry(style: String): Flat {
    val (ew, eh) = eyeSizes[style] ?: eyeSizes.getValue("dot")
    val w = ew * U; val h = eh * U
    val r = min(w, h) / 2; val x = w / 2; val y = h / 2
    val xs = ArrayList<Float>(); val ys = ArrayList<Float>()
    fun corner(cx: Float, cy: Float, from: Double) {
        for (s in 0..8) {
            val a = from + (PI / 2) * s / 8
            xs += cx + r * cos(a).toFloat(); ys += cy + r * sin(a).toFloat()
        }
    }
    corner(x - r, -y + r, -PI / 2)
    corner(x - r, y - r, 0.0)
    corner(-x + r, y - r, PI / 2)
    corner(-x + r, -y + r, PI)
    val n = xs.size
    val xy = FloatArray((1 + 2 * n) * 2)
    for (i in 0 until n) {
        val mid = (1 + i) * 2; val out = (1 + n + i) * 2
        xy[mid] = xs[i] * 0.55f; xy[mid + 1] = ys[i] * 0.55f
        xy[out] = xs[i]; xy[out + 1] = ys[i]
    }
    val idx = ArrayList<Short>(n * 9)
    for (i in 0 until n) {
        val next = (i + 1) % n
        val m0 = (1 + i).toShort(); val m1 = (1 + next).toShort()
        val o0 = (1 + n + i).toShort(); val o1 = (1 + n + next).toShort()
        idx += listOf(0.toShort(), m0, m1, m0, o0, o1, m0, o1, m1)
    }
    return Flat(xy, idx.toShortArray())
}

/** Project a 2D eye template onto the curved 3D body surface in pivot-local space. */
internal fun projectEye(
    tpl: Flat, o: Outline,
    fx: Float, fy: Float, ex: Float, ey: Float,
    sx: Float, sy: Float, rot: Float, lidsY: Float,
): FloatArray {
    val count = tpl.xy.size / 2
    val out = FloatArray(count * 3)
    val cr = cos(rot.toDouble()); val sr = sin(rot.toDouble())
    for (i in 0 until count) {
        val ux = tpl.xy[i * 2] * sx.toDouble()
        val uy = tpl.xy[i * 2 + 1] * sy.toDouble()
        val rx = ux * cr - uy * sr
        val ry = ux * sr + uy * cr
        surfacePoint(o, fx + ex + rx, fy + (ey + ry) * lidsY, out, i * 3)
    }
    return out
}

private const val SMILE_R = 7.4f * U
private const val SMILE_T = 3f * U
private val SMILE_A = 19 * PI / 180

/** The closed, smiling eye: an arc with round caps, already lowered 5.4 units. */
internal fun smileGeometry(): Flat {
    val xy = ArrayList<Float>(); val idx = ArrayList<Short>()
    val drop = -5.4f * U
    // The ring sector, 24 segments.
    val segs = 24
    val start = xy.size / 2
    for (s in 0..segs) {
        val a = SMILE_A + (PI - 2 * SMILE_A) * s / segs
        for (rr in listOf(SMILE_R - SMILE_T, SMILE_R + SMILE_T)) {
            xy += rr * cos(a).toFloat(); xy += rr * sin(a).toFloat() + drop
        }
    }
    for (s in 0 until segs) {
        val i0 = start + s * 2
        idx += listOf(i0, i0 + 1, i0 + 3, i0, i0 + 3, i0 + 2).map { it.toShort() }
    }
    // Two round caps.
    for (a in listOf(SMILE_A, PI - SMILE_A)) {
        val cx = cos(a).toFloat() * SMILE_R; val cy = sin(a).toFloat() * SMILE_R + drop
        val c = xy.size / 2
        xy += cx; xy += cy
        for (s in 0 until 16) {
            val t = TAU * s / 16
            xy += cx + SMILE_T * cos(t).toFloat(); xy += cy + SMILE_T * sin(t).toFloat()
        }
        for (s in 0 until 16) idx += listOf(c, c + 1 + s, c + 1 + (s + 1) % 16).map { it.toShort() }
    }
    return Flat(xy.toFloatArray(), idx.toShortArray())
}
