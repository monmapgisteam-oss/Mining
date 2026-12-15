import type { GradePoint } from "./gradeShell";
import { useMemo, useState } from "react";
import { CU_STEP, shellTitle } from "./gradeShell";

type Metric = (typeof metrics)[number]["key"];

const metrics = [
  { key: "tonnes", label: "Хүдрийн хэмжээ" },
  { key: "meanCu", label: "Дундаж Cu" },
  { key: "copper", label: "Cu металл" },
] as const;
const tonnes = new Intl.NumberFormat("mn-MN", { maximumFractionDigits: 0 });

function formatValue(key: Metric, value: number | null) {
  if (value === null) return "—";
  if (key === "meanCu") return `${value.toFixed(2)} %`;
  return `${tonnes.format(value)} т`;
}

// Each series starts at zero on its own vertical scale. All three share
// the same horizontal cut-off scale. Mean grade ends at the last nonempty bin.
function series(curve: GradePoint[], key: Metric) {
  const peak = Math.max(...curve.map((point) => point[key] ?? 0)) || 1;
  const heights = curve.map((point) => point[key] === null ? null : 100 * (1 - point[key] / peak));
  const coords = [];
  const step = 100 / (curve.length - 1);
  for (const height of heights) {
    if (height === null) break;
    coords.push(`${coords.length * step},${height}`);
  }
  const end = (coords.length - 1) * step;
  const path = coords.length ? `M${coords.join(" L")}` : "";
  return { heights, path, fill: path ? `${path} L${end},100 L0,100 Z` : "", single: coords.length === 1 };
}

const row = "flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1";

/** The model shares its preview with the two-handle control. A single body
 *  keeps a local cut-off. Neither chart changes the estimated grid. */
export function GradeCurve({ curve, scope, initialCutoff, cutoff, onCutoffChange }: {
  curve: GradePoint[];
  scope: string;
  initialCutoff?: number;
  cutoff?: number;
  onCutoffChange?: (value: number) => void;
}) {
  const [localCutoff, setLocalCutoff] = useState(initialCutoff);
  const [hover, setHover] = useState<number | null>(null);
  const lines = useMemo(
    () => curve.length < 2 ? [] : metrics.map(({ key, label }) => ({ key, label, ...series(curve, key) })),
    [curve],
  );
  if (!lines.length) return null;

  const min = curve[0].cutoff;
  const last = curve.length - 1;
  const selected = Math.max(0, Math.min(last, Math.round(((cutoff ?? localCutoff ?? min) - min) / CU_STEP)));
  const index = Math.min(hover ?? selected, last);

  function select(value: number) {
    setHover(null);
    if (onCutoffChange) onCutoffChange(value);
    else setLocalCutoff(value);
  }

  function inspect(event: React.PointerEvent<HTMLDivElement>) {
    const plot = event.currentTarget;
    const bounds = plot.getBoundingClientRect();
    if (!bounds.width) return;
    const fraction = Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width));
    const next = Math.round(fraction * last);
    if (plot.hasPointerCapture(event.pointerId)) select(curve[next].cutoff);
    else if (event.pointerType === "mouse") setHover(next);
  }

  return (
    <details className="grade-curve mt-3 mb-1.5 text-[0.76rem] text-(--app-text-2) tabular-nums" open>
      <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[0.82rem] font-semibold text-(--app-text)">
        Cu босгын нөлөө
        <calcite-icon icon="chevron-down" scale="s" />
      </summary>
      <div className={`curve-head mt-1.5 text-[0.72rem] ${row}`}>
        <span>{scope}</span>
        <output className="font-bold text-(--app-accent-text)">{shellTitle(curve[index].cutoff)}</output>
      </div>
      <div
        className="curve-plot mx-[7px] cursor-crosshair touch-pan-y select-none"
        style={{ "--curve-x": `${100 * index / last}%` }}
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          inspect(event);
        }}
        onPointerMove={inspect}
        onPointerLeave={() => setHover(null)}
      >
        {lines.map(({ key, label, path, fill, heights, single }) => (
          <div key={key} className="curve-row pt-2.5" data-metric={key}>
            <div className={`curve-label -mx-[7px] mb-1.5 ${row}`}>
              <span>{label}</span>
              <b className="font-semibold text-(--app-text)">{formatValue(key, curve[index][key])}</b>
            </div>
            <div className="curve-track relative h-[34px] border-0 border-b border-solid border-(--app-border) text-(--series)" aria-hidden="true">
              <svg className="block size-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none">
                <path d={fill} fill="currentColor" fillOpacity="0.12" />
                <path d={path} fill="none" stroke="currentColor" vectorEffect="non-scaling-stroke"
                  strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
              </svg>
              {single && <span className="curve-single" />}
              <i hidden={heights[index] === null} style={{ top: `${heights[index] ?? 0}%` }} />
            </div>
          </div>
        ))}
      </div>
      <input
        className="curve-slider mx-0 mt-[9px] mb-px block w-full cursor-pointer accent-(--app-accent)"
        type="range"
        min={min}
        max={curve[last].cutoff}
        step={CU_STEP}
        value={curve[selected].cutoff}
        onInput={(event) => select(event.currentTarget.valueAsNumber)}
        aria-label={`${scope} · Cu босго`}
        aria-valuetext={shellTitle(curve[selected].cutoff)}
      />
      <div className={`curve-axis text-[0.7rem] ${row}`} aria-hidden="true">
        <span>{min.toFixed(2)} %</span>
        <span>{curve[last].cutoff.toFixed(2)} %</span>
      </div>
    </details>
  );
}
