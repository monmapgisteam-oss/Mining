import type { HoleSummary, SummaryInterval } from "./holeSummary";
import type { DepthHandler, HoleLogProps } from "./HoleLog";
import type { Drill } from "./drillholes";
import { byId } from "./dom";
import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LITH_NAMES } from "./lithNames";
import { cssColor } from "./projects";
import { cuColor, dateText, fmt, lithColor, shortText, statusText, year } from "./holeSummary";
import { CuScale, HoleLog } from "./HoleLog";
import { CollarSurface } from "./CollarSurface";
import { printReport } from "./HoleReport";

type Pair = [HoleSummary, HoleSummary];

export function Dot({ color }: { color: number[] }) {
  return <i className="dot" style={{ "--c": cssColor(color) }} />;
}

export function ProjectLabel({ project, status }: { project: HoleSummary["project"]; status?: string }) {
  return <><Dot color={project.color} />{project.label}{status ? ` · ${statusText(status)}` : ""}</>;
}

export function Facts({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <div className="kv-list flex flex-col">
      {rows.map(([label, value]) => (
        <div key={label} className="kv"><span>{label}</span><b>{value}</b></div>
      ))}
    </div>
  );
}

function Layers({ rows, copper = false }: { rows: SummaryInterval[]; copper?: boolean }) {
  if (!rows.length) return <p className="muted">{copper ? "Агуулгын мэдээлэл алга." : "Литологийн мэдээлэл алга."}</p>;
  return (
    <div className="layer-list flex flex-col">
      {rows.map((row, index) => (
        <div className="layer-row" key={index}>
          <span className="lith-chip" style={{ "--c": cssColor("cu" in row ? cuColor(row.cu) : lithColor(row.lith)) }} />
          <span className="code">{"cu" in row ? `${fmt(row.cu, 2)}%` : row.lith ?? "?"}</span>
          <span className="name">
            {"cu" in row ? (row.mo == null ? "" : `Mo ${fmt(row.mo, 3)}%`) : LITH_NAMES[row.lith] ?? shortText(row.remarks)}
          </span>
          <span className="range">{fmt(row.from, 0)}–{fmt(row.to, 0)} м</span>
        </div>
      ))}
    </div>
  );
}

export function LogPanel({ summary, marker, onDepth, onLeave }: HoleLogProps) {
  return (
    <>
      <div className="strip-log">
        <HoleLog summary={summary} marker={marker} onDepth={onDepth} onLeave={onLeave} />
      </div>
      <CuScale />
      <Layers rows={summary.lith} />
    </>
  );
}

const CompareContext = createContext<{ first: HoleSummary | null; compare: (hole: HoleSummary) => void } | null>(null);

export function HolePanel({ summary: h, location, onZoom }: {
  summary: HoleSummary;
  location: ReturnType<Drill["getCollarPoint"]>;
  onZoom: () => void;
}) {
  const { first, compare } = useContext(CompareContext)!;
  const action = !first ? "Харьцуулах" : first.holeId === h.holeId ? "Сонгогдсон" : `${first.holeId}-тэй харьцуулах`;
  const a = h.attributes;
  return (
    <>
      <dl className="hole-metrics m-0 flex flex-wrap gap-2 tabular-nums">
        <div className="hole-metric"><dt>Гүн</dt><dd>{fmt(h.depth, 0)}<small> м</small></dd></div>
        <div className="hole-metric">
          <dt>Дундаж Cu</dt>
          <dd>{h.cu.mean === null ? <span className="no-sample">Сорьц алга</span> : <>{fmt(h.cu.mean, 2)}<small> %</small></>}</dd>
        </div>
        <div className="hole-year"><dt>Өрөмдсөн он</dt><dd>{year(a.STARTDATE)}</dd></div>
      </dl>
      <div className="action-row mt-2.5 grid grid-cols-[repeat(auto-fit,minmax(104px,1fr))] gap-1.5">
        <calcite-button data-act="zoom" icon-start="magnifying-glass-plus" scale="s" appearance="outline" onClick={onZoom}>Ойртох</calcite-button>
        <calcite-button data-act="print" icon-start="print" scale="s" appearance="outline" onClick={() => printReport(h)}>PDF тайлан</calcite-button>
        <calcite-button data-act="compare" icon-start="compare" scale="s" appearance="outline" onClick={() => compare(h)}>{action}</calcite-button>
      </div>
      <CollarSurface holeId={h.holeId} location={location} />
      <h4 className="section-title">Үндсэн мэдээлэл</h4>
      <Facts rows={[
        ["Талбай", h.project.label],
        ["Амсрын өндөр (RL)", `${fmt(a.RL)} м`],
        ["Олборлогдсон дээд хэсэг", `${fmt(h.surfaceMd, 0)} м`],
        ["Эхэлсэн огноо", dateText(a.STARTDATE)],
        ["Хазайлтын хэмжилт", h.surveyed ? "Тийм" : "Үгүй"],
        ["Ёроолын өндөр", h.bottomZ === null ? "—" : `${fmt(h.bottomZ, 0)} м`],
        ["Хамгийн их Cu", h.maxCu ? `${fmt(h.maxCu, 2)} %` : "—"],
        ["Cu ≥ 0.4 % хэсэг", h.ore.length ? `${fmt(h.ore.length, 0)} м · ${fmt(h.ore.mean, 2)} %` : "—"],
        ["Сорьцын тоо", fmt(h.details.assays.length, 0)],
        ["Чулуулгийн давхарга", fmt(h.lith.length, 0)],
        ["Зонхилох чулуулаг", h.rock],
      ]} />
      <h4 className="section-title">Cu өндөр интервалууд</h4>
      <Layers rows={h.topCu} copper />
    </>
  );
}

