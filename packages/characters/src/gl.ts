// The character in three dimensions: full-depth sculpted 3D bodies with
// flush curved eyes, lit with a soft satin finish, painted into ordinary
// 2D canvases.
//
// One WebGL context serves every avatar on the page. Each paint renders a
// single bot into a square corner of the shared drawing buffer and copies
// it out with drawImage, so a hundred avatars never mean a hundred
// contexts.
import {
  BufferAttribute, BufferGeometry, CanvasTexture, DirectionalLight,
  Group, HemisphereLight, Mesh, MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera,
  PlaneGeometry, Scene, WebGLRenderer,
} from "three";
import { hues } from "@gbot/ui-tokens";
import { eyeSizes } from "./parts";
import { pose, type Mood } from "./pose";
import type { EyeStyle, Shape as ShapeName, Traits } from "./traits";

const U = 0.01;        // one unit of the 100-box, in world units
const EYE_LIFT = 0.0045; // tiny lift along surface normal so flush eyes never z-fight
const GAMMA_R = 0.88;  // dome loft radial exponent (plump rounded silhouette)
const GAMMA_Z = 0.92;  // dome loft depth exponent (smooth curved front/back)
const CLOUD_GAMMA_R = 0.78; // softer cushion rim for the 7-petal flower
const CLOUD_GAMMA_Z = 0.62; // gentler face crown so cloud isn't balloon-like
const SQ_P = 3.4;      // superellipsoid exponent for the rounded cube
const SQ_C = 0.37;     // half-depth of the rounded cube
const PILL_HALF_L = 0.2;
const PILL_R = 0.28;
const CIRCLE_R = 0.41;
const GRAVITY = 17;
const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const EYE = "#16131C";
const ATLAS = 512;   // the shared buffer, in device pixels
const LIFT = 14 * DEG;

const clamp = (v: number, a = -1, b = 1) => Math.max(a, Math.min(b, v));
const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const spow = (v: number, e: number) => (v < 0 ? -Math.pow(-v, e) : Math.pow(v, e));

type Pt = [number, number];

// ---------- outlines (mirrors the paths in parts.ts) ----------

function arc(cx: number, cy: number, r: number, from: number, to: number, steps: number): Pt[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = from + ((to - from) * i) / steps;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  });
}

function quad(a: Pt, c: Pt, b: Pt, steps: number): Pt[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps, u = 1 - t;
    return [u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]];
  });
}

function cubic(a: Pt, c1: Pt, c2: Pt, b: Pt, steps: number): Pt[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps, u = 1 - t;
    return [
      u * u * u * a[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * b[0],
      u * u * u * a[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * b[1],
    ];
  });
}

function straight(a: Pt, b: Pt, steps = 6): Pt[] {
  return Array.from({ length: steps + 1 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / steps, a[1] + ((b[1] - a[1]) * i) / steps]);
}

function rounded(points: Pt[], r: number): Pt[] {
  const n = points.length;
  const toward = (a: Pt, b: Pt): Pt => {
    const dx = a[0] - b[0], dy = a[1] - b[1];
    const t = Math.min(r / Math.hypot(dx, dy), 0.5);
    return [b[0] + dx * t, b[1] + dy * t];
  };
  const out: Pt[] = [];
  let prev: Pt | null = null, first: Pt | null = null;
  for (let i = 0; i < n; i++) {
    const p0 = points[(i - 1 + n) % n], p1 = points[i], p2 = points[(i + 1) % n];
    const a = toward(p0, p1), b = toward(p2, p1);
    if (prev) out.push(...straight(prev, a));
    else first = a;
    out.push(...quad(a, p1, b, 12));
    prev = b;
  }
  return out.concat(straight(prev!, first!));
}

function regular(sides: number, radius: number, cx: number, cy: number, rot: number): Pt[] {
  return Array.from({ length: sides }, (_, i) => {
    const a = rot + (i * TAU) / sides;
    return [cx + radius * Math.cos(a), cy + radius * Math.sin(a)];
  });
}

function flower(petals: number, cx: number, cy: number, ring: number): Pt[] {
  const pts = regular(petals, ring, cx, cy, -Math.PI / 2);
  const out: Pt[] = [];
  for (let i = 0; i < petals; i++) {
    const a = pts[i], b = pts[(i + 1) % petals];
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    const start = Math.atan2(a[1] - my, a[0] - mx);
    out.push(...arc(mx, my, Math.hypot(a[0] - b[0], a[1] - b[1]) / 2, start, start + Math.PI, 16));
  }
  return out;
}

// Outlines in the 100×100 box, plus where each face sits.
const raw: Record<ShapeName, { pts: Pt[]; face: Pt; eyeScale: number }> = {
  circle: { pts: arc(50, 50, 41, 0, TAU, 72), face: [50, 48], eyeScale: 1 },
  square: {
    pts: [
      ...cubic([50, 10], [80, 10], [90, 20], [90, 50], 20),
      ...cubic([90, 50], [90, 80], [80, 90], [50, 90], 20),
      ...cubic([50, 90], [20, 90], [10, 80], [10, 50], 20),
      ...cubic([10, 50], [10, 20], [20, 10], [50, 10], 20),
    ],
    face: [50, 48],
    eyeScale: 1,
  },
  triangle: { pts: rounded([[50, 10], [93, 86], [7, 86]], 15), face: [50, 62], eyeScale: 0.9 },
  hexagon: { pts: rounded(regular(6, 44, 50, 50, -Math.PI / 2), 11), face: [50, 49], eyeScale: 1 },
  cloud: { pts: flower(7, 50, 51, 30), face: [50, 50], eyeScale: 0.95 },
  pill: {
    pts: [
      ...straight([30, 22], [70, 22]),
      ...arc(70, 50, 28, -Math.PI / 2, Math.PI / 2, 28),
      ...straight([70, 78], [30, 78]),
      ...arc(30, 50, 28, Math.PI / 2, (3 * Math.PI) / 2, 28),
    ],
    face: [50, 49],
    eyeScale: 0.95,
  },
  arch: {
    pts: [
      ...arc(50, 52, 38, Math.PI, TAU, 40),
      ...straight([88, 52], [88, 80]),
      ...quad([88, 80], [88, 90], [78, 90], 10),
      ...straight([78, 90], [22, 90]),
      ...quad([22, 90], [12, 90], [12, 80], 10),
      ...straight([12, 80], [12, 52]),
    ],
    face: [50, 54],
    eyeScale: 1,
  },
  diamond: { pts: rounded([[50, 7], [93, 50], [50, 93], [7, 50]], 13), face: [50, 49], eyeScale: 0.85 },
};

