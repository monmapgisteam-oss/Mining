/**
 * Filters share their state with the legend, so changes from either control
 * must be reflected in the other.
 */

import type { Collar, Drill } from "./drillholes";
import { useEffect, useRef, useState } from "react";
import { PROJECTS, OTHER } from "./projects";
import { CU_CLASSES, LITH_COLORS } from "./drillholes";
import { filterState, applyFilters, onFilterChange } from "./filters";
import { LITH_NAMES } from "./lithNames";
import { renderInto } from "./ui";

const ALL_PROJECTS = [...PROJECTS, OTHER].map((p) => p.code);
const ALL_LITHS = [...Object.keys(LITH_COLORS), "OTHER"];
const ALL_CU = CU_CLASSES.map((_, i) => i);
const MIXED = "__mixed";

const areas = [["all", "Бүх талбай"], ...[...PROJECTS, OTHER].map((p) => [p.code, p.label])];
const grades = [
  ["all", "Бүх агуулга"],
  ["2", "Cu ≥ 0.2 %"],
  ["3", "Cu ≥ 0.4 %"],
  ["4", "Cu ≥ 0.7 %"],
  ...CU_CLASSES.slice(0, -1).map((c, i) => [`only:${i}`, `Зөвхөн ${c.label}`]),
];
const rocks = [
  ["all", "Бүх чулуулаг"],
  ...Object.keys(LITH_COLORS).map((code) => [code, LITH_NAMES[code] ? `${code} — ${LITH_NAMES[code]}` : code]),
  ["OTHER", "Бусад"],
];

function yearOptions(collars: Collar[]) {
  const options = [["all", "Бүх он"]];
  const years = collars.map((c) => c.year).filter((year): year is number => year !== null && Number.isFinite(year));
  if (!years.length) return options;
  const max = years.reduce((m, y) => Math.max(m, y));
  const min = years.reduce((m, y) => Math.min(m, y));
  for (let d = Math.floor(max / 10) * 10; d >= Math.floor(min / 10) * 10; d -= 10) {
    options.push([`${d}-${d + 9}`, `${d}–${Math.min(d + 9, max)} он`]);
  }
  options.push([`${max}-${max}`, `Зөвхөн ${max} он`]);
  return options;
}

function setValue(set: Set<string>, all: string[]) {
  if (all.every((k) => set.has(k))) return "all";
  return set.size === 1 ? [...set][0] : MIXED;
}

function gradeValue() {
  const selected = [...filterState.cuClasses].sort((a, b) => a - b);
  if (selected.length === ALL_CU.length) return "all";
  if (selected.length === 1 && selected[0] !== ALL_CU.at(-1)) return `only:${selected[0]}`;
  // A consecutive selection through the highest class matches a threshold.
  if (selected[0] >= 2 && selected.at(-1) === ALL_CU.at(-1) && selected.every((value, i) => value === selected[0] + i)) {
    return String(selected[0]);
  }
  return MIXED;
}

function readFilters() {
  return {
    area: setValue(filterState.projects, ALL_PROJECTS),
    cu: gradeValue(),
    lith: setValue(filterState.liths, ALL_LITHS),
    year: filterState.years?.join("-") ?? "all",
  };
}

function replaceSet<T>(target: Set<T>, values: T[]) {
  target.clear();
  values.forEach((value) => target.add(value));
}

