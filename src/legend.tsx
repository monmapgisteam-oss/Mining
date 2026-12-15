/**
 * Interactive legend. ArcGIS holds visibility, while the header and legend
 * share filterState. Folding sections and previewing a cutoff are local UI.
 */

import type { Drill } from "./drillholes";
import type { GeologyModel, GradePoint } from "./gradeShell";
import { useEffect, useReducer, useRef, useState } from "react";
import * as reactiveUtils from "@arcgis/core/core/reactiveUtils";
import { PROJECTS, OTHER, cssColor } from "./projects";
import { CU_CLASSES, LITH_COLORS } from "./drillholes";
import { SHELLS, PRE_MINING, CU_MAX, CU_STEP } from "./gradeShell";
import { GradeCurve } from "./gradeCurve";
import { filterState, applyFilters, onFilterChange } from "./filters";
import { LITH_NAMES } from "./lithNames";
import { renderInto } from "./ui";

type Layers = Pick<Drill, "traces" | "assays" | "lithology"> & { geology: GeologyModel };
type Key = number | string;
type Row<K extends Key = Key> = { key: K; label: string; color: number[]; code?: string; shape: string; on?: boolean };
type Category = { id: string; title: string; layer: keyof Omit<Layers, "geology">; filter: "projects" | "liths" | "cuClasses"; rows: Row[] };
type Toggle = (only: boolean) => void;

const categories: Category[] = [
  {
    id: "projects", title: "Талбай", layer: "traces", filter: "projects",
    rows: [...PROJECTS, OTHER].map(({ code, label, color }) => ({ key: code, label, color, shape: "dot" })),
  },
  {
    id: "cu", title: "Cu агуулга (%)", layer: "assays", filter: "cuClasses",
    rows: CU_CLASSES.map(({ label, color }, key) => ({ key, label, color, shape: "bar" })),
  },
  {
    id: "lith", title: "Чулуулаг (литологи)", layer: "lithology", filter: "liths",
    rows: [
      ...Object.entries(LITH_COLORS).map(([code, color]) => ({
        key: code, code, label: LITH_NAMES[code] ?? code, color, shape: "box",
      })),
      { key: "OTHER", label: "Бусад", color: [120, 120, 120], shape: "box" },
    ],
  },
];

function resetFilters() {
  for (const { filter, rows } of categories) {
    const set: Set<Key> = filterState[filter];
    set.clear();
    rows.forEach((row) => set.add(row.key));
  }
  applyFilters();
}

function toggleClass({ filter, rows }: Category, key: Key, only: boolean) {
  const set: Set<Key> = filterState[filter];
  if (only) {
    const showAll = set.size === 1 && set.has(key);
    set.clear();
    if (showAll) rows.forEach((row) => set.add(row.key));
    else set.add(key);
  } else if (set.has(key)) set.delete(key);
  else set.add(key);
  applyFilters();
}