function dedupe(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.05) out.push(p);
  }
  const a = out[0], b = out[out.length - 1];
  if (Math.hypot(a[0] - b[0], a[1] - b[1]) <= 0.05) out.pop();
  return out;
}

const RADII_BINS = 256;

const shapeMeta: Record<ShapeName, { depth: number; cy?: number }> = {
  circle: { depth: CIRCLE_R, cy: CIRCLE_R },
  pill: { depth: PILL_R, cy: PILL_R },
  square: { depth: SQ_C, cy: 0.4 },
  triangle: { depth: 0.34, cy: 0.28 },
  hexagon: { depth: 0.36 },
  cloud: { depth: 0.25 },
  arch: { depth: 0.36 },
  diamond: { depth: 0.34 },
};

interface OutlineData {
  shape: ShapeName;
  pts: Pt[];
  height: number;
  width: number;
  cx: number;
  cy: number;
  depth: number;
  avgR: number;
  face: Pt;
  eyeScale: number;
  radii: Float32Array | null;
}

function buildRadii(pts: Pt[], cx: number, cy: number): Float32Array {
  const radii = new Float32Array(RADII_BINS);
  const n = pts.length;
  for (let k = 0; k < RADII_BINS; k++) {
    const a = -Math.PI + (k * TAU) / RADII_BINS;
    const dx = Math.cos(a), dy = Math.sin(a);
    let best = Infinity;
    for (let i = 0; i < n; i++) {
      const p = pts[i], q = pts[(i + 1) % n];
      const px = p[0] - cx, py = p[1] - cy;
      const ex = q[0] - p[0], ey = q[1] - p[1];
      const denom = dx * ey - dy * ex;
      if (Math.abs(denom) < 1e-9) continue;
      const t = (px * ey - py * ex) / denom;
      const u = (px * dy - py * dx) / denom;
      if (t > 0 && u >= -1e-5 && u <= 1 + 1e-5 && t < best) best = t;
    }
    radii[k] = Number.isFinite(best) ? best : 0.35;
  }
  return radii;
}

// The outline standing upright: y up, feet on the floor, centered on x.
function outline(shape: string): OutlineData {
  const s = (shape in raw ? shape : "circle") as ShapeName;
  const b = raw[s];
  const pts = dedupe(b.pts);
  let floor = -Infinity;
  for (const p of pts) floor = Math.max(floor, p[1]);
  const flat = pts.map(([x, y]) => [(x - 50) * U, (floor - y) * U] as Pt);
  let area = 0;
  for (let i = 0; i < flat.length; i++) {
    const a = flat[i], c = flat[(i + 1) % flat.length];
    area += a[0] * c[1] - c[0] * a[1];
  }
  if (area < 0) flat.reverse();
  let height = 0, width = 0;
  for (const p of flat) { height = Math.max(height, p[1]); width = Math.max(width, Math.abs(p[0])); }
  const meta = shapeMeta[s];
  const cx = 0;
  const cy = meta.cy ?? (s === "cloud" ? (floor - 51) * U : height * 0.5);
  let sumR = 0;
  for (const p of flat) sumR += Math.hypot(p[0] - cx, p[1] - cy);
  const avgR = sumR / flat.length;
  const analytic = s === "circle" || s === "pill" || s === "square";
  return {
    shape: s,
    pts: flat,
    height,
    width: width * 2,
    cx,
    cy,
    depth: meta.depth,
    avgR,
    face: [(b.face[0] - 50) * U, (floor - b.face[1]) * U] as Pt,
    eyeScale: b.eyeScale,
    radii: analytic ? null : buildRadii(flat, cx, cy),
  };
}

function rayRadius(radii: Float32Array, dx: number, dy: number): number {
  const a = Math.atan2(dy, dx);
  const f = (((a + Math.PI) / TAU) * RADII_BINS) % RADII_BINS;
  const i0 = Math.floor(f < 0 ? f + RADII_BINS : f);
  const i1 = (i0 + 1) % RADII_BINS;
  const t = f - Math.floor(f);
  return radii[i0] + (radii[i1] - radii[i0]) * t;
}

function cloudBlend(absSinPhi: number): number {
  const t = Math.min(1, absSinPhi / 0.78);
  return t * t * (3 - 2 * t);
}

