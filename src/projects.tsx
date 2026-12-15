import type { FeatureLayerProperties } from "@arcgis/core/layers/FeatureLayer";

/**
 * Drilling areas (PROJECT field), with the names, colours and Firefly symbols
 * of the "ЦООНОГИЙН МЭДЭЭЛЭЛ" layer in the Collar web map
 * (8febf814307f4429aca6fff85a434bc4).
 */
export const PROJECTS = [
  { code: "NW", label: "БАРУУН ХОЙД", color: [0, 174, 22], firefly: "FireflyD12" },
  { code: "OYUT", label: "ОЮУТ", color: [253, 247, 0], firefly: "FireflyC16" },
  { code: "CEN", label: "ТӨВИЙН ХЭСЭГ", color: [0, 51, 253], firefly: "FireflyC6" },
  { code: "SHAND", label: "ШАНД", color: [255, 0, 0], firefly: "FireflyC20" },
];

/** Every other PROJECT value (SGT, NKH, TOUR, …) */
export const OTHER = { code: "OTHER", label: "Бусад", color: [150, 150, 150] };
export const HOLE_SELECTION_COLOR = "#007f73";

export const projectOf = (code: string | null | undefined) => PROJECTS.find((p) => p.code === code) ?? OTHER;

export const cssColor = ([r, g, b]: readonly number[]) => `rgb(${r}, ${g}, ${b})`;

/** Collar symbols: the glowing Firefly markers used in the web map. */
export function collarRenderer(): FeatureLayerProperties["renderer"] {
  return {
    type: "unique-value",
    field: "PROJECT",
    legendOptions: { title: "Цооногийн байршил" },
    defaultLabel: OTHER.label,
    defaultSymbol: { type: "simple-marker", size: 5, color: OTHER.color, outline: { width: 0 } },
    uniqueValueInfos: PROJECTS.map(({ code, label, firefly }) => ({
      value: code,
      label,
      symbol: {
        type: "picture-marker",
        url: `https://static.arcgis.com/images/Symbols/Firefly/${firefly}.png`,
        width: 14,
        height: 14,
      },
    })),
  };
}

/** Drillhole traces coloured by area. */
export function traceRenderer(width = 1.5): FeatureLayerProperties["renderer"] {
  return {
    type: "unique-value",
    field: "PROJECT",
    legendOptions: { title: "Цооногийн зам" },
    defaultLabel: OTHER.label,
    defaultSymbol: { type: "simple-line", color: [...OTHER.color, 0.9], width },
    uniqueValueInfos: PROJECTS.map(({ code, label, color }) => ({
      value: code,
      label,
      symbol: { type: "simple-line", color: [...color, 0.95], width },
    })),
  };
}

/** SQL clause for the chosen areas (codes may include OTHER). */
export function projectClause(selected: Set<string>) {
  const all = [...PROJECTS.map((p) => p.code), OTHER.code];
  if (all.every((code) => selected.has(code))) return null;
  const main = PROJECTS.map((p) => p.code).filter((code) => selected.has(code));
  const parts = [];
  if (main.length) parts.push(`PROJECT IN (${main.map((c) => `'${c}'`).join(",")})`);
  if (selected.has(OTHER.code)) {
    parts.push(`(PROJECT IS NULL OR PROJECT NOT IN (${PROJECTS.map((p) => `'${p.code}'`).join(",")}))`);
  }
  return parts.length ? `(${parts.join(" OR ")})` : "1=0";
}