function LegendSection<K extends Key>({ id, title, status, rows, layer, onSelect }: {
  id: string;
  title: string;
  status?: string;
  rows: Row<K>[];
  layer: { visible: boolean };
  onSelect: (key: K) => void;
}) {
  const [open, setOpen] = useState(id !== "lith");
  const visible = layer.visible;
  return (
    <section className={`lg-section border-0 border-t border-solid border-(--app-border) py-1.5 ${visible ? "" : "layer-off"}`} data-section={id}>
      <header className="lg-head flex items-center justify-between">
        <button
          className="lg-collapse flex cursor-pointer items-center gap-1.5 border-0 bg-transparent px-0 py-1 [font-family:inherit] text-[0.72rem] font-bold tracking-[0.08em] text-(--app-text-2) uppercase"
          data-act="collapse"
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <calcite-icon icon={open ? "chevron-down" : "chevron-right"} scale="s" />
          <span>{title}</span>
          {status && <em className="lg-status font-medium tracking-normal text-(--app-accent-text) normal-case not-italic">{status}</em>}
        </button>
        <calcite-action
          data-act="eye"
          scale="s"
          icon={visible ? "view-visible" : "view-hide"}
          text={visible ? "Нуух" : "Харуулах"}
          onClick={() => { layer.visible = !layer.visible; }}
        />
      </header>
      {open && (
        <div className="lg-rows flex flex-col">
          {rows.map(({ key, label, shape, color, code, on }) => (
            <button
              key={key}
              className={`lg-row flex w-full cursor-pointer items-center gap-2.5 border-0 border-b border-solid border-(--app-border) bg-transparent p-1.5 text-left [font-family:inherit] text-[0.82rem] text-(--app-text) select-none last:border-b-0 hover:bg-(--app-card-2) ${on ? "" : "off"}`}
              data-key={key}
              type="button"
              aria-pressed={on}
              title="Дарж нуух/харуулах · давхар дарж зөвхөн үүнийг"
              onClick={() => onSelect(key)}
            >
              <span className={`lg-swatch ${shape}`} style={{ "--c": cssColor(color) }} />
              {code && <span className="lg-code w-[38px] flex-none text-[0.72rem] font-bold text-(--app-text-2)">{code}</span>}
              <span className="lg-label min-w-0 wrap-anywhere">{label}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function Legend({ layers }: { layers: Layers }) {
  const { geology } = layers;
  const pending = useRef<{ id: string; key: Key; timer: ReturnType<typeof setTimeout>; toggle: Toggle } | null>(null);
  const [, refresh] = useReducer((n) => n + 1, 0);

  useEffect(() => {
    const unsubscribe = onFilterChange(refresh);
    const watch = reactiveUtils.watch(() => [
      ...categories.map(({ layer }) => layers[layer].visible),
      geology.visible, geology.title,
      ...geology.layers.toArray().flatMap((layer) => [layer.visible, layer.title]),
    ], refresh);
    return () => {
      clearTimeout(pending.current?.timer);
      watch.remove();
      unsubscribe();
    };
  }, [layers, geology]);

  // A second click on the same row within 250ms isolates it.
  function select(id: string, layer: { visible: boolean }, key: Key, toggle: Toggle) {
    if (!layer.visible) layer.visible = true;
    const last = pending.current;
    if (last) {
      clearTimeout(last.timer);
      pending.current = null;
      if (last.id === id && last.key === key) return toggle(true);
      last.toggle(false);
    }
    const timer = setTimeout(() => {
      pending.current = null;
      toggle(false);
    }, 250);
    pending.current = { id, key, timer, toggle };
  }

  const { count } = filterState;
  const shells = geology.layers.toArray();
  const status = geology.title?.includes("тооцоолж") ? "Тооцоолж байна…" : geology.title?.includes("алдаа") ? "Алдаа гарлаа" : "";
  return (
    <>
      <div>
        <div className="lg-summary mb-1.5 flex items-center justify-between gap-2 text-[0.78rem] text-(--app-text-2)">
          <span>
            {count === null ? "Цооног ачаалж байна…" : <>Харагдаж буй цооног: <strong className="text-(--app-accent-text)">{count.toLocaleString()}</strong></>}
          </span>
          <button
            className="link-button"
            type="button"
            data-act="reset"
            onClick={() => {
              clearTimeout(pending.current?.timer);
              pending.current = null;
              resetFilters();
            }}
          >
            Бүгдийг харуулах
          </button>
        </div>
        {categories.map((category) => (
          <LegendSection
            key={category.id}
            id={category.id}
            title={category.title}
            layer={layers[category.layer]}
            rows={category.rows.map((row) => ({ ...row, on: (filterState[category.filter] as Set<Key>).has(row.key) }))}
            onSelect={(key) => select(category.id, layers[category.layer], key, (only) => toggleClass(category, key, only))}
          />
        ))}
        <LegendSection
          id="geology"
          title="Геологийн загвар (биет)"
          layer={geology}
          status={status}
          rows={shells.map((layer, key) => ({
            key,
            label: SHELLS[key] ? layer.title ?? "" : "Уурхайн анхны гадарга",
            color: (SHELLS[key] ?? PRE_MINING).color,
            shape: SHELLS[key] ? "blob" : "box",
            on: layer.visible,
          }))}
          onSelect={(key) => select("geology", geology, key, (only) => {
            if (only) shells.forEach((layer, i) => { layer.visible = i === key; });
            else shells[key].visible = !shells[key].visible;
          })}
        />
      </div>
      <CutoffControl geology={geology} visible={geology.visible} />
    </>
  );
}

/** The two handles preview values while dragging and rebuild on release. */
function CutoffControl({ geology, visible }: { geology: GeologyModel; visible: boolean }) {
  const [initial] = useState(() => geology.getCutoffs());
  const [[low, high], setRange] = useState(initial);
  const [preview, setPreview] = useState(initial[1]);
  const [curve, setCurve] = useState<GradePoint[] | null>(null);
  const previous = useRef(initial);
  const hasCurve = Boolean(curve?.length);

  useEffect(() => {
    if (!visible || hasCurve) return;
    let active = true;
    geology.getGradeCurve().then((points) => {
      if (active) setCurve(points);
    });
    return () => { active = false; };
  }, [geology, visible, hasCurve]);

  function previewCutoffs(slider: HTMLCalciteSliderElement) {
    // Keep the thresholds one step apart, including at the upper limit.
    const a = Number(Math.min(slider.minValue ?? low, CU_MAX - CU_STEP).toFixed(2));
    const b = Number(Math.max(slider.maxValue ?? high, a + CU_STEP).toFixed(2));
    if (a !== previous.current[0]) setPreview(a);
    else if (b !== previous.current[1]) setPreview(b);
    previous.current = [a, b];
    setRange(previous.current);
    return previous.current;
  }

  function commitCutoffs(event: { currentTarget: HTMLCalciteSliderElement }) {
    const slider = event.currentTarget;
    const [a, b] = previewCutoffs(slider);
    slider.minValue = a;
    slider.maxValue = b;
    geology.visible = true;
    geology.setCutoffs([a, b])
      .then(() => document.dispatchEvent(new CustomEvent("cutoffs-changed")))
      .catch((error) => console.error("Cu босго", error));
  }

  return (
    <div className="cutoff-box mt-2 rounded-[10px] border border-solid border-(--app-border) bg-(--app-card-2) px-2.5 pt-2.5 pb-1">
      <div className="cutoff-head flex flex-wrap justify-between gap-1 text-[0.78rem] text-(--app-text-2)">
        <span>Биетийн Cu босго</span>
        <b data-role="value" className="text-(--app-accent-text)">{low.toFixed(2)} – {high.toFixed(2)} %</b>
      </div>
      <calcite-slider
        min={CU_STEP}
        max={CU_MAX}
        step={CU_STEP}
        min-value={initial[0]}
        max-value={initial[1]}
        scale="m"
        label="Cu босго"
        ticks={0.25}
        oncalciteSliderInput={(event) => previewCutoffs(event.currentTarget)}
        oncalciteSliderChange={commitCutoffs}
      />
      <p className="cutoff-hint mx-0 mt-0.5 mb-1 text-[0.7rem] text-(--app-text-3)">
        Шар = бага агуулгат бүрхүүл, улаан = хүдрийн биет. Гулсуулаад тавихад дахин тооцоолно.
      </p>
      <div className="model-curve" hidden={!visible}>
        {curve && (curve.length
          ? <GradeCurve curve={curve} scope="Нийт загвар" cutoff={preview} onCutoffChange={setPreview} />
          : "Геологийн загвар алга.")}
      </div>
    </div>
  );
}

export function createLegend(root: Element, layers: Layers) {
  const render = () => renderInto(root, <Legend layers={layers} />);
  render();
  return { render };
}