function FilterField({ id, icon, label, options, value, onChange }: {
  id: string;
  icon: React.ComponentProps<"calcite-icon">["icon"];
  label: string;
  options: string[][];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className={value === "all" ? "hf-field" : "hf-field on"} htmlFor={id}>
      <span className="hf-label">
        <calcite-icon icon={icon} scale="s" />
        {label}
      </span>
      <span className="hf-select">
        <select id={id} className="max-w-full" value={value} onChange={(event) => onChange(event.target.value)}>
          {options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
          <option value={MIXED} hidden>Олон сонголт</option>
        </select>
        <calcite-icon icon="chevron-down" scale="s" />
      </span>
    </label>
  );
}

function HeaderFilters({ root, drill }: { root: HTMLElement; drill: Drill }) {
  const [filters, setFilters] = useState(readFilters);
  const [years, setYears] = useState(() => yearOptions([]));
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const count = Object.values(filters).filter((value) => value !== "all").length;

  useEffect(() => onFilterChange(() => setFilters(readFilters())), []);

  useEffect(() => {
    let cancelled = false;
    drill.getCollars().then((collars) => {
      if (!cancelled) setYears(yearOptions(collars));
    });
    return () => { cancelled = true; };
  }, [drill]);

  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !root.contains(event.target)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        toggle.current?.focus();
      }
    }
    root.classList.add("open");
    document.addEventListener("pointerdown", outside);
    root.addEventListener("keydown", escape);
    return () => {
      root.classList.remove("open");
      document.removeEventListener("pointerdown", outside);
      root.removeEventListener("keydown", escape);
    };
  }, [root, open]);

  function apply() {
    // Reflect the selection immediately, before the map finishes filtering.
    setFilters(readFilters());
    applyFilters();
  }

  function selectArea(value: string) {
    replaceSet(filterState.projects, value === "all" ? ALL_PROJECTS : [value]);
    apply();
  }

  function selectGrade(value: string) {
    if (value === "all") replaceSet(filterState.cuClasses, ALL_CU);
    else if (value.startsWith("only:")) replaceSet(filterState.cuClasses, [Number(value.slice(5))]);
    else replaceSet(filterState.cuClasses, ALL_CU.filter((i) => i >= Number(value)));
    apply();
  }

  function selectRock(value: string) {
    replaceSet(filterState.liths, value === "all" ? ALL_LITHS : [value]);
    if (value !== "all" && drill.lithology) drill.lithology.visible = true;
    apply();
  }

  function selectYear(value: string) {
    filterState.years = value === "all" ? null : value.split("-").map(Number);
    apply();
  }

  function reset() {
    replaceSet(filterState.projects, ALL_PROJECTS);
    replaceSet(filterState.cuClasses, ALL_CU);
    replaceSet(filterState.liths, ALL_LITHS);
    filterState.years = null;
    apply();
  }

  return (
    <>
      <button
        ref={toggle}
        className={count ? "hf-toggle on" : "hf-toggle"}
        id="hf-toggle"
        type="button"
        aria-expanded={open}
        aria-controls="hf-fields"
        onClick={() => setOpen(!open)}
      >
        <calcite-icon icon="filter" scale="s" />
        <span>Шүүлт</span>
        <b className="hf-badge tabular-nums" hidden={!count}>{count}</b>
      </button>
      <div className="hf-fields min-w-0" id="hf-fields">
        <FilterField id="hf-area" icon="map-pin" label="Талбай" options={areas} value={filters.area} onChange={selectArea} />
        <FilterField id="hf-cu" icon="graph-bar" label="Cu агуулга" options={grades} value={filters.cu} onChange={selectGrade} />
        <FilterField id="hf-lith" icon="layers" label="Чулуулаг" options={rocks} value={filters.lith} onChange={selectRock} />
        <FilterField id="hf-year" icon="calendar" label="Өрөмдсөн он" options={years} value={filters.year} onChange={selectYear} />
        <button
          className="hf-reset"
          id="hf-reset"
          type="button"
          title="Шүүлтийг цэвэрлэх"
          aria-label="Шүүлтийг цэвэрлэх"
          disabled={!count}
          onClick={reset}
        >
          <calcite-icon icon="reset" scale="s" />
        </button>
      </div>
    </>
  );
}

export function setupHeaderFilters(root: HTMLElement, drill: Drill) {
  renderInto(root, <HeaderFilters root={root} drill={drill} />);
}
