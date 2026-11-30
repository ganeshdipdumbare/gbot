// The crew, in three dimensions. Full-depth sculpted 3D bodies with flush
// curved eyes and a soft satin finish, matching packages/characters/src/gl.ts.
// Nothing here is a model file; every body is built from the outlines in shapes.js.

import {
  BufferAttribute, BufferGeometry, CanvasTexture, Color, DirectionalLight, Group,
  HemisphereLight, Mesh, MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry,
  Raycaster, Scene, Vector2, Vector3, WebGLRenderer,
} from "three";
import { EYE, bodies, eyeSizes, hues, pose } from "./shapes.js";

const U = 0.01;        // one unit of the 100-box, in world units
const EYE_LIFT = 0.0045;
const GAMMA_R = 0.88;
const GAMMA_Z = 0.92;
const CLOUD_GAMMA_R = 0.78;
const CLOUD_GAMMA_Z = 0.62;
const SQ_P = 3.4;
const SQ_C = 0.37;
const PILL_HALF_L = 0.2;
const PILL_R = 0.28;
const CIRCLE_R = 0.41;
const RADII_BINS = 256;
const GRAVITY = 17;
const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

const clamp = (v, a = -1, b = 1) => Math.max(a, Math.min(b, v));
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);
const rand = (a, b) => a + Math.random() * (b - a);
const spow = (v, e) => (v < 0 ? -Math.pow(-v, e) : Math.pow(v, e));

// ---------- geometry ----------

const shapeMeta = {
  circle: { depth: CIRCLE_R, cy: CIRCLE_R },
  pill: { depth: PILL_R, cy: PILL_R },
  square: { depth: SQ_C, cy: 0.4 },
  triangle: { depth: 0.34, cy: 0.28 },
  hexagon: { depth: 0.36 },
  cloud: { depth: 0.25 },
  arch: { depth: 0.36 },
  diamond: { depth: 0.34 },
};

function buildRadii(pts, cx, cy) {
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
function outline(shape) {
  const s = shape in bodies ? shape : "circle";
  const b = bodies[s];
  let floor = -Infinity;
  for (const p of b.pts) floor = Math.max(floor, p[1]);
  const pts = b.pts.map(([x, y]) => [(x - 50) * U, (floor - y) * U]);
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], c = pts[(i + 1) % pts.length];
    area += a[0] * c[1] - c[0] * a[1];
  }
  if (area < 0) pts.reverse();
  let height = 0, width = 0;
  for (const p of pts) { height = Math.max(height, p[1]); width = Math.max(width, Math.abs(p[0])); }
  const meta = shapeMeta[s];
  const cx = 0;
  const cy = meta.cy ?? (s === "cloud" ? (floor - 51) * U : height * 0.5);
  let sumR = 0;
  for (const p of pts) sumR += Math.hypot(p[0] - cx, p[1] - cy);
  const avgR = sumR / pts.length;
  const analytic = s === "circle" || s === "pill" || s === "square";
  return {
    shape: s,
    pts,
    height,
    width: width * 2,
    cx,
    cy,
    depth: meta.depth,
    avgR,
    face: [(b.face[0] - 50) * U, (floor - b.face[1]) * U],
    eyeScale: b.eyeScale,
    radii: analytic ? null : buildRadii(pts, cx, cy),
  };
}

function rayRadius(radii, dx, dy) {
  const a = Math.atan2(dy, dx);
  const f = (((a + Math.PI) / TAU) * RADII_BINS) % RADII_BINS;
  const i0 = Math.floor(f < 0 ? f + RADII_BINS : f);
  const i1 = (i0 + 1) % RADII_BINS;
  const t = f - Math.floor(f);
  return radii[i0] + (radii[i1] - radii[i0]) * t;
}

function cloudBlend(absSinPhi) {
  const t = Math.min(1, absSinPhi / 0.78);
  return t * t * (3 - 2 * t);
}

