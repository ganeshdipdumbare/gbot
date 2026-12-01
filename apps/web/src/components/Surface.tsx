import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { Gbot } from "@gbot/characters";
import { api, type Bot, type Message } from "../lib/api";
import { keyOf, patchMessage } from "../lib/store";
import { Icon as UiIcon } from "./ui";

// Generic A2UI v0.9 surface renderer for Web & macOS Desktop.
// Mirrors apps/android/.../ui/chat/Surface.kt and SurfaceWidgets.kt so every
// show_ui widget (and legacy results card) renders consistently in gbot's
// design language across every platform.

type Comp = {
  id: string;
  component: string;
  weight?: number;
  accessibility?: { label?: string };
  [k: string]: unknown;
};

export type SurfaceSpec = {
  components: Comp[];
  data?: Record<string, unknown>;
  links?: string[];
};

type LegacyItem = {
  title?: string;
  subtitle?: string;
  image?: string;
  link?: string;
  fields?: { label?: string; value?: string }[];
};

const BLOB_SCHEME = "gbot-blob:";

export function SurfaceRow({ m, author, enter }: { m: Message; author?: Bot; enter: string }) {
  const d = (m.data ?? {}) as Record<string, unknown>;
  const spec = useMemo(() => specOf(d), [d]);
  const isCard = m.role === "card";
  const status = String(d.status ?? "");
  const live = isCard && status === "pending";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!spec) return null;

  async function answer(text: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const upd = await api.answer(m.id, { decision: "answer", text });
      patchMessage(keyOf(m), m.id, () => upd);
    } catch (e) {
      setError((e as Error).message || "Couldn't answer");
    } finally {
      setBusy(false);
    }
  }

  const title = typeof d.title === "string" ? d.title : isCard ? "" : m.content;
  const chose = chosenEvent(typeof d.answer === "string" ? d.answer : undefined);

  return (
    <div className={`${enter} flex items-end gap-2 mt-3`}>
      <div className="w-[34px] shrink-0">
        {author && <Gbot look={author.look} seed={author.id} size={34} mood={live ? "waiting" : "idle"} />}
      </div>
      <div className="flex flex-col items-start w-full max-w-[min(88%,460px)] min-w-0">
        {title && <span className="text-[12px] text-ink-3 mb-1 ml-1">{title}</span>}
        <SurfaceView
          spec={spec}
          live={live && !busy}
          onEvent={(name, context) => answer(JSON.stringify({ event: name, context }))}
        />
        {isCard && (
          <div className="mt-1.5 ml-1">
            {live ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => answer("")}
                className="text-[12.5px] font-medium text-ink-3 hover:text-ink transition-colors duration-[120ms] cursor-pointer disabled:opacity-40"
              >
                Skip
              </button>
            ) : (
              <div className="flex items-center gap-1.5 text-[12px] text-ink-2">
                <span className={`inline-grid place-items-center [&_svg]:size-3 ${chose ? "text-success" : "text-ink-3"}`}>
                  {chose ? <UiIcon.check /> : <UiIcon.close />}
                </span>
                <span>{chose ? `You chose “${chose}”` : "Skipped"}</span>
              </div>
            )}
            {error && <div className="text-[12px] text-danger mt-0.5">{error}</div>}
          </div>
        )}
      </div>
    </div>
  );
}

function specOf(d: Record<string, unknown>): SurfaceSpec | null {
  const s = d.surface as SurfaceSpec | undefined;
  if (s && Array.isArray(s.components) && s.components.length > 0) return s;
  if (Array.isArray(d.items) && d.items.length > 0) return surfaceFromItems(d.items as LegacyItem[]);
  return null;
}

function surfaceFromItems(items: LegacyItem[]): SurfaceSpec {
  const parts: Comp[] = [];
  const cards: string[] = [];
  items.forEach((it, i) => {
    const title = (it.title ?? "").trim();
    if (!title) return;
    const body: string[] = [];
    parts.push({ id: `t${i}`, component: "Text", text: title, variant: "h5" });
    body.push(`t${i}`);
    if (it.subtitle?.trim()) {
      parts.push({ id: `s${i}`, component: "Text", text: it.subtitle.trim(), variant: "caption" });
      body.push(`s${i}`);
    }
    (it.fields ?? []).forEach((f, j) => {
      if (!f.label?.trim() || !f.value?.trim()) return;
      parts.push({ id: `f${i}_${j}l`, component: "Text", text: f.label.trim(), variant: "caption" });
      parts.push({ id: `f${i}_${j}v`, component: "Text", text: f.value.trim(), variant: "body", weight: 1 });
      parts.push({ id: `f${i}_${j}`, component: "Row", children: [`f${i}_${j}l`, `f${i}_${j}v`], align: "center" });
      body.push(`f${i}_${j}`);
    });
    if (it.link && isHttps(it.link)) {
      parts.push({ id: `ol${i}`, component: "Text", text: "Open" });
      parts.push({
        id: `o${i}`,
        component: "Button",
        child: `ol${i}`,
        variant: "borderless",
        action: { functionCall: { call: "openUrl", args: { url: it.link } } },
      });
      body.push(`o${i}`);
    }
    parts.push({ id: `b${i}`, component: "Column", children: body, weight: 1 });
    if (it.image && !it.image.includes(":")) {
      parts.push({
        id: `i${i}`,
        component: "Image",
        url: BLOB_SCHEME + it.image,
        description: title,
        fit: "cover",
        variant: "smallFeature",
      });
      parts.push({ id: `r${i}`, component: "Row", children: [`i${i}`, `b${i}`], align: "center" });
    } else {
      parts.push({ id: `r${i}`, component: "Row", children: [`b${i}`], align: "center" });
    }
    parts.push({ id: `c${i}`, component: "Card", child: `r${i}` });
    cards.push(`c${i}`);
  });
  parts.push({ id: "root", component: "Column", children: cards });
  return { components: parts };
}

