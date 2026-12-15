import type { FeatureLayerProperties } from "@arcgis/core/layers/FeatureLayer";
import type { FieldInfoProperties } from "@arcgis/core/popup/FieldInfo";
import type Ground from "@arcgis/core/Ground";
import type Polygon from "@arcgis/core/geometry/Polygon";
import SpatialReference from "@arcgis/core/geometry/SpatialReference";
import type { Station } from "./desurvey";
import FeatureLayer from "@arcgis/core/layers/FeatureLayer";
import Polyline from "@arcgis/core/geometry/Polyline";
import Point from "@arcgis/core/geometry/Point";
import Graphic from "@arcgis/core/Graphic";
import Extent from "@arcgis/core/geometry/Extent";
import TimeExtent from "@arcgis/core/time/TimeExtent";
import * as projectOperator from "@arcgis/core/geometry/operators/projectOperator";
import * as reactiveUtils from "@arcgis/core/core/reactiveUtils";
import { desurveyHole, pathBetween, positionAt } from "./desurvey";
import { mark } from "./perfMark";
import { cached } from "./cache";
import { utmToMercator } from "./utm";
import { PROJECTS, OTHER, traceRenderer, projectClause } from "./projects";

export type HoleAttributes = {
  HOLEID: string;
  PROJECT: string;
  HOLE_TYPE: string;
  HOLE_STATUS: string;
  DEPTH: number;
  RL: number;
  STARTDATE: number | null;
  ENDDATE: number | null;
};
type SurveyRow = { HOLEID: string; DEPTH: number; AZIMUTH: number; DIP: number };
type RockRow = { SITE_ID: string; DEPTH_FROM: number; DEPTH_TO: number; LITH: string; REMARKS: string };
type AssayRow = {
  HOLEID: string; FROM_: number; TO_: number;
  Cu_PERCENT: number | null; Cu_I_PERCENT: number | null; Mo_PERCENT: number | null; CuO_PERCENT?: number | null;
};
type Interval = { HOLEID: string; FROM: number; TO: number };
type Hole = {
  attributes: HoleAttributes;
  stations: Station[];
  surveyed: boolean;
  surfaceMd: number;
  viewXY?: [number, number] | null;
};
type Holes = Map<string, Hole>;
type QueryOptions = { where?: string; outFields: string[]; pageSize?: number; concurrency?: number };
type FilterOptions = {
  projects: Set<string> | null;
  polygon: Polygon | null;
  labelPolygon: Polygon | null;
  years: number[] | null;
  cuTest: ((value: number) => boolean) | null;
  lithTest: ((value: string) => boolean) | null;
  assayWhere: string | null;
  lithWhere: string | null;
};

export type Drill = ReturnType<typeof createDrillholeLayers>;
export type Collar = Awaited<ReturnType<Drill["getCollars"]>>[number];
export type HoleDetails = Awaited<ReturnType<Drill["getHoleDetails"]>>;
export type FilterStats = Awaited<ReturnType<Drill["applyFilter"]>>;

// Drillhole database tables (from the "Collar" web map, update_data service)
const DRILL_DB = "https://services7.arcgis.com/iErGCwr6emXIFjPR/arcgis/rest/services/update_data/FeatureServer";
const SURVEY_URL = `${DRILL_DB}/7`;
const LITHOLOGY_URL = `${DRILL_DB}/6`;
const ASSAY_COMP_URL = `${DRILL_DB}/5`;

const UTM = { wkid: 32648 };
const VIEW_SR = { wkid: 3857 };
// Collars outside this box have bad coordinates in the source data.
const PROJECT_AREA = new Extent({ xmin: 103.5, ymin: 48.5, xmax: 105, ymax: 49.5, spatialReference: { wkid: 4326 } });

/* ------------------------------------------------------------------ */
/* Data loading                                                        */
/* ------------------------------------------------------------------ */

/** All rows of a table or layer, fetched in parallel pages. */
async function fetchAllRows<T>(url: string, { where = "1=1", outFields, pageSize = 2000, concurrency = 12 }: QueryOptions) {
  const query = (params: Record<string, string>) =>
    fetch(`${url}/query?${new URLSearchParams({ where, f: "json", ...params })}`).then(async (response) => {
      const json = await response.json();
      if (json.error) throw new Error(`${url}: ${json.error.message}`);
      return json;
    });

  const { count } = await query({ returnCountOnly: "true" });
  const offsets = [];
  for (let offset = 0; offset < count; offset += pageSize) offsets.push(offset);

  const rows: T[] = [];
  for (let i = 0; i < offsets.length; i += concurrency) {
    const pages = await Promise.all(
      offsets.slice(i, i + concurrency).map((offset) =>
        query({
          outFields: outFields.join(","),
          returnGeometry: "false",
          orderByFields: "ObjectID",
          resultOffset: String(offset),
          resultRecordCount: String(pageSize),
        }),
      ),
    );
    for (const page of pages) for (const f of page.features) rows.push(f.attributes);
  }
  return rows;
}