function surfaceZ(o, x, y) {
  const dy = y - o.cy;
  if (o.shape === "circle") return Math.sqrt(Math.max(0, CIRCLE_R * CIRCLE_R - x * x - dy * dy));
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
  const rawR = rayRadius(o.radii, dx, dy);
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

function surfacePoint(o, x, y, out, offset) {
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

function vertexShade(y, height) {
  const t = clamp(y / height, 0, 1);
  return 0.86 + 0.14 * t * (2 - t);
}

function finishGeometry(position, normal, color, index) {
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(position, 3));
  g.setAttribute("normal", new BufferAttribute(normal, 3));
  g.setAttribute("color", new BufferAttribute(color, 3));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}

function buildSphere(o) {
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
  const index = [];
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < segs; i++) {
      const a = j * segs + i, b = j * segs + ((i + 1) % segs);
      const c = (j + 1) * segs + i, d = (j + 1) * segs + ((i + 1) % segs);
      index.push(a, c, d, a, d, b);
    }
  }
  return finishGeometry(position, normal, color, index);
}

function buildCapsule(o) {
  const capSteps = 12, cylSteps = 8, radial = 40;
  const profile = [];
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
  const index = [];
  for (let j = 0; j < rings - 1; j++) {
    for (let i = 0; i < radial; i++) {
      const a = j * radial + i, b = j * radial + ((i + 1) % radial);
      const c = (j + 1) * radial + i, d = (j + 1) * radial + ((i + 1) % radial);
      index.push(a, b, d, a, d, c);
    }
  }
  return finishGeometry(position, normal, color, index);
}

function buildSuperellipsoid(o) {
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
        const nx = (cpn * spow(ct, 2 - e)) / a;
        const ny = (cpn * spow(st, 2 - e)) / b;
        const nz = spn / c;
        const l = Math.hypot(nx, ny, nz) || 1;
        normal[k] = nx / l; normal[k + 1] = ny / l; normal[k + 2] = nz / l;
      }
      const v = vertexShade(position[k + 1], o.height);
      color[k] = color[k + 1] = color[k + 2] = v;
    }
  }
  const index = [];
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < segs; i++) {
      const p0 = j * segs + i, p1 = j * segs + ((i + 1) % segs);
      const p2 = (j + 1) * segs + i, p3 = (j + 1) * segs + ((i + 1) % segs);
      index.push(p0, p2, p3, p0, p3, p1);
    }
  }
  return finishGeometry(position, normal, color, index);
}

function buildDome(o) {
  const pts = o.pts, n = pts.length, rings = 24;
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
  const index = [];
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * n + i, b = j * n + ((i + 1) % n);
      const c = (j + 1) * n + i, d = (j + 1) * n + ((i + 1) % n);
      index.push(a, c, d, a, d, b);
    }
  }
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

function sculpt(o) {
  if (o.shape === "circle") return buildSphere(o);
  if (o.shape === "pill") return buildCapsule(o);
  if (o.shape === "square") return buildSuperellipsoid(o);
  return buildDome(o);
}

function eyeTemplate(style) {
  const [w, h] = eyeSizes[style].map((v) => v * U);
  const r = Math.min(w, h) / 2, x = w / 2, y = h / 2;
  const rim = [];
  const segs = 8;
  const corner = (cx, cy, from) => {
    for (let s = 0; s <= segs; s++) {
      const a = from + ((Math.PI / 2) * s) / segs;
      rim.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  };
  corner(x - r, -y + r, -Math.PI / 2);
  corner(x - r, y - r, 0);
  corner(-x + r, y - r, Math.PI / 2);
  corner(-x + r, -y + r, Math.PI);
  const n = rim.length;
  const xy = new Float32Array((1 + 2 * n) * 2);
  for (let i = 0; i < n; i++) {
    const mid = (1 + i) * 2, out = (1 + n + i) * 2;
    xy[mid] = rim[i][0] * 0.55; xy[mid + 1] = rim[i][1] * 0.55;
    xy[out] = rim[i][0]; xy[out + 1] = rim[i][1];
  }
  const idx = [];
  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    const m0 = 1 + i, m1 = 1 + next;
    const o0 = 1 + n + i, o1 = 1 + n + next;
    idx.push(0, m0, m1, m0, o0, o1, m0, o1, m1);
  }
  return { xy, index: new Uint16Array(idx) };
}