function CompareColumn({ summary: h, marker, scaleDepth, onDepth }: HoleLogProps) {
  return (
    <div className="compare-col min-w-0">
      <div className="compare-title">
        <Dot color={h.project.color} /><b>{h.holeId}</b><span>{h.project.label}</span>
      </div>
      <Facts rows={[
        ["Гүн", `${fmt(h.depth, 0)} м`],
        ["Амсрын өндөр", `${fmt(h.attributes.RL, 0)} м`],
        ["Өрөмдсөн он", year(h.attributes.STARTDATE)],
        ["Дундаж Cu", h.cu.mean === null ? "—" : `${fmt(h.cu.mean, 2)} %`],
        ["Хамгийн их Cu", h.maxCu ? `${fmt(h.maxCu, 2)} %` : "—"],
        ["Cu ≥ 0.4 % хэсэг", h.ore.length ? `${fmt(h.ore.length, 0)} м` : "—"],
        ["Зонхилох чулуулаг", h.rock],
      ]} />
      <div className="strip-log">
        <HoleLog summary={h} scaleDepth={scaleDepth} marker={marker} onDepth={onDepth} />
      </div>
    </div>
  );
}

function Comparison({ pair, onClose }: { pair: Pair; onClose: () => void }) {
  const [depth, setDepth] = useState(0);
  const left = useRef<DepthHandler>(null);
  const right = useRef<DepthHandler>(null);
  const scaleDepth = Math.max(1, pair[0].depth, pair[1].depth);
  const onDepth = useCallback((value: number) => {
    setDepth(Math.min(scaleDepth, Math.max(0, Math.round(value))));
  }, [scaleDepth]);
  useLayoutEffect(() => {
    left.current?.(depth);
    right.current?.(depth);
  }, [depth, pair]);

  return (
    <>
      <header className="compare-head">
        <div><h3>Цооног харьцуулах</h3></div>
        <button type="button" className="round-button small" title="Хаах" onClick={onClose}><calcite-icon icon="x" scale="s" /></button>
      </header>
      <label className="compare-depth">
        <span id="compare-depth-label">Хэмжсэн гүн</span>
        <input type="range" aria-labelledby="compare-depth-label" min="0" max={Math.ceil(scaleDepth)} step="1"
          value={depth} onInput={(event) => onDepth(event.currentTarget.valueAsNumber)} />
        <output>{fmt(depth, 0)} м</output>
      </label>
      <div className="compare-body">
        <CompareColumn summary={pair[0]} marker={left} scaleDepth={scaleDepth} onDepth={onDepth} />
        <CompareColumn summary={pair[1]} marker={right} scaleDepth={scaleDepth} onDepth={onDepth} />
      </div>
      <CuScale className="compare-scale" />
    </>
  );
}

// Keep the first comparison selection when the inspector switches between holes.
export function Inspector({ children }: { children: React.ReactNode }) {
  const [first, setFirst] = useState<HoleSummary | null>(null);
  const [pair, setPair] = useState<Pair | null>(null);
  const tray = byId("compare-tray");
  const view = byId("compare-view");
  useLayoutEffect(() => {
    tray.hidden = !first;
    view.hidden = !pair;
  }, [first, pair, tray, view]);

  function compare(hole: HoleSummary) {
    if (!first) setFirst(hole);
    else if (first.holeId !== hole.holeId) {
      setPair([first, hole]);
      setFirst(null);
    }
  }

  return (
    <CompareContext.Provider value={{ first, compare }}>
      {children}
      {first && createPortal(
        <>
          <calcite-icon icon="compare" scale="s" />
          <span>Харьцуулах: <b>{first.holeId}</b> — өөр цооног сонгоод «харьцуулах» дарна уу</span>
          <button type="button" className="round-button small" title="Болих" onClick={() => setFirst(null)}>
            <calcite-icon icon="x" scale="s" />
          </button>
        </>, tray,
      )}
      {pair && createPortal(<Comparison pair={pair} onClose={() => setPair(null)} />, view)}
    </CompareContext.Provider>
  );
}