function groupBy<T, K extends keyof T>(rows: T[], key: K) {
  const groups = new Map<T[K], T[]>();
  for (const row of rows) {
    const id = row[key];
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)!.push(row);
  }
  return groups;
}

async function queryCollars(collars: FeatureLayer) {
  await collars.load();
  const pageSize = collars.capabilities?.query?.maxRecordCount ?? 2000;
  const features: { attributes: HoleAttributes; x: number; y: number }[] = [];
  for (let start = 0; ; start += pageSize) {
    const { features: page, exceededTransferLimit } = await collars.queryFeatures({
      where: "DEPTH > 0 AND RL IS NOT NULL",
      geometry: PROJECT_AREA,
      outFields: ["HOLEID", "PROJECT", "HOLE_TYPE", "HOLE_STATUS", "DEPTH", "RL", "STARTDATE", "ENDDATE"],
      returnGeometry: true,
      outSpatialReference: UTM,
      orderByFields: ["OBJECTID"],
      start,
      num: pageSize,
    });
    for (const f of page) {
      const point = f.geometry as Point;
      features.push({ attributes: f.attributes as HoleAttributes, x: point.x, y: point.y });
    }
    if (!exceededTransferLimit || page.length === 0) break;
  }
  return features;
}

/* ------------------------------------------------------------------ */
/* Geometry                                                            */
/* ------------------------------------------------------------------ */

const toMercatorPath = (path: number[][]) =>
  path.map(([x, y, z]) => {
    const [mx, my] = utmToMercator(x, y);
    return [mx, my, z];
  });

/** UTM paths -> polylines in the view's spatial reference. */
async function toViewPolylines(pathsList: number[][][]) {
  return pathsList.map((path) => (path.length ? new Polyline({ hasZ: true, paths: [toMercatorPath(path)], spatialReference: VIEW_SR }) : null));
}

/** UTM [x, y, z] positions -> points in the view's spatial reference. */
async function toViewPoints(positions: number[][]) {
  return positions.map(([x, y, z]) => {
    const [mx, my] = utmToMercator(x, y);
    return new Point({ x: mx, y: my, z, spatialReference: VIEW_SR });
  });
}

// With ?debug: check the formula against the geometry engine once.
if (new URLSearchParams(location.search).has("debug")) {
  projectOperator.projectLoad().then(() => {
    const p = projectOperator.projectExecute(new Point({ x: 551234, y: 5432100, spatialReference: UTM }), new SpatialReference(VIEW_SR)) as Point;
    const [mx, my] = utmToMercator(551234, 5432100);
    console.log(`[mark] utm check dx ${(mx - p.x).toFixed(4)} dy ${(my - p.y).toFixed(4)}`);
  });
}

/**
 * Measured depth where each hole passes below today's terrain. Holes drilled
 * before the pit was mined were collared on the original surface, so their
 * upper part (up to ~300 m) is now open air.
 */
async function findSurfaceDepths(holes: Holes, ground: Ground) {
  const list = [...holes.values()];
  const projected = await toViewPolylines(list.map((h) => h.stations.map((s) => [s.x, s.y, s.z])));
  const paths = projected.map((p) => p?.paths[0].map(([x, y]) => [x, y]) ?? []);
  // One request for every survey station of every hole.
  const { geometry } = await ground.queryElevation(
    new Polyline({ paths: paths.filter((p) => p.length), spatialReference: VIEW_SR }),
  );
  let k = 0;
  list.forEach((hole, i) => {
    if (!paths[i].length) return;
    hole.surfaceMd = surfaceDepth(hole.stations, (geometry as Polyline).paths[k++].map((v) => v[2]));
  });
}

function surfaceDepth(stations: Station[], groundZ: number[]) {
  let prev = stations[0].z - groundZ[0];
  if (!(prev > 0)) return 0; // collar at or below the surface
  for (let i = 1; i < stations.length; i++) {
    const d = stations[i].z - groundZ[i];
    if (d <= 0) {
      const t = prev / (prev - d);
      return stations[i - 1].md + t * (stations[i].md - stations[i - 1].md);
    }
    prev = d;
  }
  return stations.at(-1)!.md; // whole hole mined out
}

function makeGraphics(polylines: (Point | Polyline | null)[], attributesList: object[]) {
  return polylines
    .map((geometry, i) => (geometry ? new Graphic({ geometry, attributes: { ObjectID: i + 1, ...attributesList[i] } }) : null))
    .filter((item) => item !== null);
}