// Front-hemisphere surface height z(x, y) for any point on a body's face.
function surfaceZ(o: OutlineData, x: number, y: number): number {
  const dy = y - o.cy;
  if (o.shape === "circle") {
    return Math.sqrt(Math.max(0, CIRCLE_R * CIRCLE_R - x * x - dy * dy));
  }
  if (o.shape === "pill") {
    const dx = Math.max(0, Math.abs(x) - PILL_HALF_L);
    return Math.sqrt(Math.max(0, PILL_R * PILL_R - dx * dx - dy * dy));
  }
  if (o.shape === "square") {
    const u = Math.pow(Math.abs(x) / 0.4, SQ_P) + Math.pow(Math.abs(dy) / 0.4, SQ_P);
    return SQ_C * Math.pow(Math.max(0, 1 - u), 1 / SQ_P);
  }
  const dx = x - o.cx;
  const r = Math.hypot(dx, dy);
  if (r < 1e-6) return o.depth;
  const rawR = rayRadius(o.radii!, dx, dy);
  if (o.shape === "cloud") {
    let rr = o.avgR, sinPhi = 1;
    for (let it = 0; it < 4; it++) {
      const rho = Math.min(0.995, r / rr);
      const cosPhi = Math.pow(rho, 1 / CLOUD_GAMMA_R);
      sinPhi = Math.sqrt(Math.max(0, 1 - cosPhi * cosPhi));
      rr = rawR + (o.avgR - rawR) * cloudBlend(sinPhi);
    }
    return o.depth * Math.pow(sinPhi, CLOUD_GAMMA_Z);
  }
  const rho = Math.min(0.995, r / rawR);
  const cosPhi = Math.pow(rho, 1 / GAMMA_R);
  const sinPhi = Math.sqrt(Math.max(0, 1 - cosPhi * cosPhi));
  return o.depth * Math.pow(sinPhi, GAMMA_Z);
}

// Project a 2D face point onto the curved 3D body surface, lifted slightly along the normal.
function surfacePoint(o: OutlineData, x: number, y: number, out: Float32Array, offset: number) {
  const z = surfaceZ(o, x, y);
  const eps = 0.005;
  const dzdx = (surfaceZ(o, x + eps, y) - surfaceZ(o, x - eps, y)) / (2 * eps);
  const dzdy = (surfaceZ(o, x, y + eps) - surfaceZ(o, x, y - eps)) / (2 * eps);
  let nx = -dzdx, ny = -dzdy, nz = 1;
  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len; ny /= len; nz /= len;
  out[offset] = x + nx * EYE_LIFT;
  out[offset + 1] = y + ny * EYE_LIFT;
  out[offset + 2] = z + nz * EYE_LIFT;
}

function vertexShade(y: number, height: number): number {
  const t = clamp(y / height, 0, 1);
  return 0.86 + 0.14 * t * (2 - t);
}

function finishGeometry(position: Float32Array, normal: Float32Array, color: Float32Array, index: number[]): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(position, 3));
  g.setAttribute("normal", new BufferAttribute(normal, 3));
  g.setAttribute("color", new BufferAttribute(color, 3));
  g.setIndex(index);
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

// True sphere for `circle`.
function buildSphere(o: OutlineData): BufferGeometry {
  const segs = 48, rings = 28;
  const count = (rings + 1) * segs;
  const position = new Float32Array(count * 3);
  const normal = new Float32Array(count * 3);
  const color = new Float32Array(count * 3);
  for (let j = 0; j <= rings; j++) {
    const phi = (Math.PI / 2) * (1 - (2 * j) / rings);
    const cp = Math.cos(phi), sp = Math.sin(phi);
    for (let i = 0; i < segs; i++) {
      const th = (i * TAU) / segs;
      const nx = cp * Math.cos(th), ny = cp * Math.sin(th), nz = sp;
      const k = (j * segs + i) * 3;
      position[k] = CIRCLE_R * nx;
      position[k + 1] = o.cy + CIRCLE_R * ny;
      position[k + 2] = CIRCLE_R * nz;
      normal[k] = nx; normal[k + 1] = ny; normal[k + 2] = nz;
      const v = vertexShade(position[k + 1], o.height);
      color[k] = color[k + 1] = color[k + 2] = v;
    }
  }
  const index: number[] = [];
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < segs; i++) {
      const a = j * segs + i, b = j * segs + ((i + 1) % segs);
      const c = (j + 1) * segs + i, d = (j + 1) * segs + ((i + 1) % segs);
      index.push(a, c, d, a, d, b);
    }
  }
  return finishGeometry(position, normal, color, index);
}

// True horizontal 3D capsule for `pill`.
function buildCapsule(o: OutlineData): BufferGeometry {
  const capSteps = 12, cylSteps = 8, radial = 40;
  const profile: [number, number, number, number][] = [];
  for (let s = 0; s <= capSteps; s++) {
    const a = Math.PI - (Math.PI / 2) * (s / capSteps);
    profile.push([-PILL_HALF_L + PILL_R * Math.cos(a), PILL_R * Math.sin(a), Math.cos(a), Math.sin(a)]);
  }
  for (let s = 1; s < cylSteps; s++) {
    const x = -PILL_HALF_L + (2 * PILL_HALF_L * s) / cylSteps;
    profile.push([x, PILL_R, 0, 1]);
  }
  for (let s = 0; s <= capSteps; s++) {
    const a = (Math.PI / 2) * (1 - s / capSteps);
    profile.push([PILL_HALF_L + PILL_R * Math.cos(a), PILL_R * Math.sin(a), Math.cos(a), Math.sin(a)]);
  }
  const rings = profile.length;
  const position = new Float32Array(rings * radial * 3);
  const normal = new Float32Array(rings * radial * 3);
  const color = new Float32Array(rings * radial * 3);
  for (let j = 0; j < rings; j++) {
    const [x, r, nx, nr] = profile[j];
    for (let i = 0; i < radial; i++) {
      const th = (i * TAU) / radial;
      const ct = Math.cos(th), st = Math.sin(th);
      const k = (j * radial + i) * 3;
      position[k] = x;
      position[k + 1] = o.cy + r * ct;
      position[k + 2] = r * st;
      normal[k] = nx; normal[k + 1] = nr * ct; normal[k + 2] = nr * st;
      const v = vertexShade(position[k + 1], o.height);
      color[k] = color[k + 1] = color[k + 2] = v;
    }
  }
  const index: number[] = [];
  for (let j = 0; j < rings - 1; j++) {
    for (let i = 0; i < radial; i++) {
      const a = j * radial + i, b = j * radial + ((i + 1) % radial);
      const c = (j + 1) * radial + i, d = (j + 1) * radial + ((i + 1) % radial);
      index.push(a, b, d, a, d, c);
    }
  }
  return finishGeometry(position, normal, color, index);
}