function chosenEvent(answer?: string): string | null {
  if (!answer?.trim()) return null;
  try {
    const o = JSON.parse(answer) as { event?: string };
    return typeof o?.event === "string" && o.event ? o.event : null;
  } catch {
    return answer;
  }
}

/* ── Surface Renderer ───────────────────────────────────────────────────── */

interface RenderCtx {
  byId: Map<string, Comp>;
  data: Record<string, unknown>;
  setData: (path: string, val: unknown) => void;
  live: boolean;
  allowedLinks: Set<string>;
  onEvent: (name: string, context: Record<string, unknown>) => void;
  inButton?: boolean;
}

function SurfaceView({
  spec,
  live,
  onEvent,
}: {
  spec: SurfaceSpec;
  live: boolean;
  onEvent: (name: string, context: Record<string, unknown>) => void;
}) {
  const [data, setDataState] = useState<Record<string, unknown>>(() => structuredClone(spec.data ?? {}));
  const byId = useMemo(() => new Map(spec.components.map((c) => [c.id, c])), [spec]);
  const allowedLinks = useMemo(() => new Set(spec.links ?? []), [spec]);

  function setData(path: string, val: unknown) {
    setDataState((prev) => setAtPath(prev, path, val));
  }

  const ctx: RenderCtx = { byId, data, setData, live, allowedLinks, onEvent };
  return <div className="w-full min-w-0">{renderNode("root", ctx)}</div>;
}

const COMPACT_IN_ROW = new Set(["Badge", "Icon", "Button", "Image"]);
const FLEX_IN_ROW = new Set(["Text", "Column", "Stat", "Progress"]);