/* ------------------------------------------------------------------ */
/* Layers                                                              */
/* ------------------------------------------------------------------ */

function clientLayer({ title, fields = [], renderer, popupTemplate, visible = true, ...rest }: FeatureLayerProperties) {
  return new FeatureLayer({
    title,
    source: [],
    fields: [{ name: "ObjectID", type: "oid" }, ...fields],
    objectIdField: "ObjectID",
    geometryType: "polyline",
    hasZ: true,
    spatialReference: VIEW_SR,
    elevationInfo: { mode: "absolute-height" },
    outFields: ["*"],
    renderer,
    popupTemplate,
    visible,
    ...rest,
  });
}

const fieldList = (fieldInfos: FieldInfoProperties[]) => [{ type: "fields" as const, fieldInfos }];
const num = (places: number) => ({ places, digitSeparator: true });

export const LITH_COLORS: Record<string, number[]> = {
  GDIR: [214, 96, 77], // granodiorite
  BGDP: [244, 165, 130],
  ANDS: [116, 173, 209], // andesite
  DIOR: [69, 117, 180], // diorite
  METS: [153, 112, 171], // metasediments
  FLTZ: [40, 40, 40], // fault zone
  SAPT: [191, 129, 45], // saprolite
  GDPO: [253, 219, 199],
  PLPO: [178, 223, 138],
  UNKN: [150, 150, 150],
  QPLD: [255, 255, 153],
  RHYL: [231, 41, 138], // rhyolite
  DAPD: [102, 194, 165],
  GRAN: [252, 141, 98], // granite
  BPLD: [141, 160, 203],
  MONZ: [166, 216, 84], // monzonite
  GRSP: [229, 196, 148],
  SYEN: [255, 217, 47], // syenite
  BRXX: [128, 0, 38], // breccia
  DACT: [179, 222, 105], // dacite
};

// Depth ticks along the holes (measured depth from the collar)
const TICK_INTERVAL = 50;
const TICK_ICON =
  "data:image/svg+xml;base64," +
  btoa("<svg xmlns='http://www.w3.org/2000/svg' width='16' height='3'><rect width='16' height='3' fill='#e8ecef'/></svg>");

const labelSymbol = (size: number, color = [255, 255, 255], weight: "normal" | "bold" = "normal") => ({
  type: "label-3d" as const,
  symbolLayers: [
    { type: "text" as const, material: { color }, halo: { color: [0, 0, 0, 0.8], size: 1 }, size, font: { weight } },
  ],
});

// Blue -> cyan -> yellow -> red, as in Esri's drillhole sample scene
export const CU_CLASSES = [
  { min: 0, max: 0.1, color: [88, 19, 252], label: "< 0.1 %" },
  { min: 0.1, max: 0.2, color: [79, 200, 254], label: "0.1 – 0.2 %" },
  { min: 0.2, max: 0.4, color: [180, 254, 164], label: "0.2 – 0.4 %" },
  { min: 0.4, max: 0.7, color: [252, 212, 25], label: "0.4 – 0.7 %" },
  { min: 0.7, max: 100, color: [255, 43, 24], label: "≥ 0.7 %" },
];
// Higher grade = thicker line, so ore zones stand out from a distance.
const CU_WIDTH = {
  type: "size" as const,
  field: "CU",
  legendOptions: { showLegend: false },
  stops: [
    { value: 0, size: 2 },
    { value: 0.2, size: 3 },
    { value: 0.4, size: 5 },
    { value: 1, size: 9 },
  ],
};

/**
 * Builds the drillhole layers: surveyed traces now, lithology and Cu
 * intervals when first switched on (they are large).
 */
