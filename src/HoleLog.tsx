import type { HoleSummary } from "./holeSummary";
import { Fragment, memo, useImperativeHandle, useRef, useState } from "react";
import { positionAt } from "./desurvey";
import { cssColor } from "./projects";
import { CU_CLASSES } from "./drillholes";
import { cuColor, depthLabel, fmt, lithColor } from "./holeSummary";

type Marker = { x: number | null; y: number; label: string };
export type DepthHandler = (md: number | null) => void;
export interface HoleLogProps {
  summary: HoleSummary;
  scaleDepth?: number | null;
  marker?: React.Ref<DepthHandler>;
  onDepth?: (md: number) => void;
  onLeave?: () => void;
}

const shade = ([r, g, b]: number[], f: number) => `rgb(${Math.round(r * f)}, ${Math.round(g * f)}, ${Math.round(b * f)})`;

function Tube({ path, color }: { path: string | null; color?: number[] }) {
  if (!path) return null;
  if (!color) return <path d={path} stroke="rgba(150,150,150,0.28)" strokeWidth="22" fill="none" />;
  return (
    <g fill="none">
      <path d={path} stroke={shade(color, 0.62)} strokeWidth="22" />
      <path d={path} stroke={cssColor(color)} strokeWidth="16" />
      <path d={path} stroke={shade(color, 1.22)} strokeWidth="5" opacity="0.75" />
    </g>
  );
}

export function CuScale({ className = "" }) {
  return (
    <div className={`cu-scale my-2 flex flex-wrap gap-x-2.5 gap-y-1 ${className}`}>
      <b>Cu %</b>
      {CU_CLASSES.map((c) => <span key={c.label} style={{ "--c": cssColor(c.color) }}>{c.label}</span>)}
    </div>
  );
}

// Redraw just the depth cursor on pointer movement, keeping the full SVG in place.
function DepthMarker({ ref, width }: { ref: React.Ref<(value: Marker | null) => void>; width: number }) {
  const [mark, setMark] = useState<Marker | null>(null);
  useImperativeHandle(ref, () => setMark, []);
  if (!mark) return null;
  const { x, y, label } = mark;
  const right = x !== null && x > width * 0.55;
  return (
    <g className="scrub">
      <line x1="0" x2={width} y1={y} y2={y} />
      {x !== null && <circle cx={x} cy={y} r="6" />}
      <text x={right ? x - 16 : (x ?? 0) + 16} y={y - 7} textAnchor={right ? "end" : "start"}>{label}</text>
    </g>
  );
}

/**
 * The hole drawn as it really is: a core cylinder following its surveyed
 * path (vertical section along the hole's direction, true scale), coloured
 * by lithology, with the Cu grade ribbon beside it, depth marks along it,
 * today's ground at the top and the mined-out part as a ghost.
 */