// Plump 3D rounded cube (superellipsoid) for `square`.
function buildSuperellipsoid(o: OutlineData): BufferGeometry {
  const segs = 56, rings = 28;
  const e = 2 / SQ_P;
  const a = 0.4, b = 0.4, c = SQ_C;
  const count = (rings + 1) * segs;
  const position = new Float32Array(count * 3);
  const normal = new Float32Array(count * 3);
  const color = new Float32Array(count * 3);
  for (let j = 0; j <= rings; j++) {
    const phi = (Math.PI / 2) * (1 - (2 * j) / rings);
    const cp = Math.cos(phi), sp = Math.sin(phi);
    const cpe = spow(cp, e), spe = spow(sp, e);
    const cpn = spow(cp, 2 - e), spn = spow(sp, 2 - e);
    for (let i = 0; i < segs; i++) {
      const th = (i * TAU) / segs;
      const ct = Math.cos(th), st = Math.sin(th);
      const k = (j * segs + i) * 3;
      position[k] = a * cpe * spow(ct, e);
      position[k + 1] = o.cy + b * cpe * spow(st, e);
      position[k + 2] = c * spe;
      if (j === 0) { normal[k] = 0; normal[k + 1] = 0; normal[k + 2] = 1; }
      else if (j === rings) { normal[k] = 0; normal[k + 1] = 0; normal[k + 2] = -1; }
      else {
        let nx = (cpn * spow(ct, 2 - e)) / a;
        let ny = (cpn * spow(st, 2 - e)) / b;
        let nz = spn / c;
        const l = Math.hypot(nx, ny, nz) || 1;
        normal[k] = nx / l; normal[k + 1] = ny / l; normal[k + 2] = nz / l;
      }
      const v = vertexShade(position[k + 1], o.height);
      color[k] = color[k + 1] = color[k + 2] = v;
    }
  }
  const index: number[] = [];
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < segs; i++) {
      const p0 = j * segs + i, p1 = j * segs + ((i + 1) % segs);
      const p2 = (j + 1) * segs + i, p3 = (j + 1) * segs + ((i + 1) % segs);
      index.push(p0, p2, p3, p0, p3, p1);
    }
  }
  return finishGeometry(position, normal, color, index);
}

// Star-shaped inflated dome loft for `triangle`, `hexagon`, `cloud`, `arch`, `diamond`.
function buildDome(o: OutlineData): BufferGeometry {
  const pts = o.pts;
  const n = pts.length;
  const rings = 24;
  const count = (rings + 1) * n;
  const position = new Float32Array(count * 3);
  const normal = new Float32Array(count * 3);
  const color = new Float32Array(count * 3);
  const isCloud = o.shape === "cloud";
  const gR = isCloud ? CLOUD_GAMMA_R : GAMMA_R;
  const gZ = isCloud ? CLOUD_GAMMA_Z : GAMMA_Z;
  for (let j = 0; j <= rings; j++) {
    const phi = (Math.PI / 2) * (1 - (2 * j) / rings);
    const s = Math.pow(Math.max(0, Math.cos(phi)), gR);
    const sp = Math.sin(phi);
    const z = o.depth * (sp < 0 ? -Math.pow(-sp, gZ) : Math.pow(sp, gZ));
    // Smooth the scalloped cloud petals into a clean, crease-free cushion across the face.
    const blend = isCloud ? cloudBlend(Math.abs(sp)) : 0;
    for (let i = 0; i < n; i++) {
      const k = (j * n + i) * 3;
      const dx = pts[i][0] - o.cx, dy = pts[i][1] - o.cy;
      let scale = s;
      if (blend > 0) {
        const ri = Math.hypot(dx, dy) || 1;
        scale = s * (ri + (o.avgR - ri) * blend) / ri;
      }
      position[k] = o.cx + dx * scale;
      position[k + 1] = o.cy + dy * scale;
      position[k + 2] = z;
      const v = vertexShade(position[k + 1], o.height);
      color[k] = color[k + 1] = color[k + 2] = v;
    }
  }
  const index: number[] = [];
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * n + i, b = j * n + ((i + 1) % n);
      const c = (j + 1) * n + i, d = (j + 1) * n + ((i + 1) % n);
      index.push(a, c, d, a, d, b);
    }
  }
  // Smooth area-weighted vertex normals across the closed loft.
  for (let t = 0; t < index.length; t += 3) {
    const ia = index[t] * 3, ib = index[t + 1] * 3, ic = index[t + 2] * 3;
    const abx = position[ib] - position[ia], aby = position[ib + 1] - position[ia + 1], abz = position[ib + 2] - position[ia + 2];
    const acx = position[ic] - position[ia], acy = position[ic + 1] - position[ia + 1], acz = position[ic + 2] - position[ia + 2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    normal[ia] += nx; normal[ia + 1] += ny; normal[ia + 2] += nz;
    normal[ib] += nx; normal[ib + 1] += ny; normal[ib + 2] += nz;
    normal[ic] += nx; normal[ic + 1] += ny; normal[ic + 2] += nz;
  }
  for (let i = 0; i < count; i++) {
    const k = i * 3;
    if (i < n) { normal[k] = 0; normal[k + 1] = 0; normal[k + 2] = 1; }
    else if (i >= rings * n) { normal[k] = 0; normal[k + 1] = 0; normal[k + 2] = -1; }
    else {
      const l = Math.hypot(normal[k], normal[k + 1], normal[k + 2]) || 1;
      normal[k] /= l; normal[k + 1] /= l; normal[k + 2] /= l;
    }
  }
  return finishGeometry(position, normal, color, index);
}