export function createDrillholeLayers(collars: FeatureLayer, ground: Ground) {
  const holeFields: FeatureLayerProperties["fields"] = [
    { name: "HOLEID", alias: "Цооног", type: "string" },
    { name: "PROJECT", alias: "Төсөл", type: "string" },
    { name: "HOLE_STATUS", alias: "Төлөв", type: "string" },
    { name: "DEPTH", alias: "Гүн (м)", type: "double" },
    { name: "RL", alias: "Амсрын өндөр (м)", type: "double" },
    { name: "MINED", alias: "Олборлогдсон (м)", type: "double" },
    { name: "SURVEYED", alias: "Survey-тэй", type: "string" },
    { name: "STARTDATE", alias: "Эхэлсэн", type: "date" },
  ];
  const holePopup = {
    title: "{HOLEID}",
    content: fieldList([
      { fieldName: "PROJECT", label: "Төсөл" },
      { fieldName: "HOLE_STATUS", label: "Төлөв" },
      { fieldName: "DEPTH", label: "Гүн (м)", format: num(1) },
      { fieldName: "RL", label: "Амсрын өндөр (м)", format: num(1) },
      { fieldName: "MINED", label: "Олборлогдсон хэсэг (м)", format: num(1) },
      { fieldName: "SURVEYED", label: "Survey-тэй эсэх" },
      { fieldName: "STARTDATE", label: "Эхэлсэн", format: { dateFormat: "short-date" } },
    ]),
  };

  // Below today's surface
  const traces = clientLayer({
    title: "Цооногийн зам",
    fields: holeFields,
    timeInfo: { startField: "STARTDATE" },
    // Coloured by area, as in the Collar web map
    renderer: traceRenderer(1),
    popupTemplate: holePopup,
  });

  // Above today's surface: drilled from the pre-mining surface, since mined out
  const minedOut = clientLayer({
    title: "Олборлогдсон хэсэг (одоогийн гадаргаас дээш)",
    visible: false,
    fields: holeFields,
    timeInfo: { startField: "STARTDATE" },
    renderer: {
      type: "simple",
      symbol: { type: "simple-line", color: [180, 180, 180, 0.35], width: 1 },
    },
    popupTemplate: holePopup,
  });

  // Hole name at the top of the trace (where it enters today's surface)
  const names = clientLayer({
    title: "Цооногийн нэр",
    visible: false,
    geometryType: "point",
    fields: [
      { name: "HOLEID", alias: "Цооног", type: "string" },
      { name: "PROJECT", alias: "Төсөл", type: "string" },
      { name: "STARTDATE", alias: "Эхэлсэн", type: "date" },
    ],
    timeInfo: { startField: "STARTDATE" },
    minScale: 40000,
    popupEnabled: false,
    // Drawn on today's terrain (not at the computed collar height), lifted
    // with a leader line: the ground never covers the names.
    elevationInfo: { mode: "relative-to-ground", featureExpressionInfo: { expression: "0" } },
    renderer: {
      type: "simple",
      symbol: {
        type: "point-3d",
        symbolLayers: [{ type: "icon", resource: { primitive: "circle" }, size: 5, material: { color: [255, 255, 255] }, outline: { color: [0, 0, 0, 0.6], size: 1 } }],
        verticalOffset: { screenLength: 28, maxWorldLength: 250, minWorldLength: 8 },
        callout: { type: "line", size: 1, color: [255, 255, 255, 0.85], border: { color: [0, 0, 0, 0.4] } },
      },
    },
    labelingInfo: [
      {
        labelExpressionInfo: { expression: "$feature.HOLEID" },
        labelPlacement: "above-center",
        symbol: labelSymbol(12, [255, 255, 255], "bold"),
      },
    ],
  });

  // Depth ticks with the measured depth (m)
  const ticks = clientLayer({
    title: `Гүний тэмдэг (${TICK_INTERVAL} м тутам)`,
    visible: false,
    geometryType: "point",
    fields: [
      { name: "HOLEID", alias: "Цооног", type: "string" },
      { name: "DEPTH", alias: "Гүн (м)", type: "double" },
      { name: "PROJECT", alias: "Төсөл", type: "string" },
      { name: "STARTDATE", alias: "Эхэлсэн", type: "date" },
    ],
    timeInfo: { startField: "STARTDATE" },
    minScale: 20000,
    popupTemplate: { title: "{HOLEID}: {DEPTH} м" },
    renderer: {
      type: "simple",
      symbol: {
        type: "point-3d",
        symbolLayers: [
          { type: "icon", resource: { href: TICK_ICON }, size: 10, anchor: "relative", anchorPosition: { x: -0.5, y: 0 } },
        ],
      },
    },
    labelingInfo: [
      {
        labelExpressionInfo: { expression: "Text($feature.DEPTH, '#')" },
        labelPlacement: "center-right",
        symbol: labelSymbol(7, [200, 206, 212]),
      },
    ],
  });

  const lithology = clientLayer({
    title: "Литологи",
    visible: false,
    fields: [
      { name: "HOLEID", alias: "Цооног", type: "string" },
      { name: "PROJECT", alias: "Төсөл", type: "string" },
      { name: "FROM", alias: "Хаанаас (м)", type: "double" },
      { name: "TO", alias: "Хүртэл (м)", type: "double" },
      { name: "LITH", alias: "Чулуулаг", type: "string" },
      { name: "REMARKS", alias: "Тайлбар", type: "string" },
    ],
    renderer: {
      type: "unique-value",
      field: "LITH",
      defaultSymbol: { type: "simple-line", color: [120, 120, 120], width: 2.5 },
      defaultLabel: "Бусад",
      uniqueValueInfos: Object.entries(LITH_COLORS).map(([value, color]) => ({
        value,
        label: value,
        symbol: { type: "simple-line", color, width: 2.5 },
      })),
    },
    popupTemplate: {
      title: "{HOLEID}: {LITH}",
      content: fieldList([
        { fieldName: "FROM", label: "Хаанаас (м)", format: num(1) },
        { fieldName: "TO", label: "Хүртэл (м)", format: num(1) },
        { fieldName: "LITH", label: "Чулуулгийн код" },
        { fieldName: "REMARKS", label: "Тайлбар" },
      ]),
    },
  });

  const assays = clientLayer({
    title: "Cu агуулга (composite)",
    fields: [
      { name: "HOLEID", alias: "Цооног", type: "string" },
      { name: "PROJECT", alias: "Төсөл", type: "string" },
      { name: "FROM", alias: "Хаанаас (м)", type: "double" },
      { name: "TO", alias: "Хүртэл (м)", type: "double" },
      { name: "CU", alias: "Cu (%)", type: "double" },
      { name: "MO", alias: "Mo (%)", type: "double" },
      { name: "CUO", alias: "CuO (%)", type: "double" },
    ],
    renderer: {
      type: "class-breaks",
      field: "CU",
      legendOptions: { title: "Cu (%)" },
      visualVariables: [CU_WIDTH],
      classBreakInfos: CU_CLASSES.map(({ min, max, color, label }) => ({
        minValue: min,
        maxValue: max,
        label,
        symbol: { type: "simple-line", color, width: 3 },
      })),
    },
    popupTemplate: {
      title: "{HOLEID}: Cu {CU}%",
      content: fieldList([
        { fieldName: "FROM", label: "Хаанаас (м)", format: num(1) },
        { fieldName: "TO", label: "Хүртэл (м)", format: num(1) },
        { fieldName: "CU", label: "Cu (%)", format: num(3) },
        { fieldName: "MO", label: "Mo (%)", format: num(4) },
        { fieldName: "CUO", label: "CuO (%)", format: num(3) },
      ]),
    },
  });

  // Desurveyed stations per hole, shared by all three layers.
  const holesReady = (async () => {
    const [collarFeatures, surveys] = await Promise.all([
      cached("collars", () => queryCollars(collars)),
      cached("surveys", () => fetchAllRows<SurveyRow>(SURVEY_URL, { outFields: ["HOLEID", "DEPTH", "AZIMUTH", "DIP"] })),
    ]);
    mark("collars+surveys fetched");
    const surveysByHole = groupBy(surveys, "HOLEID");
    const holes = new Map<string, Hole>();
    for (const feature of collarFeatures) {
      const a = feature.attributes;
      const holeSurveys = (surveysByHole.get(a.HOLEID) ?? []).map((s) => ({
        depth: s.DEPTH,
        azimuth: s.AZIMUTH,
        dip: s.DIP,
      }));
      const stations = desurveyHole(
        { x: feature.x, y: feature.y, z: a.RL, depth: a.DEPTH },
        holeSurveys,
      );
      holes.set(a.HOLEID, { attributes: a, stations, surveyed: holeSurveys.length > 0, surfaceMd: 0 });
    }
    // Collar position in the view's coordinates, for the polygon filter
    const list = [...holes.values()];
    const collarPoints = await toViewPoints(list.map(({ stations: [c] }) => [c.x, c.y, c.z]));
    list.forEach((hole, i) => (hole.viewXY = collarPoints[i] ? [collarPoints[i].x, collarPoints[i].y] : null));

    mark("desurveyed");
    try {
      await ground.load();
      await findSurfaceDepths(holes, ground);
      mark("surface depths");
    } catch (error) {
      // Without terrain, draw whole holes from the collar.
      console.error("Газрын гадаргын өндөр авч чадсангүй", error);
    }
    return holes;
  })();

  // Traces: one line per hole, split where it passes below today's surface.
  holesReady
    .then(async (holes) => {
      const below = [];
      const above = [];
      for (const { attributes: a, stations, surveyed, surfaceMd } of holes.values()) {
        const end = stations.at(-1)!.md;
        const attributes = {
          HOLEID: a.HOLEID,
          PROJECT: a.PROJECT,
          HOLE_STATUS: a.HOLE_STATUS,
          DEPTH: a.DEPTH,
          RL: a.RL,
          MINED: Math.round(surfaceMd * 10) / 10,
          SURVEYED: surveyed ? "Тийм" : "Үгүй (босоо гэж үзсэн)",
          STARTDATE: a.STARTDATE,
        };
        if (surfaceMd < end) below.push({ path: pathBetween(stations, surfaceMd, end), attributes });
        if (surfaceMd > 0) above.push({ path: pathBetween(stations, 0, surfaceMd), attributes });
      }
      const add = async (layer: FeatureLayer, items: { path: number[][]; attributes: object }[]) => {
        const polylines = await toViewPolylines(items.map((item) => item.path));
        await layer.applyEdits({ addFeatures: makeGraphics(polylines, items.map((item) => item.attributes)) });
      };
      await Promise.all([add(traces, below), add(minedOut, above)]);
      mark("traces + labels added");
    })
    .catch((error) => console.error("Цооногийн зам үүсгэж чадсангүй", error));

  // Hole names and depth ticks (~30 000 points): built the first time
  // either layer is switched on.
  let labelsBuilt: Promise<void> | null = null;
  const buildLabels = () => (labelsBuilt ??= holesReady.then(addLabelPoints).catch((error) => console.error("Нэр, гүний тэмдэг", error)));
  reactiveUtils.when(() => names.visible || ticks.visible, buildLabels, { once: true, initial: true });

  // Hole names and depth ticks, on the part below today's surface.
  async function addLabelPoints(holes: Holes) {
    const nameItems = [];
    const tickItems = [];
    for (const { attributes: a, stations, surfaceMd } of holes.values()) {
      const end = stations.at(-1)!.md;
      if (surfaceMd >= end) continue;
      const top = positionAt(stations, surfaceMd);
      nameItems.push({ position: [top.x, top.y, top.z], attributes: { HOLEID: a.HOLEID, PROJECT: a.PROJECT, STARTDATE: a.STARTDATE } });
      const first = Math.max(TICK_INTERVAL, Math.ceil(surfaceMd / TICK_INTERVAL) * TICK_INTERVAL);
      for (let md = first; md <= end; md += TICK_INTERVAL) {
        const p = positionAt(stations, md);
        tickItems.push({
          position: [p.x, p.y, p.z],
          attributes: { HOLEID: a.HOLEID, DEPTH: md, PROJECT: a.PROJECT, STARTDATE: a.STARTDATE },
        });
      }
    }
    const add = async (layer: FeatureLayer, items: { position: number[]; attributes: object }[]) => {
      const points = await toViewPoints(items.map((item) => item.position));
      await layer.applyEdits({ addFeatures: makeGraphics(points, items.map((item) => item.attributes)) });
    };
    await Promise.all([add(names, nameItems), add(ticks, tickItems)]);
  }

  // Intervals along the traces (below today's surface only), loaded the
  // first time the layer is shown.
  async function loadIntervals<T>(layer: FeatureLayer, rowsPromise: Promise<T[]>, toInterval: (row: T) => Interval | null) {
    const [holes, rows] = await Promise.all([holesReady, rowsPromise]);
    const intervals = [];
    const paths = [];
    for (const r of rows.map(toInterval)) {
      const hole = r && holes.get(r.HOLEID);
      if (!r || !hole) continue;
      const from = Math.max(r.FROM, hole.surfaceMd);
      if (!(r.TO > from)) continue;
      intervals.push({ ...r, PROJECT: hole.attributes.PROJECT });
      paths.push(pathBetween(hole.stations, from, r.TO));
    }
    const polylines = await toViewPolylines(paths);
    await layer.applyEdits({ addFeatures: makeGraphics(polylines, intervals) });
    mark("intervals added: " + layer.title);
  }

  // Resolves when the layer is (or becomes) visible.
  const whenShown = (layer: FeatureLayer) => (layer.visible ? Promise.resolve() : reactiveUtils.once(() => layer.visible));

  const toNumber = (value: unknown) => {
    const n = typeof value === "number" ? value : Number.parseFloat(String(value));
    return Number.isFinite(n) ? n : null;
  };

  whenShown(lithology)
    .then(() =>
      loadIntervals(
        lithology,
        getLithRows(),
        (r) => ({ HOLEID: r.SITE_ID, FROM: r.DEPTH_FROM, TO: r.DEPTH_TO, LITH: r.LITH, REMARKS: r.REMARKS }),
      ),
    )
    .catch((error) => console.error("Литологи ачаалж чадсангүй", error));

  // Lithology rows: shared by the interval layer and the rock filter.
  let lithRows: Promise<RockRow[]> | null = null;
  const getLithRows = () =>
    (lithRows ??= cached("lithology", () =>
      fetchAllRows<RockRow>(LITHOLOGY_URL, { outFields: ["SITE_ID", "DEPTH_FROM", "DEPTH_TO", "LITH", "REMARKS"] }),
    ));

  // Cu composites: shared by the interval layer and the grade shells.
  let assayRows: Promise<AssayRow[]> | null = null;
  const getAssayRows = () =>
    (assayRows ??= cached("assays", () =>
      fetchAllRows<AssayRow>(ASSAY_COMP_URL, {
        outFields: ["HOLEID", "FROM_", "TO_", "Cu_PERCENT", "Cu_I_PERCENT", "Mo_PERCENT", "CuO_PERCENT"],
      }),
    ));
  const toAssay = (r: AssayRow) => {
    const cu = toNumber(r.Cu_PERCENT) ?? toNumber(r.Cu_I_PERCENT);
    if (cu === null) return null;
    return { HOLEID: r.HOLEID, FROM: r.FROM_, TO: r.TO_, CU: cu, MO: toNumber(r.Mo_PERCENT), CUO: toNumber(r.CuO_PERCENT) };
  };

  whenShown(assays)
    .then(() => loadIntervals(assays, getAssayRows(), toAssay))
    .catch((error) => console.error("Cu агуулга ачаалж чадсангүй", error));

  /**
   * Cu samples as 3D points (UTM): the middle of each composite, below
   * today's surface. Input for the grade shells.
   */
  /** Collars (UTM) with their RL and how much of the hole is mined out. */
  async function getCollars() {
    const holes = await holesReady;
    return [...holes.values()].map(({ stations: [c], surfaceMd, attributes }) => ({
      x: c.x,
      y: c.y,
      rl: c.z,
      surfaceMd,
      project: attributes.PROJECT,
      holeId: attributes.HOLEID,
      year: attributes.STARTDATE ? new Date(attributes.STARTDATE).getFullYear() : null,
    }));
  }

  async function getCollarPoint(holeId: string) {
    const hole = (await holesReady).get(holeId);
    if (!hole?.viewXY) return null;
    const [x, y] = hole.viewXY;
    return new Point({ x, y, z: hole.stations[0].z, spatialReference: VIEW_SR });
  }

  async function getAssaySamples() {
    const [holes, rows] = await Promise.all([holesReady, getAssayRows()]);
    const samples = [];
    for (const r of rows.map(toAssay)) {
      const hole = r && holes.get(r.HOLEID);
      if (!r || !hole) continue;
      const from = Math.max(toNumber(r.FROM) ?? 0, hole.surfaceMd);
      const to = toNumber(r.TO) ?? 0;
      if (!(to > from)) continue;
      const p = positionAt(hole.stations, (from + to) / 2);
      samples.push({ holeId: r.HOLEID, x: p.x, y: p.y, z: p.z, cu: r.CU, length: to - from, project: hole.attributes.PROJECT });
    }
    return samples;
  }

  /* ---------------------------------------------------------------- */
  /* Filter: by area (PROJECT) and/or a polygon drawn on the map        */
  /* ---------------------------------------------------------------- */

  const filtered = [traces, minedOut, names, ticks, lithology, assays, collars];
  const areaOf = (code: string) => (PROJECTS.some((p) => p.code === code) ? code : OTHER.code);

  /**
   * @param projects Set of area codes to show (OTHER for the rest), or null for all
   * @param polygon  Polygon in the view's spatial reference, or null
   * @returns number of holes left
   */
  async function applyFilter({
    projects, polygon, years, cuTest, lithTest, assayWhere, lithWhere, labelPolygon,
  }: FilterOptions) {
    const holes = await holesReady;
    let matching = [...holes.values()];
    const clauses = [];
    const areas = projects && projectClause(projects);
    if (areas && projects) {
      clauses.push(areas);
      matching = matching.filter((h) => projects.has(areaOf(h.attributes.PROJECT)));
    }
    if (years) {
      matching = matching.filter((h) => {
        const y = h.attributes.STARTDATE ? new Date(h.attributes.STARTDATE).getFullYear() : null;
        return y !== null && y >= years[0] && y <= years[1];
      });
    }
    if (polygon) matching = matching.filter((h) => h.viewXY && polygonContains(polygon, h.viewXY));
    // Cu / rock: holes with at least one matching interval below today's ground
    const withInterval = async <T, V>(
      rowsPromise: Promise<T[]>,
      toRow: (row: T) => { HOLEID: string; TO: number; value: V } | null,
      test: (value: V) => boolean,
    ) => {
      const ok = new Set<string>();
      for (const r of (await rowsPromise).map(toRow)) {
        const hole = r && holes.get(r.HOLEID);
        if (r && hole && r.TO > hole.surfaceMd && test(r.value)) ok.add(r.HOLEID);
      }
      matching = matching.filter((h) => ok.has(h.attributes.HOLEID));
    };
    if (cuTest) await withInterval(getAssayRows(), (row) => {
      const r = toAssay(row);
      return r && { HOLEID: r.HOLEID, TO: toNumber(r.TO) ?? 0, value: r.CU };
    }, cuTest);
    if (lithTest) await withInterval(getLithRows(), (r) => ({ HOLEID: r.SITE_ID, TO: toNumber(r.DEPTH_TO) ?? 0, value: r.LITH }), lithTest);
    if (polygon || years || cuTest || lithTest) {
      clauses.push(matching.length ? `HOLEID IN (${matching.map((h) => sqlString(h.attributes.HOLEID)).join(",")})` : "1=0");
    }
    const where = clauses.length ? clauses.join(" AND ") : null;
    // Names and depth numbers: only for the holes of the cut area
    let labelled = matching;
    let labelClause = null;
    if (labelPolygon) {
      labelled = matching.filter((h) => h.viewXY && polygonContains(labelPolygon, h.viewXY));
      labelClause = labelled.length ? `HOLEID IN (${labelled.map((h) => sqlString(h.attributes.HOLEID)).join(",")})` : "1=0";
    }
    const and = (...parts: (string | null)[]) => parts.filter(Boolean).join(" AND ") || null;
    for (const layer of filtered) {
      const extra =
        layer === assays ? assayWhere : layer === lithology ? lithWhere : layer === names || layer === ticks ? labelClause : null;
      layer.definitionExpression = and(where, extra);
    }
    const depthOf = (list: Hole[]) => list.reduce((sum, h) => sum + (h.stations.at(-1)?.md ?? 0), 0);
    const byArea: Record<string, number> = {};
    for (const h of matching) byArea[areaOf(h.attributes.PROJECT)] = (byArea[areaOf(h.attributes.PROJECT)] ?? 0) + 1;
    return {
      total: holes.size,
      byArea,
      minedOut: matching.filter((h) => h.surfaceMd > 5).length,
      count: matching.length,
      depth: depthOf(matching),
      labelCount: labelled.length,
      labelDepth: depthOf(labelled),
    };
  }

  /* ---------------------------------------------------------------- */
  /* One hole: attributes, lithology and assays (for the details card)  */
  /* ---------------------------------------------------------------- */

  async function getHoleDetails(holeId: string) {
    const holes = await holesReady;
    const where = (field: string) => `${field} = ${sqlString(holeId)}`;
    const [lith, comp] = await Promise.all([
      fetchAllRows<RockRow>(LITHOLOGY_URL, { where: where("SITE_ID"), outFields: ["DEPTH_FROM", "DEPTH_TO", "LITH", "REMARKS"] }),
      fetchAllRows<AssayRow>(ASSAY_COMP_URL, { where: where("HOLEID"), outFields: ["FROM_", "TO_", "Cu_PERCENT", "Cu_I_PERCENT", "Mo_PERCENT"] }),
    ]);
    return {
      hole: holes.get(holeId) ?? null,
      lithology: lith
        .map((r) => ({ from: toNumber(r.DEPTH_FROM), to: toNumber(r.DEPTH_TO), lith: r.LITH, remarks: r.REMARKS }))
        .filter((r): r is typeof r & { from: number; to: number } => r.from !== null && r.to !== null && r.to > r.from)
        .sort((a, b) => a.from - b.from),
      assays: comp
        .map((r) => ({
          from: toNumber(r.FROM_),
          to: toNumber(r.TO_),
          cu: toNumber(r.Cu_PERCENT) ?? toNumber(r.Cu_I_PERCENT),
          mo: toNumber(r.Mo_PERCENT),
        }))
        .filter((r): r is typeof r & { from: number; to: number; cu: number } => r.from !== null && r.to !== null && r.to > r.from && r.cu !== null)
        .sort((a, b) => a.from - b.from),
    };
  }

  return { traces, minedOut, names, ticks, lithology, assays, applyFilter, getHoleDetails, getAssaySamples, getCollars, getCollarPoint };
}

const sqlString = (value: string) => `'${String(value).replace(/'/g, "''")}'`;

/** Even-odd point-in-polygon test on all rings. */
function polygonContains(polygon: Polygon, [x, y]: number[]) {
  let inside = false;
  for (const ring of polygon.rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/** Drilling start dates, for the time slider. */
export async function getDrillingTimeExtent(collars: FeatureLayer) {
  await collars.load();
  const { features } = await collars.queryFeatures({
    where: "STARTDATE IS NOT NULL",
    outStatistics: [
      { statisticType: "min", onStatisticField: "STARTDATE", outStatisticFieldName: "first" },
      { statisticType: "max", onStatisticField: "STARTDATE", outStatisticFieldName: "last" },
    ],
  });
  const { first, last } = features[0].attributes;
  const start = new Date(new Date(first).getFullYear(), 0, 1);
  const end = new Date(new Date(last).getFullYear() + 1, 0, 1);
  return new TimeExtent({ start, end });
}
