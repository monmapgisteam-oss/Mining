/**
 * Drillhole filters shared by the legend (left) and the filter tool:
 * areas, drawn polygon, Cu classes and lithology codes.
 */

import type { Drill, FilterStats } from "./drillholes";
import type Polygon from "@arcgis/core/geometry/Polygon";
import { PROJECTS, OTHER } from "./projects";
import { CU_CLASSES, LITH_COLORS } from "./drillholes";

export const filterState = {
  projects: new Set([...PROJECTS.map((p) => p.code), OTHER.code]),
  polygon: null as Polygon | null,
  cuClasses: new Set(CU_CLASSES.map((_, i) => i)),
  liths: new Set([...Object.keys(LITH_COLORS), "OTHER"]),
  years: null as number[] | null, // [from, to] drilling year, or null for all
  labelPolygon: null as Polygon | null, // cut area: names + depth numbers only there
  count: null as number | null,
  stats: null as FilterStats | null,
};

let drill: Drill | null = null;
const listeners = new Set<(count: number) => void>();

export function setFilterDrill(value: Drill) {
  drill = value;
}

/** Called with the number of visible holes after each change. */
export function onFilterChange(listener: (count: number) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function cuClause() {
  if (filterState.cuClasses.size === CU_CLASSES.length) return null;
  if (!filterState.cuClasses.size) return "1=0";
  const parts = [...filterState.cuClasses].map((i) => {
    const { min, max } = CU_CLASSES[i];
    return `(CU >= ${min} AND CU < ${max})`;
  });
  return `(${parts.join(" OR ")})`;
}

function lithClause() {
  const codes = Object.keys(LITH_COLORS);
  const all = [...codes, "OTHER"];
  if (all.every((c) => filterState.liths.has(c))) return null;
  const parts = [];
  const chosen = codes.filter((c) => filterState.liths.has(c));
  if (chosen.length) parts.push(`LITH IN (${chosen.map((c) => `'${c}'`).join(",")})`);
  if (filterState.liths.has("OTHER")) parts.push(`(LITH IS NULL OR LITH NOT IN (${codes.map((c) => `'${c}'`).join(",")}))`);
  return parts.length ? `(${parts.join(" OR ")})` : "1=0";
}

/** Cu value test for the chosen classes, or null when all are on. */
function cuTest() {
  if (filterState.cuClasses.size === CU_CLASSES.length) return null;
  const ranges = [...filterState.cuClasses].map((i) => CU_CLASSES[i]);
  return (cu: number) => ranges.some(({ min, max }) => cu >= min && cu < max);
}

/** Rock code test for the chosen codes, or null when all are on. */
function lithTest() {
  const all = [...Object.keys(LITH_COLORS), "OTHER"];
  if (all.every((c) => filterState.liths.has(c))) return null;
  return (code: string) => filterState.liths.has(code in LITH_COLORS ? code : "OTHER");
}

/** True when any filter narrows the holes. */
export function filtersActive() {
  return Boolean(filterState.stats && filterState.stats.count < filterState.stats.total);
}

export async function applyFilters() {
  if (!drill) return null;
  const stats = await drill.applyFilter({
    projects: filterState.projects,
    polygon: filterState.polygon,
    years: filterState.years,
    cuTest: cuTest(),
    lithTest: lithTest(),
    assayWhere: cuClause(),
    lithWhere: lithClause(),
    labelPolygon: filterState.labelPolygon,
  });
  filterState.stats = stats;
  filterState.count = stats.count;
  listeners.forEach((listener) => listener(stats.count));
  return filterState.count;
}