function sculpt(o: OutlineData): BufferGeometry {
  if (o.shape === "circle") return buildSphere(o);
  if (o.shape === "pill") return buildCapsule(o);
  if (o.shape === "square") return buildSuperellipsoid(o);
  return buildDome(o);
}

// ---------- 2D eye templates projected flush onto the 3D surface ----------

interface FlatTemplate {
  xy: Float32Array;
  index: Uint16Array;
}

function eyeTemplate(style: keyof typeof eyeSizes): FlatTemplate {
  const [w, h] = eyeSizes[style].map((v) => v * U);
  const r = Math.min(w, h) / 2, x = w / 2, y = h / 2;
  const rim: Pt[] = [];
  const segs = 8;
  const corner = (cx: number, cy: number, from: number) => {
    for (let s = 0; s <= segs; s++) {
      const a = from + ((Math.PI / 2) * s) / segs;
      rim.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  };
  corner(x - r, -y + r, -Math.PI / 2);
  corner(x - r, y - r, 0);
  corner(-x + r, y - r, Math.PI / 2);
  corner(-x + r, -y + r, Math.PI);

  // Center + mid ring (0.55) + outer rim so curved triangles hug the body smoothly.
  const n = rim.length;
  const xy = new Float32Array((1 + 2 * n) * 2);
  for (let i = 0; i < n; i++) {
    const mid = (1 + i) * 2, out = (1 + n + i) * 2;
    xy[mid] = rim[i][0] * 0.55; xy[mid + 1] = rim[i][1] * 0.55;
    xy[out] = rim[i][0]; xy[out + 1] = rim[i][1];
  }
  const idx: number[] = [];
  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    const m0 = 1 + i, m1 = 1 + next;
    const o0 = 1 + n + i, o1 = 1 + n + next;
    idx.push(0, m0, m1);
    idx.push(m0, o0, o1, m0, o1, m1);
  }
  return { xy, index: new Uint16Array(idx) };
}

// The closed, smiling eye of a bot that has just finished something.
const SMILE_R = 7.4 * U, SMILE_T = 3 * U, SMILE_A = 19 * DEG;
function smileTemplate(): FlatTemplate {
  const xy: number[] = [];
  const idx: number[] = [];
  const drop = -5.4 * U;
  const segs = 24;
  for (let s = 0; s <= segs; s++) {
    const a = SMILE_A + ((Math.PI - 2 * SMILE_A) * s) / segs;
    for (const rr of [SMILE_R - SMILE_T, SMILE_R + SMILE_T]) {
      xy.push(rr * Math.cos(a), rr * Math.sin(a) + drop);
    }
  }
  for (let s = 0; s < segs; s++) {
    const i0 = s * 2;
    idx.push(i0, i0 + 1, i0 + 3, i0, i0 + 3, i0 + 2);
  }
  for (const a of [SMILE_A, Math.PI - SMILE_A]) {
    const cx = Math.cos(a) * SMILE_R, cy = Math.sin(a) * SMILE_R + drop;
    const c = xy.length / 2;
    xy.push(cx, cy);
    for (let s = 0; s < 16; s++) {
      const t = (TAU * s) / 16;
      xy.push(cx + SMILE_T * Math.cos(t), cy + SMILE_T * Math.sin(t));
    }
    for (let s = 0; s < 16; s++) idx.push(c, c + 1 + s, c + 1 + ((s + 1) % 16));
  }
  return { xy: new Float32Array(xy), index: new Uint16Array(idx) };
}

function dynamicMesh(tpl: FlatTemplate, material: MeshBasicMaterial): Mesh {
  const g = new BufferGeometry();
  const pos = new Float32Array((tpl.xy.length / 2) * 3);
  g.setAttribute("position", new BufferAttribute(pos, 3));
  g.setIndex(new BufferAttribute(tpl.index, 1));
  const m = new Mesh(g, material);
  m.frustumCulled = false;
  return m;
}

function projectEye(
  mesh: Mesh, tpl: FlatTemplate, o: OutlineData,
  fx: number, fy: number, ex: number, ey: number,
  sx: number, sy: number, rot: number, lidsY: number,
) {
  const attr = mesh.geometry.getAttribute("position") as BufferAttribute;
  const out = attr.array as Float32Array;
  const xy = tpl.xy;
  const cr = Math.cos(rot), sr = Math.sin(rot);
  const count = xy.length / 2;
  for (let i = 0; i < count; i++) {
    const ux = xy[i * 2] * sx;
    const uy = xy[i * 2 + 1] * sy;
    const rx = ux * cr - uy * sr;
    const ry = ux * sr + uy * cr;
    surfacePoint(o, fx + ex + rx, fy + (ey + ry) * lidsY, out, i * 3);
  }
  attr.needsUpdate = true;
}