function renderNode(id: string, ctx: RenderCtx, extraStyle?: CSSProperties): ReactNode {
  const c = ctx.byId.get(id);
  if (!c) return null;
  const label = c.accessibility?.label;
  const style: CSSProperties = { ...extraStyle };
  if (typeof c.weight === "number" && c.weight > 0) {
    style.flex = `${c.weight} 1 0%`;
    style.minWidth = 0;
  }

  switch (c.component) {
    case "Card":
      return (
        <div
          key={id}
          aria-label={label}
          style={style}
          className="w-full rounded-[20px] bg-[var(--bg)] dark:bg-[#222222] hairline shadow-[var(--shadow)] p-4"
        >
          {typeof c.child === "string" && renderNode(c.child, ctx)}
        </div>
      );

    case "Column": {
      const children = resolveChildIds(c.children, ctx);
      const justify = mapJustify(str(c.justify));
      const align = mapAlign(str(c.align), "stretch");
      return (
        <div
          key={id}
          aria-label={label}
          style={{ display: "flex", flexDirection: "column", gap: 8, justifyContent: justify, alignItems: align, ...style }}
          className="min-w-0"
        >
          {children.map((cid) => renderNode(cid, ctx))}
        </div>
      );
    }

    case "Row": {
      const children = resolveChildIds(c.children, ctx);
      const justify = mapJustify(str(c.justify));
      const align = mapAlign(str(c.align), "flex-start");
      const hasCompact = children.some((cid) => {
        const ch = ctx.byId.get(cid);
        return ch && !(typeof ch.weight === "number" && ch.weight > 0) && COMPACT_IN_ROW.has(ch.component);
      });
      return (
        <div
          key={id}
          aria-label={label}
          style={{ display: "flex", flexDirection: "row", gap: 8, justifyContent: justify, alignItems: align, width: "100%", ...style }}
          className="min-w-0"
        >
          {children.map((cid) => {
            const ch = ctx.byId.get(cid);
            const flexStyle: CSSProperties | undefined =
              hasCompact && ch && !(typeof ch.weight === "number" && ch.weight > 0) && FLEX_IN_ROW.has(ch.component)
                ? { flex: "1 1 auto", minWidth: 0 }
                : ch && COMPACT_IN_ROW.has(ch.component)
                ? { flexShrink: 0 }
                : undefined;
            return renderNode(cid, ctx, flexStyle);
          })}
        </div>
      );
    }

    case "List": {
      const children = resolveChildIds(c.children, ctx);
      const horiz = str(c.direction).toLowerCase() === "horizontal";
      if (horiz) {
        return (
          <div
            key={id}
            aria-label={label}
            style={style}
            className="w-full flex gap-2 overflow-x-auto scroll-soft pb-0.5"
          >
            {children.map((cid) => (
              <div key={cid} className="shrink-0 min-w-[76px] max-w-[260px]">
                {renderNode(cid, ctx)}
              </div>
            ))}
          </div>
        );
      }
      return (
        <div key={id} aria-label={label} style={style} className="w-full flex flex-col gap-2 min-w-0">
          {children.map((cid) => renderNode(cid, ctx))}
        </div>
      );
    }

    case "Tabs":
      return <SurfaceTabs key={id} comp={c} ctx={ctx} style={style} />;

    case "Divider":
      return str(c.axis).toLowerCase() === "vertical" ? (
        <div key={id} style={style} className="w-px h-6 bg-[var(--line)] shrink-0" />
      ) : (
        <div key={id} style={style} className="w-full h-px bg-[var(--line)] my-1" />
      );

    case "Text": {
      const raw = resolveString(c.text, ctx);
      const variant = str(c.variant).toLowerCase();
      const cls = textVariantClass(variant, !!ctx.inButton);
      return (
        <div key={id} aria-label={label} style={style} className={`min-w-0 break-words ${cls}`}>
          {ctx.inButton ? raw : renderLinkedText(raw, ctx.allowedLinks)}
        </div>
      );
    }

    case "Image":
      return <SurfaceImage key={id} comp={c} style={style} />;

    case "Icon":
      return <SurfaceIcon key={id} comp={c} ctx={ctx} style={style} />;

    case "Badge": {
      const text = resolveString(c.text, ctx).trim();
      if (!text) return null;
      const tone = toneStyle(str(c.tone));
      return (
        <span
          key={id}
          aria-label={label}
          style={{ background: tone.soft, color: tone.fg, ...style }}
          className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12px] font-semibold tabular-nums whitespace-nowrap shrink-0"
        >
          {tone.semantic && <span className="size-1.5 rounded-full shrink-0" style={{ background: tone.dot }} />}
          <span>{text}</span>
        </span>
      );
    }

    case "Stat": {
      const lbl = resolveString(c.label, ctx);
      const val = resolveString(c.value, ctx);
      const detail = resolveString(c.detail, ctx);
      const iconName = str(c.icon);
      const tone = str(c.tone).toLowerCase();
      const valColor =
        tone === "good" ? "var(--success)" : tone === "bad" ? "var(--danger)" : tone === "warn" ? "var(--warning)" : "var(--ink)";
      return (
        <div key={id} aria-label={label} style={style} className="flex flex-col gap-0.5 py-0.5 min-w-0">
          <div className="flex items-center gap-1 text-[10.5px] font-mono font-semibold uppercase tracking-[0.05em] text-ink-3">
            {iconName && <GlyphSvg name={iconName} size={12} color="var(--ink-3)" />}
            <span className="truncate">{lbl}</span>
          </div>
          <div className="text-[16px] leading-5 font-semibold tracking-[-0.015em] tabular-nums" style={{ color: valColor }}>
            {val}
          </div>
          {detail && <div className="text-[12px] text-ink-3 tabular-nums">{detail}</div>}
        </div>
      );
    }

    case "Progress": {
      const raw = resolveNumber(c.value, ctx);
      if (raw == null) return null;
      const frac = Math.max(0, Math.min(1, raw > 1 ? raw / 100 : raw));
      const lbl = resolveString(c.label, ctx);
      const caption = resolveString(c.caption, ctx);
      const tone = toneStyle(str(c.tone));
      const fill = tone.semantic ? tone.fg : "var(--emphasis)";
      return (
        <div key={id} aria-label={label} style={style} className="w-full flex flex-col gap-1.5 min-w-0">
          {(lbl || caption) && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-medium text-ink truncate">{lbl}</span>
              {caption && <span className="text-[10.5px] font-mono font-semibold uppercase tracking-[0.05em] text-ink-3 shrink-0">{caption}</span>}
            </div>
          )}
          <div className="w-full h-[5px] rounded-full bg-surface-2 overflow-hidden">
            <div className="h-full rounded-full transition-[width] duration-200" style={{ width: `${Math.round(frac * 100)}%`, background: fill }} />
          </div>
        </div>
      );
    }

    case "Chart":
      return <SurfaceChart key={id} comp={c} ctx={ctx} style={style} />;

    case "Button":
      return <SurfaceButton key={id} comp={c} ctx={ctx} style={style} />;

    case "TextField":
      return <SurfaceTextField key={id} comp={c} ctx={ctx} style={style} />;

    case "CheckBox":
      return <SurfaceCheckBox key={id} comp={c} ctx={ctx} style={style} />;

    case "ChoicePicker":
      return <SurfaceChoicePicker key={id} comp={c} ctx={ctx} style={style} />;

    case "Slider":
      return <SurfaceSlider key={id} comp={c} ctx={ctx} style={style} />;

    default:
      return null;
  }
}

/* ── Stateful & Composite Primitives ────────────────────────────────────── */