export const HoleLog = memo(function HoleLog({ summary, scaleDepth = null, marker, onDepth, onLeave }: HoleLogProps) {
  const { surfaceMd, lith: merged, details } = summary;
  const { lithology, assays } = details;
  const depth = summary.depth || 1;
  const stations = details.hole?.stations;
  const W = 300;
  const top = 46;
  const surf = Math.max(0, Math.min(surfaceMd, depth));

  // Path in a vertical section: h = horizontal distance along the hole's
  // overall direction, v = drop below the collar (metres).
  const path = stations && stations.length > 1 ? stations : [{ md: 0, x: 0, y: 0, z: 0 }, { md: depth, x: 0, y: 0, z: -depth }];
  const c0 = path[0];
  const end = path.at(-1)!;
  let dirX = end.x - c0.x;
  let dirY = end.y - c0.y;
  const len = Math.hypot(dirX, dirY);
  if (len < 1) [dirX, dirY] = [1, 0];
  else [dirX, dirY] = [dirX / len, dirY / len];
  const at = (md: number) => {
    if (scaleDepth !== null) return { h: 0, v: md };
    const p = positionAt(path, Math.min(Math.max(md, 0), end.md));
    return { h: (p.x - c0.x) * dirX + (p.y - c0.y) * dirY, v: c0.z - p.z };
  };
  const samples = [];
  for (let md = 0; md <= end.md; md += Math.max(2, end.md / 120)) samples.push(at(md));
  samples.push(at(end.md));
  const hMin = Math.min(0, ...samples.map((p) => p.h));
  const hMax = Math.max(0, ...samples.map((p) => p.h));
  const vMax = Math.max(1, ...samples.map((p) => p.v));
  const H = Math.min(560, Math.max(300, (scaleDepth ?? vMax) * 0.55));
  const scale = scaleDepth === null ? Math.min(H / vMax, 110 / Math.max(1, hMax - hMin)) : H / scaleDepth;
  const areaX = 92;
  const x0 = areaX + (110 - (hMax - hMin) * scale) / 2 - hMin * scale;
  const pt = (md: number) => {
    const p = at(md);
    return [x0 + p.h * scale, top + p.v * scale];
  };
  const line = (from: number, to: number, dx = 0) => {
    const step = Math.max(1, (to - from) / 40);
    const pts = [];
    for (let md = from; md < to; md += step) pts.push(pt(md));
    pts.push(pt(to));
    return "M" + pts.map(([x, y]) => `${(x + dx).toFixed(1)} ${y.toFixed(1)}`).join(" L");
  };
  const tube = (from: number, to: number) => to - from < 0.2 ? null : line(from, to);
  const [gx, gy] = pt(surf);
  const [bx, by] = pt(end.md);
  const [cx, cy] = pt(0);
  const dip = len >= 1 ? Math.round((Math.atan2(vMax, Math.max(1, hMax - hMin)) * 180) / Math.PI) : 90;
  const marks = [];
  const step = depth > 900 ? 200 : depth > 400 ? 100 : 50;
  for (let md = step; md < end.md; md += step) {
    const [x, y] = pt(md);
    marks.push(
      <Fragment key={md}>
        <line x1={x + 22} x2={x + 28} y1={y} y2={y} className="leader" />
        <text x={x + 31} y={y + 3} className="axis">{md} м</text>
      </Fragment>,
    );
  }

  const codes = [];
  let lastLabel = -Infinity;
  for (const r of merged) {
    const from = Math.max(r.from, surf);
    const to = Math.min(r.to, end.md);
    if (to <= from) continue;
    const [x, y] = pt((from + to) / 2);
    if (pt(to)[1] - pt(from)[1] < 9 || y - lastLabel < 11) continue;
    lastLabel = y;
    codes.push(
      <Fragment key={codes.length}>
        <line x1="46" x2={x - 13} y1={y} y2={y} className="leader" />
        <text x="43" y={y + 3} textAnchor="end" className="code">{r.lith ?? "?"}</text>
      </Fragment>,
    );
  }

  const height = (scaleDepth === null ? Math.max(by, ...samples.map((q) => top + q.v * scale)) : top + H) + 24;
  // md -> [x, y] in the drawing, for the depth link with the 3D hole
  const map: number[][] = [];
  const firstMd = scaleDepth === null ? surf : 0;
  for (let md = firstMd; md < end.md; md += Math.max(1, (end.md - firstMd) / 160)) map.push([+md.toFixed(1), ...pt(md).map((v) => +v.toFixed(1))]);
  map.push([+end.md.toFixed(1), ...pt(end.md).map((v) => +v.toFixed(1))]);
  const setMarker = useRef<(value: Marker | null) => void>(null);
  useImperativeHandle(marker, () => (md: number | null) => {
    if (md == null) return setMarker.current?.(null);
    if (scaleDepth !== null) {
      const below = md > end.md;
      const label = below ? `${fmt(md, 0)} м · —` : depthLabel(md, details);
      setMarker.current?.({ x: below ? null : cx, y: top + md * scale, label });
    } else {
      const [x, y] = pt(md);
      setMarker.current?.({ x, y, label: depthLabel(md, details) });
    }
  });

  function move(event: React.PointerEvent<SVGSVGElement>) {
    if (!onDepth || (scaleDepth !== null && event.pointerType === "touch")) return;
    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix) return;
    const { y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    if (scaleDepth !== null) return onDepth((y - top) / scale);
    let best = map[0];
    for (const row of map) if (Math.abs(row[2] - y) < Math.abs(best[2] - y)) best = row;
    onDepth(best[0]);
  }

  return (
    <svg viewBox={`0 0 ${W} ${height}`} role="img" aria-label="Цооногийн бүтэц" data-path={JSON.stringify(map)}
      onPointerMove={move} onPointerLeave={onLeave}>
      <rect x={areaX - 18} y={gy - 7} width="146" height="9" rx="2" fill="#8b6a46" opacity="0.85" />
      <rect x={areaX - 18} y={gy - 9} width="146" height="4" rx="2" fill="#6fa64d" />
      {Array.from({length: 12}, (_, k) => {
        const tx = areaX - 12 + k * 12 + (k % 2) * 4;
        return <path key={k} d={`M${tx} ${gy - 8} l-2 -6 M${tx} ${gy - 8} l1 -8 M${tx} ${gy - 8} l3 -5`} stroke="#4f8a37" strokeWidth="1.2" strokeLinecap="round" />;
      })}
      <Tube path={tube(0, surf)} />
      <Tube path={tube(surf, end.md)} color={[176, 170, 160]} />
      {merged.map((r, index) => (
        <Tube key={index} path={tube(Math.max(r.from, surf), Math.min(r.to, end.md))} color={lithColor(r.lith)} />
      ))}
      <ellipse cx={bx} cy={by} rx="11" ry="4" fill="rgba(0,0,0,0.25)" />
      <ellipse cx={gx} cy={gy} rx="11" ry="4" fill="#3d3a33" stroke="#8b6a46" />
      <path d={line(0, end.md, 17)} stroke="var(--app-card-2, #f3f8f6)" strokeWidth="7" fill="none" />
      {assays.map((a, i) => a.to <= 0 || a.from >= end.md ? null : (
        <path key={i} d={line(Math.max(0, a.from), Math.min(a.to, end.md), 17)} stroke={cssColor(cuColor(a.cu))} strokeWidth="6" fill="none">
          <title>{`${fmt(a.from)}–${fmt(a.to)} м: Cu ${fmt(a.cu, 3)}%`}</title>
        </path>
      ))}
      <text x={cx + 17} y={cy - 22} textAnchor="middle" className="axis">Cu</text>
      {marks}
      <text x={bx + 31} y={by + 3} className="axis"><tspan fontWeight="700">{fmt(end.md, 0)} м</tspan></text>
      {codes}
      {surf >= 1 && <text x={areaX + 132} y={gy - 12} className="surface-text" textAnchor="end">▽ {fmt(surf, 0)} м олборлогдсон</text>}
      {scaleDepth === null && <text x="4" y="13" className="axis">Налуу ≈ {dip}° · жинхэнэ масштаб</text>}
      {!lithology.length && !assays.length && <text x={areaX + 55} y={top + 60} className="axis" textAnchor="middle">Мэдээлэл алга</text>}
      <DepthMarker ref={setMarker} width={W} />
    </svg>
  );
});