let shadowTexture: CanvasTexture | null = null;
function shadowMap(): CanvasTexture {
  if (shadowTexture) return shadowTexture;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(0,0,0,1)");
  g.addColorStop(0.55, "rgba(0,0,0,.38)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  shadowTexture = new CanvasTexture(c);
  return shadowTexture;
}

const cache = new Map<string, unknown>();
const cached = <T,>(key: string, make: () => T): T => {
  if (!cache.has(key)) cache.set(key, make());
  return cache.get(key) as T;
};

// ---------- the shared scene ----------

interface Rig {
  scene: Scene;
  camera: PerspectiveCamera;
  renderer: WebGLRenderer;
  canvas: HTMLCanvasElement;
  body: Mesh;
  material: MeshStandardMaterial;
  shadow: Mesh;
  pivot: Group;
  face: Group;
  open: Mesh[];
  shut: Mesh[];
  openTpl: FlatTemplate;
  shutTpl: FlatTemplate;
  outline: OutlineData;
  shape: string;
  hue: string;
  eyes: string;
  eyeMaterial: MeshBasicMaterial;
}

let rig: Rig | null = null;

/** Throws if this browser has no WebGL, so callers can fall back. */
function build(): Rig {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = ATLAS;
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  // A lost context takes the whole rig with it. Drop it, so the next paint
  // builds a fresh one instead of drawing into a dead renderer.
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    if (rig && rig.renderer === renderer) {
      // The old renderer's resources belong to the dead context; release them.
      try { renderer.dispose(); } catch { /* already gone with the context */ }
      rig = null;
    }
  });
  renderer.setPixelRatio(1);
  renderer.setSize(ATLAS, ATLAS, false);
  renderer.setClearColor(0x000000, 0);

  const scene = new Scene();
  scene.add(new HemisphereLight(0xffffff, 0xb8b0a8, 1.95));
  const key = new DirectionalLight(0xffffff, 1.55);
  key.position.set(-2.8, 5.5, 5.2);
  scene.add(key);
  const rim = new DirectionalLight(0xffffff, 0.95);
  rim.position.set(4.2, 2.8, -3.5);
  scene.add(rim);

  const material = new MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.72, metalness: 0 });
  const body = new Mesh(new BufferGeometry(), material);
  const shadow = new Mesh(
    new PlaneGeometry(1, 1),
    new MeshBasicMaterial({ map: shadowMap(), color: 0x000000, transparent: true, opacity: 0.2, depthWrite: false }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.002;
  shadow.renderOrder = -1;
  const pivot = new Group();
  const face = new Group();
  pivot.add(body, face);
  scene.add(shadow, pivot);

  const openTpl = cached("e:dot", () => eyeTemplate("dot"));
  const shutTpl = cached("smile", () => smileTemplate());
  const eyeMaterial = new MeshBasicMaterial({ color: EYE });
  const open: Mesh[] = [];
  const shut: Mesh[] = [];
  for (let i = 0; i < 2; i++) {
    const o = dynamicMesh(openTpl, eyeMaterial);
    const s = dynamicMesh(shutTpl, eyeMaterial);
    s.visible = false;
    open.push(o);
    shut.push(s);
    face.add(o, s);
  }
  return {
    scene, camera: new PerspectiveCamera(13, 1, 0.1, 200), renderer, canvas, body, material, shadow, pivot, face,
    open, shut, openTpl, shutTpl,
    outline: outline("circle"), shape: "", hue: "", eyes: "dot",
    eyeMaterial,
  };
}

function setEyes(r: Rig, style: string) {
  r.eyes = style;
  r.openTpl = cached(`e:${style}`, () => eyeTemplate(style as EyeStyle));
}

function setShape(r: Rig, shape: string, eyes: string) {
  const fresh = r.shape !== shape;
  if (fresh) {
    r.shape = shape;
    r.outline = cached(`o:${shape}`, () => outline(shape));
    r.body.geometry = cached(`b:${shape}`, () => sculpt(r.outline));
    r.shadow.userData.w = shape === "pill" ? 0.88 : shape === "triangle" || shape === "arch" ? 0.92 : 0.82;
  }
  if (r.eyes !== eyes) setEyes(r, eyes);
}

// Fit the camera so the body fills the square, seen a little from above.
function frame(r: Rig) {
  const { height, width, depth } = r.outline;
  const tall = height * Math.cos(LIFT) + 2 * depth * Math.sin(LIFT);
  const extent = Math.max(tall, width) / 0.88;
  const dist = extent / (2 * Math.tan(6.5 * DEG));
  const cy = height * 0.515;
  r.camera.position.set(0, cy + Math.sin(LIFT) * dist, Math.cos(LIFT) * dist);
  r.camera.lookAt(0, cy, 0);
  r.camera.updateProjectionMatrix();
}

// ---------- one avatar's animation ----------

export interface Gaze { x: number; y: number }

export interface Anim {
  static?: boolean;
  mood: Mood;
  gaze: Gaze;
  gazeTo: Gaze;
  gazeRate: number;
  phase: number;
  t: number;
  lastDt?: number;
  driftAt: number;
  y: number;
  vy: number;
  air: boolean;
  squash: number;
  squashV: number;
  lean: number;
  lift: number;
  blink: number;
  lids: number;
  nextBlink: number;
  happy: number;
  eye: { tx: number; ty: number; sx: number; sy: number; rot: number }[];
  hopAt: number;
  hopPower: number;
}

export function newAnim(): Anim {
  return {
    mood: "idle", gaze: { x: 0, y: 0 }, gazeTo: { x: 0, y: 0 }, gazeRate: rand(5, 9),
    phase: rand(0, 10), t: 0, driftAt: rand(0.4, 2.4), y: 0, vy: 0, air: false,
    squash: 0, squashV: 0, lean: 0, lift: 0, blink: 0, lids: 1, nextBlink: rand(1, 4), happy: 0,
    eye: [-1, 1].map(() => ({ tx: 0, ty: 0, sx: 1, sy: 1, rot: 0 })),
    hopAt: -1, hopPower: 3.2,
  };
}

/** Bring a mood change to life: a bot that just finished hops. */
export function setMood(a: Anim, mood: Mood) {
  if (mood === a.mood) return;
  a.mood = mood;
  if (mood === "done" && !a.air && a.hopAt < 0) {
    a.squashV += 2.4;
    a.hopAt = 0.1;
    a.hopPower = 3.2;
  }
}

/**
 * Advance one avatar and paint it into its canvas. `dt` is in seconds.
 * Paints at most `budget` device pixels across.
 */
export function paint(
  canvas: HTMLCanvasElement, look: Traits, a: Anim, dt: number, budget = ATLAS,
): void {
  rig = rig ?? build();
  const r = rig;
  const px = Math.max(8, Math.min(Math.round(budget), ATLAS));

  // A body change is a pop, not a cut.
  setShape(r, look.shape, look.eyes);
  // One rig serves every avatar, so its look is set outright each paint.
  if (r.hue !== look.hue) {
    r.hue = look.hue;
    r.material.color.set(hues[look.hue].body);
    r.eyeMaterial.color.set(hues[look.hue].eye);
  }

  update(a, dt, a.t, !!a.static);
  frame(r);

  const y0 = 0; // the shared buffer's bottom-left square
  r.renderer.setScissorTest(true);
  r.renderer.setScissor(0, y0, px, px);
  r.renderer.setViewport(0, y0, px, px);
  r.renderer.render(r.scene, r.camera);

  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  if (canvas.width !== px) { canvas.width = px; canvas.height = px; }
  ctx.clearRect(0, 0, px, px);
  ctx.drawImage(r.canvas, 0, ATLAS - px, px, px, 0, 0, px, px);
}

function update(a: Anim, dt: number, t: number, still: boolean) {
  const r = rig!;

  if (a.hopAt >= 0) {
    a.hopAt -= dt;
    if (a.hopAt < 0) { a.vy = a.hopPower; a.air = true; a.squashV -= 3; }
  }
  if (a.air) {
    a.vy -= GRAVITY * dt;
    a.y += a.vy * dt;
    if (a.y <= 0) { a.squashV += Math.min(-a.vy, 9) * 0.5; a.y = 0; a.vy = 0; a.air = false; }
  }
  // A steady spring, stepped in halves so a long frame cannot bounce it.
  for (let i = 0; i < 2; i++) {
    const h = dt / 2;
    a.squashV += (-210 * a.squash - 13 * a.squashV) * h;
    a.squash += a.squashV * h;
  }

  const g = ease(a.gazeRate, dt);
  a.gaze.x += (a.gazeTo.x - a.gaze.x) * g;
  a.gaze.y += (a.gazeTo.y - a.gaze.y) * g;

  const mood = a.mood;
  const p = t + a.phase;
  let lean = 0, lift = 0, breathe = 0, scan = 0;
  if (!still) {
    if (mood === "idle" || mood === "done") breathe = Math.sin((p * TAU) / 4.2);
    else if (mood === "sleepy") breathe = Math.sin((p * TAU) / 6) * 1.3;
    else if (mood === "thinking") { lean = Math.sin((p * TAU) / 3) * 4 * DEG; scan = Math.sin((p * TAU) / 3) * 2 * U; }
    else if (mood === "working") lift = Math.pow(Math.sin((p * Math.PI) / 1.15), 2);
    else if (mood === "waiting") lean = (5.5 + 1.5 * Math.sin((p * TAU) / 2.4)) * DEG;
    else if (mood === "blocked") {
      const c = (p % 2.6) / 2.6;
      if (c > 0.7 && c < 0.92) lean = Math.sin(((c - 0.7) / 0.22) * TAU * 2.5) * 5 * DEG * (1 - (c - 0.7) / 0.22);
    }
  } else if (mood === "waiting") lean = 6 * DEG;
  a.lean += (lean - a.lean) * ease(mood === "blocked" ? 40 : 7, dt);
  a.lift += (lift - a.lift) * ease(18, dt);

  const q = a.squash - a.lift * 0.014;
  const sy = 1 - q - breathe * 0.012;
  const sx = 1 + q * 0.62 + breathe * 0.009;
  r.pivot.scale.set(sx, sy, sx);
  r.pivot.position.y = a.y + a.lift * 0.035 * r.outline.height;
  r.pivot.rotation.set(-a.gaze.y * 0.24, a.gaze.x * 0.35, a.lean - a.gaze.x * 0.03);

  const h = clamp(a.y / 1.6, 0, 1);
  const w = (r.shadow.userData.w as number) * (1 - h * 0.35) * sx;
  const shadowRatio = clamp((2 * r.outline.depth) / r.outline.width, 0.72, 1.0);
  r.shadow.scale.set(w, w * shadowRatio, 1);
  (r.shadow.material as MeshBasicMaterial).opacity = 0.2 * (1 - h * 0.75);

  const fx = r.outline.face[0] + a.gaze.x * 3 * U + scan;
  const fy = r.outline.face[1] + a.gaze.y * 2 * U;

  if (!still && mood !== "sleepy") {
    a.nextBlink -= dt;
    if (a.nextBlink < 0) {
      a.blink = 0.11;
      a.nextBlink = Math.random() < 0.2 ? 0.26 : rand(2.4, 6.5);
    }
  }
  a.blink = Math.max(0, a.blink - dt);
  a.lids += ((a.blink > 0 ? 0.1 : 1) - a.lids) * ease(60, dt);

  const happy = mood === "done";
  a.happy += ((happy ? 1 : 0) - a.happy) * ease(16, dt);
  const s = r.outline.eyeScale;
  const gap = 12 * s * U;
  const k = ease(still ? 1000 : 15, dt);
  ([-1, 1] as const).forEach((side, i) => {
    const to = pose(mood, side, a.gaze.x * 2.4, a.gaze.y * 1.6);
    const e = a.eye[i];
    e.tx += (to.tx - e.tx) * k;
    e.ty += (to.ty - e.ty) * k;
    e.sx += (to.sx - e.sx) * k;
    e.sy += (to.sy - e.sy) * k;
    e.rot += (to.rot - e.rot) * k;
    const open = r.open[i], shut = r.shut[i];
    open.visible = a.happy < 0.96;
    shut.visible = a.happy > 0.5;
    if (open.visible) {
      projectEye(
        open, r.openTpl, r.outline, fx, fy,
        side * gap + (e.tx + a.gaze.x * 2.4) * U,
        -(e.ty - a.gaze.y * 1.6) * U,
        e.sx * s, e.sy * s * (1 - a.happy), -e.rot * DEG, a.lids,
      );
    }
    if (shut.visible) {
      projectEye(shut, r.shutTpl, r.outline, fx, fy, side * gap, 0, s, s, 0, a.lids);
    }
  });
}

// ---------- the page's one animation loop ----------

export interface ViewOpts {
  look: Traits;
  mood: Mood;
  /** CSS pixels. */
  size: number;
  dpr: number;
  lookAt: Gaze | null;
  lively?: boolean;
  static?: boolean;
  live?: boolean;
}

interface View {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D | null;
  opts: ViewOpts;
  anim: Anim;
  visible: boolean;
  painted: number;
  dirty: boolean;
  io: IntersectionObserver;
  step(now: number): void;
}

const views = new Set<View>();
let raf = 0;

function loop(now: number) {
  raf = 0;
  for (const v of views) v.step(now);
  if (views.size) raf = requestAnimationFrame(loop);
}

function wake() {
  if (!raf && views.size) raf = requestAnimationFrame(loop);
}

/** Paint one avatar: the shared loop draws only what is on screen. */
export function mount(canvas: HTMLCanvasElement, opts: ViewOpts) {
  const view: View = {
    canvas,
    ctx: canvas.getContext("2d"),
    opts,
    anim: newAnim(),
    visible: true,
    painted: 0,
    dirty: true,
    io: new IntersectionObserver(([e]) => { view.visible = e.isIntersecting; }, { rootMargin: "64px" }),
    step(now) {
      const { look, mood, size, dpr, lookAt, lively, static: still, live } = view.opts;
      if (!view.visible || document.hidden) return;
      const interval = still ? Infinity : size >= 64 ? 0 : size >= 32 ? 50 : 90;
      if (!view.dirty && now - view.painted < interval) return;

      const dt = view.anim.lastDt ? Math.min((now - view.painted) / 1000, 0.05) : 1 / 60;
      view.anim.lastDt = now;
      view.anim.t += dt;
      view.anim.static = still;

      // Where it looks: the pointer, or a slow wander of its own.
      if (lookAt) {
        view.anim.gazeTo.x = clamp(lookAt.x);
        view.anim.gazeTo.y = clamp(lookAt.y);
      } else {
        // A bot with no cursor to follow (the macOS app, Android's
        // Anim.drift) still turns side to side, shows its top and looks up
        // from below. Up and down go as far as the pointer steers (±1
        // lively, ±0.8 otherwise); side to side keeps the old reach (±1.25
        // lively, a little past the pointer's; ±0.8 otherwise).
        view.anim.driftAt -= dt;
        if (view.anim.driftAt < 0) {
          const wide = lively ? 1.25 : 0.8, tall = lively ? 1 : 0.8;
          view.anim.driftAt = lively ? rand(1.4, 3.1) : rand(2.8, 5.2);
          view.anim.gazeTo = Math.random() < (lively ? 0.25 : 0.35)
            ? { x: 0, y: 0 }
            : { x: rand(-wide, wide), y: rand(-tall, tall) };
        }
      }
      setMood(view.anim, mood);

      const px = Math.round(size * dpr);
      if (view.canvas.width !== px) { view.canvas.width = px; view.canvas.height = px; view.ctx = view.canvas.getContext("2d"); }
      paint(view.canvas, look, view.anim, dt, px);

      if (live && view.ctx) {
        const r = px * 7.5 / 106, x = px * (84 + 3) / 106, y = px * (84 + 3) / 106;
        const pulse = still ? 1 : 1 - 0.18 * ((1 - Math.cos((view.anim.t * TAU) / 1.8)) / 2);
        // The ring is the page background, so the dot reads on any theme.
        const bg = getComputedStyle(view.canvas).getPropertyValue("--bg").trim() || "#fff";
        view.ctx.beginPath();
        view.ctx.arc(x, y, r * 1.9, 0, TAU);
        view.ctx.fillStyle = bg;
        view.ctx.fill();
        view.ctx.beginPath();
        view.ctx.arc(x, y, r * pulse, 0, TAU);
        view.ctx.fillStyle = "#8B5CF6";
        view.ctx.fill();
      }

      view.painted = now;
      view.dirty = false;
    },
  };
  view.io.observe(canvas);
  views.add(view);
  view.step(performance.now());
  wake();
  return {
    update(next: ViewOpts) {
      const prev = view.opts;
      view.opts = next;
      if (prev.look.shape !== next.look.shape || prev.look.hue !== next.look.hue || prev.look.eyes !== next.look.eyes) {
        // A look change is a pop, not a cut.
        view.anim.squashV -= 3.2;
      }
      if (prev.mood !== next.mood) view.dirty = true;
      view.dirty = true;
      wake();
    },
    dispose() {
      view.io.disconnect();
      views.delete(view);
    },
  };
}

/** True when this browser can draw the bots in three dimensions.
 *  Asked once: a probe canvas per avatar would eat the context budget. */
let canDraw: boolean | null = null;
export function supported(): boolean {
  if (canDraw !== null) return canDraw;
  try {
    const c = document.createElement("canvas");
    canDraw = !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    canDraw = false;
  }
  return canDraw;
}