function SurfaceTabs({ comp, ctx, style }: { comp: Comp; ctx: RenderCtx; style: CSSProperties }) {
  const tabs = Array.isArray(comp.tabs) ? (comp.tabs as { title?: unknown; child?: string }[]) : [];
  const [idx, setIdx] = useState(0);
  if (tabs.length === 0) return null;
  const active = Math.min(idx, tabs.length - 1);
  return (
    <div style={style} className="w-full flex flex-col gap-3 min-w-0">
      <div className="flex gap-1.5 overflow-x-auto scroll-soft">
        {tabs.map((t, i) => {
          const on = i === active;
          return (
            <button
              key={i}
              type="button"
              onClick={() => setIdx(i)}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold transition-colors duration-[120ms] cursor-pointer ${
                on ? "bg-emphasis text-on-emphasis" : "bg-surface text-ink-2 hover:text-ink"
              }`}
            >
              {resolveString(t.title, ctx)}
            </button>
          );
        })}
      </div>
      {typeof tabs[active]?.child === "string" && renderNode(tabs[active].child!, ctx)}
    </div>
  );
}

function SurfaceImage({ comp, style }: { comp: Comp; style: CSSProperties }) {
  const [broken, setBroken] = useState(false);
  const rawUrl = str(comp.url);
  const src = rawUrl.startsWith(BLOB_SCHEME) ? `/api/blobs/${rawUrl.slice(BLOB_SCHEME.length)}` : "";
  const variant = str(comp.variant).toLowerCase();
  const fit = str(comp.fit).toLowerCase();
  const boxCls =
    variant === "icon"
      ? "size-6 rounded-[6px]"
      : variant === "avatar"
      ? "size-10 rounded-full"
      : variant === "smallfeature"
      ? "size-[84px] rounded-[10px]"
      : variant === "largefeature"
      ? "w-full h-[220px] rounded-[12px]"
      : variant === "header"
      ? "w-full h-[180px] rounded-[12px]"
      : "w-full h-[160px] rounded-[12px]";
  const fitCls =
    fit === "contain"
      ? "object-contain"
      : fit === "fill"
      ? "object-fill"
      : fit === "none"
      ? "object-none"
      : fit === "scaledown"
      ? "object-scale-down"
      : "object-cover";

  if (!src || broken) {
    return <div style={style} className={`${boxCls} bg-surface-2 shrink-0`} />;
  }
  return (
    <img
      src={src}
      alt={str(comp.description) || comp.accessibility?.label || ""}
      onError={() => setBroken(true)}
      style={style}
      className={`${boxCls} ${fitCls} bg-surface-2 shrink-0 block`}
    />
  );
}

function SurfaceIcon({ comp, ctx, style }: { comp: Comp; ctx: RenderCtx; style: CSSProperties }) {
  const raw = resolveValue(comp.name, ctx);
  const sizeName = str(comp.size).toLowerCase();
  const tone = toneStyle(str(comp.tone));
  const color = tone.semantic ? tone.fg : "var(--ink)";

  const renderGlyph = (px: number) => {
    if (typeof raw === "string") return <GlyphSvg name={raw} size={px} color={color} />;
    if (raw && typeof raw === "object" && typeof (raw as { path?: unknown }).path === "string") {
      return (
        <svg viewBox="0 0 24 24" width={px} height={px} fill="none" stroke={color} strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
          <path d={(raw as { path: string }).path} />
        </svg>
      );
    }
    return null;
  };

  if (sizeName === "lg" || sizeName === "xl") {
    const box = sizeName === "xl" ? "size-[46px]" : "size-[38px]";
    const px = sizeName === "xl" ? 24 : 20;
    return (
      <div style={style} className={`${box} rounded-[13px] bg-surface grid place-items-center shrink-0`}>
        {renderGlyph(px)}
      </div>
    );
  }
  const px = sizeName === "sm" ? 15 : 19;
  return (
    <span style={style} className="inline-grid place-items-center shrink-0">
      {renderGlyph(px)}
    </span>
  );
}

function SurfaceChart({ comp, ctx, style }: { comp: Comp; ctx: RenderCtx; style: CSSProperties }) {
  const values = Array.isArray(comp.values) ? comp.values.map((v) => Number(v)).filter((n) => Number.isFinite(n)) : [];
  if (values.length < 2) return null;
  const labels = Array.isArray(comp.labels) ? comp.labels.map((l) => String(l)) : [];
  const variant = str(comp.variant).toLowerCase() || "line";
  const caption = resolveString(comp.caption, ctx);
  const tone = toneStyle(str(comp.tone));
  const stroke = tone.semantic ? tone.fg : "var(--ink)";

  const W = 280;
  const H = 64;
  const minV = Math.min(...values);
  const maxV = Math.max(...values);
  const span = maxV - minV > 1e-4 ? maxV - minV : 1;

  return (
    <div style={style} className="w-full flex flex-col gap-1.5 min-w-0">
      {caption && <div className="text-[10.5px] font-mono font-semibold uppercase tracking-[0.05em] text-ink-3">{caption}</div>}
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-16 overflow-visible">
        <line x1={0} y1={H - 0.5} x2={W} y2={H - 0.5} stroke="var(--line)" strokeWidth={1} />
        {variant === "bar"
          ? (() => {
              const gap = 6;
              const bw = Math.max(4, (W - gap * (values.length - 1)) / values.length);
              const baseMin = Math.min(0, minV);
              const barSpan = maxV - baseMin > 1e-4 ? maxV - baseMin : 1;
              return values.map((v, i) => {
                const frac = Math.max(0.06, Math.min(1, (v - baseMin) / barSpan));
                const bh = frac * (H - 6);
                const x = i * (bw + gap);
                const peak = v === maxV;
                return (
                  <rect
                    key={i}
                    x={x}
                    y={H - bh}
                    width={bw}
                    height={bh}
                    rx={3}
                    fill={stroke}
                    opacity={peak ? 1 : 0.24}
                  />
                );
              });
            })()
          : (() => {
              const padX = 4;
              const padY = 8;
              const usableW = W - padX * 2;
              const usableH = H - padY * 2;
              const stepX = usableW / Math.max(1, values.length - 1);
              const pts = values.map((v, i) => ({
                x: padX + i * stepX,
                y: padY + (1 - (v - minV) / span) * usableH,
              }));
              let d = `M ${pts[0].x} ${pts[0].y}`;
              for (let i = 1; i < pts.length; i++) {
                const prev = pts[i - 1];
                const curr = pts[i];
                const cx = (prev.x + curr.x) / 2;
                d += ` C ${cx} ${prev.y}, ${cx} ${curr.y}, ${curr.x} ${curr.y}`;
              }
              const fillD = `${d} L ${pts[pts.length - 1].x} ${H} L ${pts[0].x} ${H} Z`;
              const last = pts[pts.length - 1];
              const gradId = `cg-${comp.id}`;
              return (
                <>
                  <defs>
                    <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={stroke} stopOpacity="0.14" />
                      <stop offset="100%" stopColor={stroke} stopOpacity="0" />
                    </linearGradient>
                  </defs>
                  <path d={fillD} fill={`url(#${gradId})`} />
                  <path d={d} fill="none" stroke={stroke} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
                  <circle cx={last.x} cy={last.y} r={4.5} fill="var(--bg)" />
                  <circle cx={last.x} cy={last.y} r={3} fill={stroke} />
                </>
              );
            })()}
      </svg>
      {labels.length > 0 && (
        <div className="flex justify-between gap-1 text-[10px] font-mono font-medium uppercase tracking-[0.04em] text-ink-3">
          {labels.slice(0, 8).map((l, i) => (
            <span key={i} className="truncate">
              {l}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function SurfaceButton({ comp, ctx, style }: { comp: Comp; ctx: RenderCtx; style: CSSProperties }) {
  const action = (comp.action ?? {}) as Record<string, unknown>;
  const ev = action.event as { name?: string; context?: Record<string, unknown> } | undefined;
  const fn = action.functionCall as { call?: string; args?: { url?: string } } | undefined;
  const answers = !!ev?.name;
  const url = !answers && fn?.call === "openUrl" && typeof fn.args?.url === "string" && isHttps(fn.args.url) ? fn.args.url : "";
  const host = url ? hostOf(url) : "";
  const enabled = answers ? ctx.live : !!url;
  const variant = answers ? str(comp.variant).toLowerCase() : "borderless";
  const childId = str(comp.child);

  const cls =
    variant === "primary"
      ? "bg-emphasis text-on-emphasis px-3.5 h-9 hover:opacity-90"
      : variant === "borderless"
      ? "bg-transparent text-accent px-1 h-8 hover:underline"
      : "bg-surface text-ink hairline px-3.5 h-9 hover:bg-hover";

  if (!answers && url) {
    return (
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        style={style}
        className={`inline-flex items-center gap-1 rounded-full text-[13.5px] font-medium transition-opacity duration-[120ms] ${cls}`}
      >
        {childId && renderNode(childId, { ...ctx, inButton: true })}
        <span aria-hidden>›</span>
        {host && <span className="text-[11.5px] text-ink-3 font-normal ml-1 truncate max-w-[160px]">{host}</span>}
      </a>
    );
  }

  return (
    <button
      type="button"
      disabled={!enabled}
      onClick={() => {
        if (!ev?.name || !enabled) return;
        const resolved: Record<string, unknown> = {};
        if (ev.context && typeof ev.context === "object") {
          for (const [k, v] of Object.entries(ev.context)) {
            resolved[k] = resolveValue(v, ctx);
          }
        }
        ctx.onEvent(ev.name, resolved);
      }}
      style={style}
      className={`inline-flex items-center justify-center rounded-full text-[13.5px] font-medium transition-[opacity,transform] duration-[120ms] cursor-pointer active:scale-[0.97] disabled:opacity-40 disabled:cursor-default ${cls}`}
    >
      {childId && renderNode(childId, { ...ctx, inButton: true })}
    </button>
  );
}

function SurfaceTextField({ comp, ctx, style }: { comp: Comp; ctx: RenderCtx; style: CSSProperties }) {
  const label = resolveString(comp.label, ctx);
  const path = pathOf(comp.value);
  const [local, setLocal] = useState(() => resolveString(comp.value, ctx));
  const value = path ? String(getAtPath(ctx.data, path) ?? "") : local;
  const variant = str(comp.variant).toLowerCase();
  const re = str(comp.validationRegexp);
  const bad = !!re && value.length > 0 && (() => { try { return !new RegExp(re).test(value); } catch { return false; } })();

  const onChange = (v: string) => {
    if (path) ctx.setData(path, v);
    else setLocal(v);
  };

  const baseCls =
    "w-full rounded-[10px] bg-surface hairline px-3 py-2 text-[14px] text-ink outline-none focus:shadow-[inset_0_0_0_1px_var(--accent)] disabled:opacity-60";

  return (
    <div style={style} className="w-full flex flex-col gap-1">
      {label && <label className="text-[12.5px] font-medium text-ink">{label}</label>}
      {variant === "longtext" ? (
        <textarea rows={3} value={value} disabled={!ctx.live} onChange={(e) => onChange(e.target.value)} className={`${baseCls} resize-none`} />
      ) : (
        <input
          type={variant === "obscured" ? "password" : variant === "number" ? "number" : "text"}
          value={value}
          disabled={!ctx.live}
          onChange={(e) => onChange(e.target.value)}
          className={`${baseCls} h-9`}
        />
      )}
      {bad && <span className="text-[11.5px] text-danger">That doesn't look right.</span>}
    </div>
  );
}

function SurfaceCheckBox({ comp, ctx, style }: { comp: Comp; ctx: RenderCtx; style: CSSProperties }) {
  const label = resolveString(comp.label, ctx);
  const path = pathOf(comp.value);
  const [local, setLocal] = useState(() => Boolean(resolveValue(comp.value, ctx)));
  const checked = path ? Boolean(getAtPath(ctx.data, path)) : local;

  const toggle = () => {
    if (!ctx.live) return;
    if (path) ctx.setData(path, !checked);
    else setLocal(!checked);
  };

  return (
    <button
      type="button"
      disabled={!ctx.live}
      onClick={toggle}
      style={style}
      className="w-full flex items-center gap-2.5 py-1 text-left cursor-pointer disabled:opacity-60 disabled:cursor-default"
    >
      <span
        className={`size-5 rounded-[6px] grid place-items-center shrink-0 transition-colors ${
          checked ? "bg-emphasis text-on-emphasis" : "border-[1.5px] border-ink-3"
        }`}
      >
        {checked && <span className="[&_svg]:size-3"><UiIcon.check /></span>}
      </span>
      <span className="text-[14px] text-ink">{label}</span>
    </button>
  );
}

function SurfaceChoicePicker({ comp, ctx, style }: { comp: Comp; ctx: RenderCtx; style: CSSProperties }) {
  const label = resolveString(comp.label, ctx);
  const options = Array.isArray(comp.options) ? (comp.options as { label?: unknown; value?: string }[]) : [];
  const path = pathOf(comp.value);
  const [local, setLocal] = useState<string[]>(() => asStringList(resolveValue(comp.value, ctx)));
  const selected = path ? asStringList(getAtPath(ctx.data, path)) : local;
  const one = str(comp.variant).toLowerCase() === "mutuallyexclusive";
  const chips = str(comp.displayStyle).toLowerCase() === "chips";

  const pick = (val: string) => {
    if (!ctx.live) return;
    const next = one ? [val] : selected.includes(val) ? selected.filter((x) => x !== val) : [...selected, val];
    if (path) ctx.setData(path, next);
    else setLocal(next);
  };

  return (
    <div style={style} className="w-full flex flex-col gap-1.5">
      {label && <div className="text-[12.5px] font-medium text-ink">{label}</div>}
      {chips ? (
        <div className="flex flex-wrap gap-1.5">
          {options.map((o, i) => {
            const v = String(o.value ?? "");
            const on = selected.includes(v);
            return (
              <button
                key={`${i}:${v}`}
                type="button"
                disabled={!ctx.live}
                onClick={() => pick(v)}
                className={`h-8 rounded-full px-3 text-[13px] font-medium transition-colors cursor-pointer disabled:opacity-60 ${
                  on ? "bg-emphasis text-on-emphasis" : "bg-surface text-ink-2 hairline hover:text-ink"
                }`}
              >
                {resolveString(o.label, ctx)}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          {options.map((o, i) => {
            const v = String(o.value ?? "");
            const on = selected.includes(v);
            return (
              <button
                key={`${i}:${v}`}
                type="button"
                disabled={!ctx.live}
                onClick={() => pick(v)}
                className="w-full flex items-center gap-2.5 py-1 text-left cursor-pointer disabled:opacity-60"
              >
                <span
                  className={`size-5 ${one ? "rounded-full" : "rounded-[6px]"} grid place-items-center shrink-0 ${
                    on ? "bg-emphasis text-on-emphasis" : "border-[1.5px] border-ink-3"
                  }`}
                >
                  {on && <span className="[&_svg]:size-3"><UiIcon.check /></span>}
                </span>
                <span className="text-[14px] text-ink">{resolveString(o.label, ctx)}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function SurfaceSlider({ comp, ctx, style }: { comp: Comp; ctx: RenderCtx; style: CSSProperties }) {
  const label = resolveString(comp.label, ctx);
  const min = Number(comp.min ?? 0);
  const max = Number(comp.max ?? 100);
  const path = pathOf(comp.value);
  const [local, setLocal] = useState(() => Number(resolveValue(comp.value, ctx) ?? min));
  const value = path ? Number(getAtPath(ctx.data, path) ?? min) : local;

  const onChange = (v: number) => {
    if (path) ctx.setData(path, v);
    else setLocal(v);
  };

  return (
    <div style={style} className="w-full flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        {label && <span className="text-[12.5px] font-medium text-ink">{label}</span>}
        <span className="text-[12px] text-ink-2 tabular-nums">{Number.isInteger(value) ? value : value.toFixed(1)}</span>
      </div>
      <input
        type="range"
        min={min}
        max={Math.max(min, max)}
        step={(max - min) <= 10 ? 0.5 : 1}
        value={Math.min(max, Math.max(min, value))}
        disabled={!ctx.live}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-[var(--emphasis)] cursor-pointer disabled:opacity-50"
      />
    </div>
  );
}

/* ── Helpers ────────────────────────────────────────────────────────────── */

function resolveChildIds(raw: unknown, ctx: RenderCtx): string[] {
  if (Array.isArray(raw)) return raw.filter((x): x is string => typeof x === "string");
  if (raw && typeof raw === "object") {
    const t = raw as { componentId?: string; path?: string };
    if (t.componentId && t.path) {
      const list = getAtPath(ctx.data, t.path);
      if (Array.isArray(list)) return list.map(() => t.componentId!);
    }
  }
  return [];
}

function pathOf(v: unknown): string | null {
  if (v && typeof v === "object" && typeof (v as { path?: unknown }).path === "string") {
    return (v as { path: string }).path;
  }
  return null;
}

function getAtPath(data: Record<string, unknown>, path: string): unknown {
  const segs = path.replace(/^\/+/, "").split("/").filter(Boolean);
  let cur: unknown = data;
  for (const s of segs) {
    if (cur && typeof cur === "object") cur = (cur as Record<string, unknown>)[s];
    else return undefined;
  }
  return cur;
}

function setAtPath(data: Record<string, unknown>, path: string, val: unknown): Record<string, unknown> {
  const segs = path.replace(/^\/+/, "").split("/").filter(Boolean);
  if (segs.length === 0) return data;
  const copy = structuredClone(data);
  let cur: Record<string, unknown> = copy;
  for (let i = 0; i < segs.length - 1; i++) {
    const next = cur[segs[i]];
    if (!next || typeof next !== "object") cur[segs[i]] = {};
    cur = cur[segs[i]] as Record<string, unknown>;
  }
  cur[segs[segs.length - 1]] = val;
  return copy;
}

function resolveValue(v: unknown, ctx: RenderCtx): unknown {
  const p = pathOf(v);
  if (p) return getAtPath(ctx.data, p);
  return v;
}

function resolveString(v: unknown, ctx: RenderCtx): string {
  const r = resolveValue(v, ctx);
  if (r == null) return "";
  return String(r);
}

function resolveNumber(v: unknown, ctx: RenderCtx): number | null {
  const r = resolveValue(v, ctx);
  if (r == null) return null;
  const n = Number(r);
  return Number.isFinite(n) ? n : null;
}

function asStringList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x));
  if (typeof v === "string" && v) return [v];
  return [];
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function isHttps(s: string): boolean {
  try {
    return new URL(s).protocol === "https:";
  } catch {
    return false;
  }
}

function hostOf(s: string): string {
  try {
    return new URL(s).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function mapJustify(j: string): CSSProperties["justifyContent"] {
  switch (j.toLowerCase()) {
    case "center": return "center";
    case "end": return "flex-end";
    case "spacebetween": return "space-between";
    case "spacearound": return "space-around";
    case "spaceevenly": return "space-evenly";
    default: return "flex-start";
  }
}

function mapAlign(a: string, fallback: CSSProperties["alignItems"]): CSSProperties["alignItems"] {
  switch (a.toLowerCase()) {
    case "start": return "flex-start";
    case "center": return "center";
    case "end": return "flex-end";
    default: return fallback;
  }
}

function textVariantClass(v: string, inButton: boolean): string {
  if (inButton) return "text-[13.5px] font-medium truncate";
  switch (v) {
    case "h1": return "text-[34px] leading-[36px] font-semibold tracking-[-0.04em] tabular-nums text-ink";
    case "h2": return "text-[21px] leading-[25px] font-semibold tracking-[-0.025em] tabular-nums text-ink";
    case "h3": return "text-[17px] leading-[22px] font-semibold tracking-[-0.015em] text-ink";
    case "h4": return "text-[14.5px] leading-[20px] font-semibold tracking-[-0.01em] text-ink";
    case "h5": return "text-[13.5px] leading-[18px] font-medium text-ink";
    case "caption": return "text-[12.5px] leading-[17px] tabular-nums text-ink-2";
    default: return "text-[14px] leading-[20px] text-ink";
  }
}

function toneStyle(raw: string): { semantic: boolean; dot: string; fg: string; soft: string } {
  switch (raw.toLowerCase().trim()) {
    case "accent": return { semantic: true, dot: "var(--live)", fg: "var(--live)", soft: "var(--live-soft)" };
    case "warm":
    case "warn": return { semantic: true, dot: "var(--warning)", fg: "var(--warning)", soft: "color-mix(in srgb, var(--warning) 14%, transparent)" };
    case "cool": return { semantic: true, dot: "var(--accent)", fg: "var(--accent)", soft: "color-mix(in srgb, var(--accent) 13%, transparent)" };
    case "good": return { semantic: true, dot: "var(--success)", fg: "var(--success)", soft: "color-mix(in srgb, var(--success) 14%, transparent)" };
    case "bad": return { semantic: true, dot: "var(--danger)", fg: "var(--danger)", soft: "color-mix(in srgb, var(--danger) 14%, transparent)" };
    default: return { semantic: false, dot: "var(--ink-3)", fg: "var(--ink-2)", soft: "var(--surface)" };
  }
}

function renderLinkedText(text: string, allowed: Set<string>): ReactNode {
  if (!text || allowed.size === 0) return text;
  const re = /\[([^\]\n]+)\]\((https:\/\/[^)\s]+)\)|(https:\/\/[^\s<>"')]+)/g;
  const nodes: ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    const label = m[1] ?? m[3];
    const url = (m[2] ?? m[3]).replace(/[.,;:!?]+$/, "");
    if (allowed.has(url)) {
      const host = hostOf(url);
      nodes.push(
        <span key={k++}>
          <a href={url} target="_blank" rel="noopener noreferrer" className="text-accent underline">
            {label}
          </a>
          {m[1] && host && !label.toLowerCase().includes(host.toLowerCase()) && (
            <span className="text-ink-3"> ({host})</span>
          )}
        </span>,
      );
    } else {
      nodes.push(label);
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

/* ── Generic Vector Glyphs (matching Android SurfaceWidgets.kt) ─────────── */

const GLYPHS: Record<string, string[]> = {
  sun: ["M12 7a5 5 0 1 0 0 10a5 5 0 1 0 0-10Z", "M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"],
  partlycloudy: ["M12 2v2M4.93 4.93l1.41 1.41M20 12h2M19.07 4.93l-1.41 1.41M15.95 12.65a4 4 0 0 0-6.85-3.4", "M7 19h10a4 4 0 0 0 0-8h-.5a5.5 5.5 0 0 0-10.6 1.5A3.5 3.5 0 0 0 7 19Z"],
  cloud: ["M6.5 19h11a4.5 4.5 0 0 0 .5-8.97A6 6 0 0 0 6.3 8.6 4 4 0 0 0 6.5 19Z"],
  rain: ["M6.5 15h11a4 4 0 0 0 .4-7.98A5.5 5.5 0 0 0 7.1 5.9 3.5 3.5 0 0 0 6.5 15Z", "M8 18l-1 3M12 18l-1 3M16 18l-1 3"],
  storm: ["M6.5 15h11a4 4 0 0 0 .4-7.98A5.5 5.5 0 0 0 7.1 5.9 3.5 3.5 0 0 0 6.5 15Z", "M13 15l-2 4h3l-2 4"],
  snow: ["M6.5 15h11a4 4 0 0 0 .4-7.98A5.5 5.5 0 0 0 7.1 5.9 3.5 3.5 0 0 0 6.5 15Z", "M8 18h.01M12 19h.01M16 18h.01M10 21h.01M14 21h.01"],
  fog: ["M4 10h16M3 14h18M6 18h12"],
  wind: ["M9.59 4.59A2 2 0 1 1 11 8H2M12.59 19.41A2 2 0 1 0 14 16H2M17.73 7.73A2.5 2.5 0 1 1 19.5 12H2"],
  moon: ["M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"],
  drop: ["M12 2.7l5.7 6.3a7 7 0 1 1-11.4 0L12 2.7Z"],
  thermometer: ["M14 14.76V3.5a2 2 0 0 0-4 0v11.26a4 4 0 1 0 4 0Z"],
  flight: ["M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5Z"],
  train: ["M6 4h12a2 2 0 0 1 2 2v9a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V6a2 2 0 0 1 2-2ZM4 11h16M8 18l-2 3M16 18l2 3M8.5 15h.01M15.5 15h.01"],
  car: ["M5 11l2-5h10l2 5M3 11h18v6a1 1 0 0 1-1 1h-1a2 2 0 0 1-4 0H9a2 2 0 0 1-4 0H4a1 1 0 0 1-1-1v-6ZM6.5 14.5h.01M17.5 14.5h.01"],
  location: ["M12 21s-6.5-5.2-6.5-11a6.5 6.5 0 1 1 13 0c0 5.8-6.5 11-6.5 11Z", "M12 7.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5Z"],
  globe: ["M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18Z", "M3 12h18M12 3c2.5 2.6 2.5 15.4 0 18M12 3c-2.5 2.6-2.5 15.4 0 18"],
  check: ["M5 12.5l4.5 4.5L19 7.5"],
  close: ["M6 6l12 12M18 6L6 18"],
  warning: ["M12 3L2.5 20h19L12 3ZM12 9v5M12 17h.01"],
  error: ["M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18Z", "M12 8v5M12 16h.01"],
  info: ["M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18Z", "M12 11v6M12 8h.01"],
  clock: ["M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17Z", "M12 7.5V12l3 2"],
  calendar: ["M4 6h16a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1ZM8 3v4M16 3v4M3 10h18"],
  bell: ["M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15L6 16ZM10 20.5a2 2 0 0 0 4 0"],
  star: ["M12 3l2.7 5.5 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.8 1-6.1-4.4-4.3 6.1-.9L12 3Z"],
  heart: ["M12 20.5l-7.2-6.8A4.8 4.8 0 0 1 12 7.3a4.8 4.8 0 0 1 7.2 6.4L12 20.5Z"],
  flame: ["M12 2.5c2 3 5.5 5.2 5.5 10a5.5 5.5 0 1 1-11 0c0-2.1.8-4 2.2-5.4.3 1.4 1.2 2.4 2.3 2.4-.5-2.6.2-5.1 1-7Z"],
  bolt: ["M13 2L4 14h7l-1 8 9-12h-7l1-8Z"],
  package: ["M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3ZM12 12l8-4.5M12 12v9M12 12L4 7.5"],
  cart: ["M3 4h2l2.4 10.5a1 1 0 0 0 1 .8h9.2a1 1 0 0 0 1-.8L20 7H6M9 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2ZM17 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z"],
  payment: ["M3 6h18a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1ZM2 10h20M6 14h4"],
  trendup: ["M3 17l6-6 4 4 8-8M15 7h6v6"],
  trenddown: ["M3 7l6 6 4-4 8 8M15 17h6v-6"],
  mail: ["M3 6h18a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1ZM3 7l9 6 9-6"],
  phone: ["M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z"],
  person: ["M12 5a4 4 0 1 0 0 8a4 4 0 1 0 0-8Z", "M4 20a8 8 0 0 1 16 0"],
  users: ["M9 5.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7ZM3 19a6 6 0 0 1 12 0M16 5.5a3.5 3.5 0 0 1 0 7M18 19a6 6 0 0 0-2.5-4.9"],
  home: ["M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1v-9.5Z"],
  search: ["M11 4.5a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13Z", "M20 20l-4.2-4.2"],
  spark: ["M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8Z"],
  arrowforward: ["M5 12h14M13 6l6 6-6 6"],
  arrowback: ["M19 12H5M11 6l-6 6 6 6"],
};

const GLYPH_ALIASES: Record<string, string> = {
  sunny: "sun", clear: "sun", wb_sunny: "sun",
  partly_cloudy: "partlycloudy", "partly-cloudy": "partlycloudy",
  cloudy: "cloud", overcast: "cloud",
  rainy: "rain", drizzle: "rain", showers: "rain", water_drop: "drop",
  thunder: "storm", thunderstorm: "storm", lightning: "bolt",
  snowy: "snow", mist: "fog", haze: "fog", windy: "wind",
  night: "moon", clear_night: "moon", humidity: "drop", temp: "thermometer",
  plane: "flight", airplane: "flight", pin: "location", locationon: "location", location_on: "location",
  done: "check", event: "calendar", calendartoday: "calendar", calendar_today: "calendar",
  time: "clock", schedule: "clock", notifications: "bell",
  favorite: "heart", fire: "flame", energy: "bolt",
  parcel: "package", box: "package", delivery: "package",
  shoppingcart: "cart", shopping_cart: "cart", card: "payment",
  trend_up: "trendup", trending_up: "trendup", up: "trendup",
  trend_down: "trenddown", trending_down: "trenddown", down: "trenddown",
  call: "phone", accountcircle: "person", account_circle: "person",
  arrow_forward: "arrowforward", arrow_back: "arrowback",
};

function GlyphSvg({ name, size, color }: { name: string; size: number; color: string }) {
  const norm = name.trim().toLowerCase().replace(/\s+/g, "_");
  const key = GLYPH_ALIASES[norm] ?? norm;
  const paths = GLYPHS[key] ?? GLYPHS.spark;
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke={color} strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {paths.map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}