// The closed, smiling eye of a bot that has just finished something.
const SMILE_R = 7.4 * U, SMILE_T = 3 * U, SMILE_A = 19 * DEG;
function smileTemplate() {
  const xy = [], idx = [];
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

function dynamicMesh(tpl, material) {
  const g = new BufferGeometry();
  const pos = new Float32Array((tpl.xy.length / 2) * 3);
  g.setAttribute("position", new BufferAttribute(pos, 3));
  g.setIndex(new BufferAttribute(tpl.index, 1));
  const m = new Mesh(g, material);
  m.frustumCulled = false;
  return m;
}

function projectEye(mesh, tpl, o, fx, fy, ex, ey, sx, sy, rot, lidsY) {
  const attr = mesh.geometry.getAttribute("position");
  const out = attr.array;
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

let shadowTexture;
function shadowMap() {
  if (shadowTexture) return shadowTexture;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(0,0,0,1)");
  g.addColorStop(0.55, "rgba(0,0,0,.38)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  shadowTexture = new CanvasTexture(c);
  return shadowTexture;
}

const geometryCache = new Map();
const cached = (key, make) => {
  if (!geometryCache.has(key)) geometryCache.set(key, make());
  return geometryCache.get(key);
};

// ---------- one bot ----------

class Spring {
  constructor(k, c) { this.k = k; this.c = c; this.x = 0; this.v = 0; this.to = 0; }
  step(dt) {
    this.v += (-this.k * (this.x - this.to) - this.c * this.v) * dt;
    this.x += this.v * dt;
  }
}

const eyeMaterial = new MeshBasicMaterial({ color: EYE });
const shadowGeometry = new PlaneGeometry(1, 1);

export class Bot {
  constructor({ name = "", shape, hue, eyes, size = 1 }) {
    this.name = name;
    this.size = size;
    this.mood = "idle";
    this.phase = Math.random() * 10;
    this.gaze = { x: 0, y: 0 };
    this.gazeTo = { x: 0, y: 0 };
    this.gazeRate = rand(5, 9);
    this.y = 0;
    this.vy = 0;
    this.air = false;
    this.squash = new Spring(210, 13);
    this.lean = 0;
    this.lift = 0;
    this.hover = 0;
    this.hovered = false;
    this.blink = 0;
    this.lidsY = 1;
    this.nextBlink = rand(1, 4);
    this.happy = 0;
    this.jumpAt = -1;
    this.eye = [-1, 1].map(() => ({ tx: 0, ty: 0, sx: 1, sy: 1, rot: 0 }));
    this.tint = new Color(hues[hue]);

    this.root = new Group();
    this.root.scale.setScalar(size);
    this.shadow = new Mesh(
      shadowGeometry,
      new MeshBasicMaterial({ map: shadowMap(), color: 0x000000, transparent: true, opacity: 0.2, depthWrite: false }),
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = 0.002;
    this.shadow.renderOrder = -1;
    this.pivot = new Group();
    this.material = new MeshStandardMaterial({ color: this.tint.clone(), vertexColors: true, roughness: 0.72, metalness: 0 });
    this.body = new Mesh(new BufferGeometry(), this.material);
    this.body.userData.bot = this;
    this.face = new Group();
    this.openTpl = cached("e:dot", () => eyeTemplate("dot"));
    this.shutTpl = cached("smile", () => smileTemplate());
    this.open = [];
    this.shut = [];
    for (let i = 0; i < 2; i++) {
      const open = dynamicMesh(this.openTpl, eyeMaterial);
      const shut = dynamicMesh(this.shutTpl, eyeMaterial);
      shut.visible = false;
      this.open.push(open);
      this.shut.push(shut);
      this.face.add(open, shut);
    }
    this.pivot.add(this.body, this.face);
    this.root.add(this.shadow, this.pivot);
    this.setLook({ shape, hue, eyes });
  }

  setLook({ shape = this.shape, hue = this.hue, eyes = this.eyes }) {
    if (shape !== this.shape) {
      this.shape = shape;
      this.outline = cached(`o:${shape}`, () => outline(shape));
      this.body.geometry = cached(`b:${shape}`, () => sculpt(this.outline));
    }
    if (eyes !== this.eyes) {
      this.eyes = eyes;
      this.openTpl = cached(`e:${eyes}`, () => eyeTemplate(eyes));
    }
    if (hue !== this.hue) {
      this.hue = hue;
      this.tint.set(hues[hue]);
    }
    this.shadow.userData.w = this.shape === "pill" ? 0.88 : this.shape === "triangle" || this.shape === "arch" ? 0.92 : 0.82;
  }

  setMood(mood) {
    if (mood === this.mood) return;
    this.mood = mood;
    if (mood === "done") this.hop();
  }

  // A drop from above, for the entrance.
  drop(height, delay) {
    this.y = height;
    this.vy = 0;
    this.air = true;
    this.hold = delay;
    this.root.visible = false;
  }

  hop(power = 3.2) {
    if (this.air || this.jumpAt >= 0) return;
    this.squash.v += 2.4;      // crouch first
    this.jumpAt = 0.1;
    this.jumpPower = power;
  }

  // A pop of squash and stretch, for when its look changes.
  pop() {
    this.squash.v -= 3.2;
  }

  update(dt, t, still) {
    if (this.hold > 0) {
      this.hold -= dt;
      if (this.hold > 0) return;
      this.root.visible = true;
    }

    // Up and down.
    if (this.jumpAt >= 0) {
      this.jumpAt -= dt;
      if (this.jumpAt < 0) {
        this.vy = this.jumpPower;
        this.air = true;
        this.squash.v -= 3;
      }
    }
    if (this.air) {
      this.vy -= GRAVITY * dt;
      this.y += this.vy * dt;
      if (this.y <= 0) {
        this.squash.v += Math.min(-this.vy, 9) * 0.5;
        this.y = 0;
        this.vy = 0;
        this.air = false;
      }
    }
    this.squash.step(dt);

    // Where it looks.
    const g = ease(this.gazeRate, dt);
    this.gaze.x += (this.gazeTo.x - this.gaze.x) * g;
    this.gaze.y += (this.gazeTo.y - this.gaze.y) * g;

    // How the mood moves the body.
    const mood = this.mood;
    const p = t + this.phase;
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
    this.lean += (lean - this.lean) * ease(mood === "blocked" ? 40 : 7, dt);
    this.lift += (lift - this.lift) * ease(18, dt);
    this.hover += ((this.hovered ? 1 : 0) - this.hover) * ease(12, dt);

    const q = this.squash.x - this.lift * 0.014 + this.hover * -0.03;
    const sy = 1 - q - breathe * 0.012;
    const sx = 1 + q * 0.62 + breathe * 0.009;
    this.pivot.scale.set(sx, sy, sx);
    this.pivot.position.y = this.y + this.lift * 0.035 * this.outline.height;
    this.pivot.rotation.set(-this.gaze.y * 0.24, this.gaze.x * 0.35, this.lean - this.gaze.x * 0.03);

    // Colour eases when the hue changes.
    this.material.color.lerp(this.tint, ease(10, dt));

    // The shadow thins as the bot leaves the floor.
    const h = clamp(this.y / 1.6, 0, 1);
    const w = this.shadow.userData.w * (1 - h * 0.35) * sx;
    const shadowRatio = clamp((2 * this.outline.depth) / this.outline.width, 0.72, 1);
    this.shadow.scale.set(w, w * shadowRatio, 1);
    this.shadow.material.opacity = 0.2 * (1 - h * 0.75);

    // Face: slides along the curved 3D surface with the gaze.
    const fx = this.outline.face[0] + this.gaze.x * 3 * U + scan;
    const fy = this.outline.face[1] + this.gaze.y * 2 * U;

    // Blink.
    if (!still && mood !== "sleepy") {
      this.nextBlink -= dt;
      if (this.nextBlink < 0) {
        this.blink = 0.11;
        this.nextBlink = Math.random() < 0.2 ? 0.26 : rand(2.4, 6.5);
      }
    }
    this.blink = Math.max(0, this.blink - dt);
    this.lidsY += ((this.blink > 0 ? 0.1 : 1) - this.lidsY) * ease(60, dt);

    // Eyes take the mood's shape and wrap flush onto the body surface.
    const happy = mood === "done";
    this.happy += ((happy ? 1 : 0) - this.happy) * ease(16, dt);
    const s = this.outline.eyeScale;
    const gap = 12 * s * U;
    const k = ease(still ? 1000 : 15, dt);
    [-1, 1].forEach((side, i) => {
      const to = pose(mood, side);
      const e = this.eye[i];
      e.tx += (to.tx - e.tx) * k;
      e.ty += (to.ty - e.ty) * k;
      e.sx += (to.sx - e.sx) * k;
      e.sy += (to.sy - e.sy) * k;
      e.rot += (to.rot - e.rot) * k;
      const open = this.open[i], shut = this.shut[i];
      const wide = 1 + this.hover * 0.1;
      open.visible = this.happy < 0.96;
      shut.visible = this.happy > 0.5;
      if (open.visible) {
        projectEye(
          open, this.openTpl, this.outline, fx, fy,
          side * gap + (e.tx + this.gaze.x * 2.4) * U,
          -(e.ty - this.gaze.y * 1.6) * U,
          e.sx * s * wide, e.sy * s * wide * (1 - this.happy), -e.rot * DEG, this.lidsY,
        );
      }
      if (shut.visible) {
        projectEye(shut, this.shutTpl, this.outline, fx, fy, side * gap, 0, s, s, 0, this.lidsY);
      }
    });
  }

  dispose() {
    for (const m of this.open) m.geometry.dispose();
    for (const m of this.shut) m.geometry.dispose();
    this.material.dispose();
    this.shadow.material.dispose();
  }
}

// ---------- a stage ----------

class Stage {
  constructor(el, { still = false } = {}) {
    this.el = el;
    this.still = still;
    this.bots = [];
    this.canvas = document.createElement("canvas");
    this.canvas.setAttribute("aria-hidden", "true");
    this.renderer = new WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
    this.renderer.setClearColor(0x000000, 0);
    this.scene = new Scene();
    this.camera = new PerspectiveCamera(13, 1, 0.1, 200);
    this.scene.add(new HemisphereLight(0xffffff, 0xb8b0a8, 1.95));
    const key = new DirectionalLight(0xffffff, 1.55);
    key.position.set(-2.8, 5.5, 5.2);
    this.scene.add(key);
    const rim = new DirectionalLight(0xffffff, 0.95);
    rim.position.set(4.2, 2.8, -3.5);
    this.scene.add(rim);

    this.pointer = { x: 0, y: 0, at: -1e9, inside: false };
    this.ray = new Raycaster();
    this.ndc = new Vector2();
    this.tmp = new Vector3();
    this.time = 0;
    this.last = 0;
    this.visible = false;
    this.dirty = true;
    this.frame = this.frame.bind(this);

    el.prepend(this.canvas);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(el);
    this.io = new IntersectionObserver(([e]) => { this.visible = e.isIntersecting; this.wake(); }, { rootMargin: "80px" });
    this.io.observe(el);
    this.onVisibility = () => this.wake();
    document.addEventListener("visibilitychange", this.onVisibility);
    this.onMove = (e) => {
      this.pointer.x = e.clientX;
      this.pointer.y = e.clientY;
      this.pointer.at = performance.now();
      this.pointer.type = e.pointerType;
      this.dirty = true;
      // Wake the loop: with motion reduced, a dirty frame is only drawn when it runs.
      this.wake();
    };
    window.addEventListener("pointermove", this.onMove, { passive: true });
    window.addEventListener("pointerdown", this.onMove, { passive: true });
    this.onContextLost = (e) => e.preventDefault();
    this.onContextRestored = () => { this.dirty = true; this.wake(); };
    this.canvas.addEventListener("webglcontextlost", this.onContextLost);
    this.canvas.addEventListener("webglcontextrestored", this.onContextRestored);

    // A tap, not a scroll: the stage never swallows touch gestures.
    let down = null;
    this.canvas.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
    this.canvas.addEventListener("pointerup", (e) => {
      if (!down) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      if (moved < 10 && performance.now() - down.t < 500) {
        const bot = this.pick(e.clientX, e.clientY);
        if (bot) { this.onTap(bot); this.dirty = true; this.wake(); }
      }
      down = null;
    });
    this.canvas.addEventListener("pointerleave", () => this.setHover(null));
  }

  // Stops everything the stage started: the frame loop, observers, document
  // and window listeners, and the WebGL context. Safe to call once.
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.visible = false;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.canvas.removeEventListener("webglcontextlost", this.onContextLost);
    this.canvas.removeEventListener("webglcontextrestored", this.onContextRestored);
    this.ro.disconnect();
    this.io.disconnect();
    document.removeEventListener("visibilitychange", this.onVisibility);
    window.removeEventListener("pointermove", this.onMove);
    window.removeEventListener("pointerdown", this.onMove);
    for (const bot of this.bots) bot.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
    this.el.classList.remove("is-live");
  }

  add(bot) {
    this.bots.push(bot);
    this.scene.add(bot.root);
    return bot;
  }

  onTap() {}
  tick() {}
  fit() {}

  resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    this.width = w;
    this.height = h;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.fit(w / h);
    this.camera.updateProjectionMatrix();
    this.dirty = true;
    // Draw now, so a resize never shows a stretched frame.
    if (this.ready) this.renderer.render(this.scene, this.camera);
    this.wake();
  }

  pick(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    this.ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(this.ndc, this.camera);
    const hit = this.ray.intersectObjects(this.bots.map((b) => b.body), false)[0];
    return hit ? hit.object.userData.bot : null;
  }

  setHover(bot) {
    if (bot === this.hoverBot) return;
    if (this.hoverBot) this.hoverBot.hovered = false;
    this.hoverBot = bot;
    if (bot) bot.hovered = true;
    this.canvas.style.cursor = bot ? "pointer" : "";
    this.dirty = true;
    this.wake();
  }

  // Where a point in the scene lands on the stage, in CSS pixels.
  project(x, y, z) {
    this.tmp.set(x, y, z).project(this.camera);
    return [(this.tmp.x * 0.5 + 0.5) * this.width, (-this.tmp.y * 0.5 + 0.5) * this.height];
  }

  wake() {
    if (this.disposed || this.raf || !this.visible || document.hidden || !this.width) return;
    this.last = 0;
    this.raf = requestAnimationFrame(this.frame);
  }

  frame(now) {
    this.raf = 0;
    if (this.disposed || !this.visible || document.hidden) return;
    const dt = this.last ? Math.min((now - this.last) / 1000, 0.05) : 1 / 60;
    this.last = now;
    this.time += dt;

    const rect = this.canvas.getBoundingClientRect();
    const fresh = now - this.pointer.at < 3500;
    const mouse = this.pointer.type === "mouse";
    if (mouse && fresh && this.pointer.y > rect.top && this.pointer.y < rect.bottom && this.pointer.x > rect.left && this.pointer.x < rect.right) {
      this.setHover(this.pick(this.pointer.x, this.pointer.y));
    } else if (this.hoverBot && !mouse) this.setHover(null);

    this.tick(dt, this.time, rect, fresh);
    // Two half steps keep the springs steady when a frame runs long.
    for (const bot of this.bots) {
      bot.update(dt / 2, this.time - dt / 2, this.still);
      bot.update(dt / 2, this.time, this.still);
    }
    this.renderer.render(this.scene, this.camera);
    if (!this.ready) {
      this.ready = true;
      this.el.classList.add("is-live");
    }

    // With motion reduced, draw only when something changed.
    if (this.still) {
      const settling = this.bots.some((b) => b.air || Math.abs(b.squash.v) > 0.02 || Math.abs(b.squash.x) > 0.002);
      if (!this.dirty && !settling && this.time - this.dirtyAt > 0.6) return;
      if (this.dirty) { this.dirty = false; this.dirtyAt = this.time; }
    }
    this.raf = requestAnimationFrame(this.frame);
  }

  // Each bot looks at the pointer from where it stands.
  follow(rect, strength = 1) {
    const px = ((this.pointer.x - rect.left) / rect.width) * 2 - 1;
    const py = -(((this.pointer.y - rect.top) / rect.height) * 2 - 1);
    for (const bot of this.bots) {
      this.tmp.set(bot.root.position.x, bot.outline.face[1] * bot.size, bot.root.position.z).project(this.camera);
      bot.gazeTo.x = clamp((px - this.tmp.x) * 1.5 * strength);
      bot.gazeTo.y = clamp((py - this.tmp.y) * 1.1 * strength);
    }
  }
}

// ---------- the hero: the whole crew ----------

const crew = [
  { name: "Bolt", shape: "circle", hue: "cobalt", eyes: "dot" },
  { name: "Pixel", shape: "square", hue: "mint", eyes: "pill" },
  { name: "Tau", shape: "triangle", hue: "sky", eyes: "dot" },
  { name: "Juno", shape: "hexagon", hue: "coral", eyes: "wide" },
  { name: "Mochi", shape: "cloud", hue: "bubblegum", eyes: "dot" },
  { name: "Nori", shape: "arch", hue: "sun", eyes: "pill" },
  { name: "Otto", shape: "pill", hue: "grape", eyes: "wide" },
  { name: "Dot", shape: "diamond", hue: "cream", eyes: "dot" },
];

// What the crew is busy with. One bot at a time works, then asks.
const jobs = [
  { bot: "Pixel", work: "Reading three flight results", ask: "Open the booking page?", done: "Booking page is open", no: "Okay, just the list then" },
  { bot: "Juno", work: "Reading the diff", ask: "Push the fix to main?", done: "Pushed", no: "Leaving it on the branch" },
  { bot: "Nori", work: "Writing the morning brief", ask: "Post it to Slack?", done: "Posted to #team", no: "Kept as a draft" },
  { bot: "Dot", work: "Filling in the form", ask: "Submit it?", done: "Submitted", no: "Saved, not sent" },
];

class Hero extends Stage {
  constructor(el, opts) {
    super(el, opts);
    this.chip = el.querySelector("[data-chip]");
    this.chipText = this.chip?.querySelector("[data-chip-text]");
    this.chipName = this.chip?.querySelector("[data-chip-name]");
    this.chipActions = this.chip?.querySelector("[data-chip-actions]");
    this.chipFace = this.chip?.querySelector("[data-chip-state]");
    crew.forEach((c, i) => {
      const bot = this.add(new Bot(c));
      bot.index = i;
      bot.wander = rand(0.5, 3);
    });
    this.job = -1;
    this.story = { phase: "rest", until: this.still ? Infinity : 2.6 };
    this.chip?.addEventListener("click", (e) => {
      const act = e.target.closest("[data-act]")?.dataset.act;
      if (act && this.story.phase === "ask") this.answer(act === "approve");
    });
    this.resize();
    if (!this.still) this.bots.forEach((b, i) => b.drop(3.4 + (i % 3) * 0.3, 0.15 + i * 0.085));
  }

  fit(aspect) {
    const wide = aspect >= 2.15;
    const n = this.bots.length;
    let extent;
    if (wide) {
      const gap = 1.2;
      this.bots.forEach((b, i) => {
        b.size = 1;
        b.root.position.set((i - (n - 1) / 2) * gap, 0, i % 2 ? -0.3 : 0.12);
      });
      extent = (n - 1) * gap + 1.5;
    } else {
      // Narrow stages get a huddle, seen from a little higher so the
      // back row clears the front. The bots with jobs stand behind,
      // where a word above their heads covers nobody.
      const gap = 0.98;
      this.bots.forEach((b, i) => {
        const backRow = i % 2 === 1, col = Math.floor(i / 2);
        b.size = backRow ? 1.04 : 0.94;
        b.root.position.set((col - 1.5) * gap + (backRow ? -0.25 : 0.25), 0, backRow ? -1.15 : 0.15);
      });
      extent = 3 * gap + 0.5 + 1.05;
    }
    for (const b of this.bots) b.root.scale.setScalar(b.size);
    const tan = Math.tan((this.camera.fov * DEG) / 2);
    const tall = 2.05; // bots, the hop above them and room for a word
    const d = Math.max(extent / 2 / (tan * aspect), tall / 2 / tan);
    const view = 2 * d * tan;
    const lookY = view / 2 - Math.max(0.3, view * 0.1);
    const lift = (wide ? 9 : 21) * DEG;
    this.camera.position.set(0, lookY + Math.sin(lift) * d, Math.cos(lift) * d);
    this.camera.lookAt(0, lookY, 0);
  }

  onTap(bot) {
    if (this.story.bot === bot && this.story.phase === "ask") return this.answer(true);
    bot.hop();
    if (bot.mood === "idle") {
      bot.mood = "done";
      bot.cheerUntil = this.time + 1.3;
    }
    this.dirty = true;
  }

  say(bot, text, state, actions) {
    if (!this.chip) return;
    this.chipName.textContent = bot.name;
    this.chipText.textContent = text;
    this.chipFace.dataset.chipState = state;
    this.chipActions.hidden = !actions;
    this.chip.style.setProperty("--tint", hues[bot.hue]);
    this.chip.hidden = false;
    this.chip.inert = false;
    requestAnimationFrame(() => this.chip.classList.add("is-in"));
  }

  hush() {
    if (!this.chip) return;
    this.chip.classList.remove("is-in");
    this.chip.inert = true;
  }

  answer(yes) {
    const { bot, job } = this.story;
    if (yes) {
      bot.setMood("done");
      this.say(bot, job.done, "done", false);
    } else {
      bot.setMood("blocked");
      this.say(bot, job.no, "idle", false);
    }
    this.story = { phase: "after", bot, job, until: this.time + (yes ? 2.4 : 2.2) };
    this.dirty = true;
  }

  tick(dt, t, rect, fresh) {
    // Eyes on the pointer while it moves; otherwise they drift, and now
    // and then glance at whoever is working.
    if (fresh && !this.still) this.follow(rect);
    else if (!this.still) {
      for (const bot of this.bots) {
        bot.wander -= dt;
        if (bot.wander > 0) continue;
        bot.wander = rand(1.6, 4.2);
        const other = this.story.bot && this.story.bot !== bot && Math.random() < 0.5 ? this.story.bot : null;
        if (other) {
          bot.gazeTo.x = clamp((other.root.position.x - bot.root.position.x) * 0.5);
          bot.gazeTo.y = 0;
        } else if (Math.random() < 0.4) bot.gazeTo.x = bot.gazeTo.y = 0;
        else { bot.gazeTo.x = rand(-0.7, 0.7); bot.gazeTo.y = rand(-0.3, 0.4); }
      }
    }
    for (const bot of this.bots) {
      if (bot.cheerUntil && t > bot.cheerUntil) {
        bot.cheerUntil = 0;
        if (bot.mood === "done" && this.story.bot !== bot) bot.mood = "idle";
      }
    }

    const s = this.story;
    if (t > s.until) {
      if (s.phase === "rest") {
        this.job = (this.job + 1) % jobs.length;
        const job = jobs[this.job];
        const bot = this.bots.find((b) => b.name === job.bot);
        bot.cheerUntil = 0;
        bot.setMood("working");
        this.say(bot, job.work, "working", false);
        this.story = { phase: "work", bot, job, until: t + 3.4 };
      } else if (s.phase === "work") {
        s.bot.setMood("waiting");
        this.say(s.bot, s.job.ask, "waiting", true);
        this.story = { ...s, phase: "ask", until: t + 15 };
      } else if (s.phase === "ask" || s.phase === "after") {
        this.hush();
        s.bot.setMood("idle");
        this.story = { phase: "rest", until: t + (s.phase === "ask" ? 1.5 : 2.6) };
      }
    }

    // The word floats above whoever is speaking.
    const b = this.story.bot;
    if (b && this.chip && !this.chip.hidden) {
      const [x, y] = this.project(b.root.position.x, (b.outline.height + 0.16) * b.size + b.pivot.position.y * b.size, b.root.position.z);
      const half = this.chip.offsetWidth / 2 + 10;
      const cx = clamp(x, half, Math.max(half, this.width - half));
      this.chip.style.transform = `translate3d(${cx.toFixed(1)}px, ${Math.max(y, this.chip.offsetHeight + 4).toFixed(1)}px, 0) translate(-50%, -100%)`;
      this.chip.style.setProperty("--tail", `${(x - cx).toFixed(1)}px`);
    }
  }
}

// ---------- the studio: one bot, yours to shape ----------

class Studio extends Stage {
  constructor(el, opts) {
    super(el, opts);
    this.bot = this.add(new Bot({ shape: "arch", hue: "mint", eyes: "dot" }));
    this.resize();
    if (!this.still) this.bot.drop(1.2, 0.1);
  }

  fit(aspect) {
    const tan = Math.tan((this.camera.fov * DEG) / 2);
    const d = Math.max(1.62 / 2 / tan, 1.4 / 2 / (tan * aspect));
    const lift = 7 * DEG;
    this.camera.position.set(0, 0.5 + Math.sin(lift) * d, Math.cos(lift) * d);
    this.camera.lookAt(0, 0.5, 0);
  }

  set(look) {
    const reshaped = (look.shape && look.shape !== this.bot.shape) || (look.eyes && look.eyes !== this.bot.eyes);
    this.bot.setLook(look);
    if (reshaped && !this.still) this.bot.pop();
    this.dirty = true;
    this.wake();
  }

  setMood(mood) {
    this.bot.mood = "idle";
    this.bot.setMood(mood);
    this.dirty = true;
    this.wake();
  }

  onTap(bot) {
    bot.hop();
    this.dirty = true;
  }

  tick(dt, t, rect, fresh) {
    if (this.still) return;
    if (fresh) this.follow(rect, 0.8);
    else {
      this.drift = (this.drift ?? 1) - dt;
      if (this.drift < 0) {
        this.drift = rand(1.4, 3.2);
        const rest = Math.random() < 0.35;
        this.bot.gazeTo.x = rest ? 0 : rand(-0.8, 0.8);
        this.bot.gazeTo.y = rest ? 0 : rand(-0.3, 0.4);
      }
    }
  }
}

// Mounting twice on one element would stack two canvases and loops; the
// second call gets the stage that is already there.
export function mountHero(el, opts) { return el.__gbotStage ??= new Hero(el, opts); }
export function mountStudio(el, opts) { return el.__gbotStage ??= new Studio(el, opts); }
