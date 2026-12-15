import type { HoleAttributes, HoleDetails } from "./drillholes";
import { LITH_COLORS, CU_CLASSES } from "./drillholes";
import { LITH_NAMES } from "./lithNames";
import { projectOf } from "./projects";

type Lithology = HoleDetails["lithology"];
export type HoleSummary = ReturnType<typeof summarizeHole>;

export const fmt = (value: number | null | undefined, places = 1) =>
  value === null || value === undefined || Number.isNaN(value)
    ? "—"
    : Number(value).toLocaleString("mn-MN", { maximumFractionDigits: places });

/** Long database remarks cut to one line. */
export const shortText = (text: string, max = 48) => (!text ? "" : text.length > max ? `${text.slice(0, max - 1).trim()}…` : text);

export const year = (date: number | null | undefined) => (date ? new Date(date).getFullYear() : "—");
export const dateText = (date: number | null | undefined) => {
  if (!date) return "—";
  const d = new Date(date);
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`;
};
const STATUS: Record<string, string> = { Complete: "Дууссан", Planned: "Төлөвлөсөн" };
export const statusText = (value: string) => STATUS[value] ?? value;

export function cuColor(cu: number) {
  return (CU_CLASSES.find((c) => cu >= c.min && cu < c.max) ?? CU_CLASSES.at(-1)!).color;
}

export const lithColor = (code: string) => LITH_COLORS[code] ?? [120, 120, 120];

function weightedCu(assays: HoleDetails["assays"], min = 0) {
  let len = 0;
  let sum = 0;
  for (const a of assays) {
    if (a.cu < min) continue;
    const l = a.to - a.from;
    len += l;
    sum += a.cu * l;
  }
  return { mean: len ? sum / len : null, length: len };
}

/** Joins consecutive intervals of the same rock into one row. */
function mergeLithology(rows: Lithology) {
  const merged: Lithology = [];
  for (const r of rows) {
    const last = merged.at(-1);
    if (last && last.lith === r.lith && Math.abs(last.to - r.from) < 0.5) last.to = r.to;
    else merged.push({ ...r });
  }
  return merged;
}

/** Rock with the greatest total length in the hole. */
function dominantRock(rows: Lithology) {
  const total = new Map<string, number>();
  for (const r of rows) total.set(r.lith, (total.get(r.lith) ?? 0) + (r.to - r.from));
  const [code] = [...total.entries()].sort((x, y) => y[1] - x[1])[0] ?? [];
  return code ? (LITH_NAMES[code] ? `${LITH_NAMES[code]} (${code})` : code) : "—";
}

export function depthLabel(md: number, { lithology, assays }: Pick<HoleDetails, "lithology" | "assays">) {
  const rock = lithology.find((r) => md >= r.from && md < r.to)?.lith;
  const cu = assays.find((r) => md >= r.from && md < r.to)?.cu;
  return [`${fmt(md, 0)} м`, rock, cu !== undefined ? `Cu ${fmt(cu, 2)} %` : null].filter(Boolean).join(" · ");
}

export function summarizeHole(holeId: string, details: HoleDetails, attributes: Partial<HoleAttributes>) {
  const a = details.hole?.attributes ?? attributes;
  const stations = details.hole?.stations;
  const depth = Math.max(a.DEPTH ?? 0, stations?.at(-1)?.md ?? 0, details.assays.at(-1)?.to ?? 0, details.lithology.at(-1)?.to ?? 0);
  const surfaceMd = details.hole?.surfaceMd ?? 0;
  const proj = projectOf(a.PROJECT);
  const cu = weightedCu(details.assays);
  const ore = weightedCu(details.assays, 0.4);
  const maxCu = details.assays.reduce((m, r) => Math.max(m, r.cu), 0);
  const lith = mergeLithology(details.lithology);
  return {
    holeId,
    attributes: a,
    project: proj,
    depth,
    surfaceMd,
    details,
    cu,
    ore,
    maxCu,
    lith,
    topCu: [...details.assays].sort((x, y) => y.cu - x.cu).slice(0, 8),
    bottomZ: stations?.at(-1)?.z ?? null,
    rock: dominantRock(lith),
    surveyed: Boolean(details.hole?.surveyed),
  };
}

export type SummaryInterval = HoleSummary["lith"][number] | HoleSummary["topCu"][number];
