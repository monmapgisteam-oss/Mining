/**
 * Selection details on both sides of the map (replaces the ArcGIS popup):
 *  - right column: hole summary, attributes, lithology and Cu intervals;
 *  - left column (under the legend): the hole's strip log;
 *  - hover: a small card next to the cursor with the basics.
 * Other layers get their attribute table in the right column.
 */

import Camera from "@arcgis/core/Camera";
import type ArcGISMap from "@arcgis/core/Map";
import type FeatureLayer from "@arcgis/core/layers/FeatureLayer";
import type Layer from "@arcgis/core/layers/Layer";
import type { GraphicProperties } from "@arcgis/core/Graphic";
import type { Drill, HoleAttributes, HoleDetails } from "./drillholes";
import type { GeologyModel, GradePoint } from "./gradeShell";
import type { Station } from "./desurvey";
import type { DepthHandler } from "./HoleLog";
import { byId, type MapElement, type MapView } from "./dom";
import GraphicsLayer from "@arcgis/core/layers/GraphicsLayer";
import Graphic from "@arcgis/core/Graphic";
import * as reactiveUtils from "@arcgis/core/core/reactiveUtils";
import { PROJECTS, OTHER, HOLE_SELECTION_COLOR, projectOf, cssColor } from "./projects";
import { createRef, useEffect, useState } from "react";
import { positionAt } from "./desurvey";
import { LITH_NAMES } from "./lithNames";
import Point from "@arcgis/core/geometry/Point";
import Polyline from "@arcgis/core/geometry/Polyline";
import { isDrawing } from "./tools";
import { cancelFx, drillDown, fadeTo, flyToHole, ping, reducedMotion } from "./holeFx";
import { utmToMercator } from "./utm";
import { filterState, filtersActive, onFilterChange } from "./filters";
import { ORE_DENSITY, SHELLS, shellTitle } from "./gradeShell";
import { GradeCurve } from "./gradeCurve";
import { cuColor, depthLabel, fmt, summarizeHole, year } from "./holeSummary";
import { Dot, Facts, HolePanel, Inspector, LogPanel, ProjectLabel } from "./HolePanels";
import { CollarSurface } from "./CollarSurface";
import { renderInto } from "./ui";

type Selection = NonNullable<Awaited<ReturnType<typeof drawSelection>>>;
type OpacityPair = [Layer | ArcGISMap["ground"], number];
type DepthLink = Pick<HoleDetails, "lithology" | "assays"> & {
  view: MapView;
  stations: Station[];
  merc: Station[];
  logMarker: React.RefObject<DepthHandler | null>;
  source: "log" | "map" | null;
  marker: Graphic[] | null;
};
type BodyAttributes = GradePoint & {
  shellIndex: number;
  bodyNumber: number;
  minDepth: number | null;
  maxDepth: number | null;
  holeIds: string[];
  curve: GradePoint[];
};
type BodyGraphic = Graphic & { uid: string; layer: GraphicsLayer; attributes: BodyAttributes };
type BodyProps = { body: BodyGraphic; geology: GeologyModel; view: HTMLArcgisSceneElement["view"] };

const rightBody = byId("detail-body");
const rightTitle = byId("detail-title");
rightTitle.style.setProperty("--hole-selection-color", HOLE_SELECTION_COLOR);
const collarRing = new Graphic({
  symbol: { type: "simple-marker", size: 22, color: [0, 0, 0, 0], outline: { color: HOLE_SELECTION_COLOR, width: 3 } },
});
const rightSubtitle = byId("detail-subtitle");
const clearButton = byId("detail-clear");
const columnCard = byId("hole-column");
const columnBody = byId("hole-column-body");
const tip = byId("hover-tip");

let highlight: { remove(): void } | null = null;
let requestId = 0;
let clickId = 0;
let selectedBody: Graphic | null = null;
let selectedHoleId: string | null = null;
let selection: Selection | null = null; // graphics of the selected hole
let scrub: DepthLink | null = null; // depth link between the strip log and the 3D hole
let overview: Drill["getCollars"] | null = null;

/* Selected hole: drawn bold in its own layer, the other holes dimmed. */
const DIM_OPACITY = 0.15;
const SELECT_GLOW = [0, 229, 255, 0.6];
let drillLayersRef: FeatureLayer[] = [];
let dimmed: OpacityPair[] | null = null; // [[layer, opacity before]]
let selectionLayer: GraphicsLayer | null = null;

function getSelectionLayer(map: ArcGISMap) {
  if (!selectionLayer) {
    selectionLayer = new GraphicsLayer({ title: "Сонгосон цооног", listMode: "hide", elevationInfo: { mode: "absolute-height" } });
  }
  if (!map.layers.includes(selectionLayer)) map.add(selectionLayer);
  return selectionLayer;
}

// The geology bodies fade less: they stay readable around the hole.
const GEOLOGY_DIM = 0.12;
const GROUND_DIM = 0.18;

/** Fades the other holes, the geology and the ground (once per selection run). */
function dimOthers(map: ArcGISMap) {
  const geology = map.allLayers.find((layer) => layer.type === "group" && !!layer.title?.startsWith("Геологийн загвар"));
  const targets: OpacityPair[] = [
    ...drillLayersRef.map<OpacityPair>((layer) => [layer, DIM_OPACITY]),
    ...(geology ? [[geology, GEOLOGY_DIM] as OpacityPair] : []),
    [map.ground, GROUND_DIM], // see the hole below today's surface
  ];
  if (!dimmed) dimmed = targets.map(([layer]) => [layer, layer.opacity]);
  return fadeTo(targets.map(([layer, opacity]) => [layer, Math.min(dimmed?.find(([l]) => l === layer)?.[1] ?? 1, opacity)]), 400);
}

// The ground slider moved the ground while a hole is selected: keep that
// value when the selection clears instead of the one saved before dimming.
document.addEventListener("ground-opacity", (event) => {
  const entry = dimmed?.find(([layer]) => layer.declaredClass === "esri.Ground");
  if (entry) entry[1] = event.detail;
});

/** Removes the selected hole's graphics (the dimming stays for the next one). */
function clearSelectionGraphics() {
  cancelFx();
  highlight?.remove();
  highlight = null;
  selectedBody = null;
  rightTitle.style.setProperty("--hole-selection-color", HOLE_SELECTION_COLOR);
  selectionLayer?.removeAll();
  selection = null;
  scrub = null;
}

/** Back to no selection: graphics gone, the other layers fade back. */
function clearHighlight(fadeMs = 300) {
  clearSelectionGraphics();
  if (dimmed) fadeTo(dimmed, fadeMs);
  dimmed = null;
  selectedHoleId = null;
}

/**
 * 3D camera that shows the whole hole: aimed at its middle, tilted, far
 * enough back for its length and always above the collar (never underground).
 */
function holeCamera(trace: Polyline, heading: number) {
  const points = trace.paths.flat();
  const zs = points.map((p) => p[2] ?? 0);
  const zTop = Math.max(...zs);
  const length = zTop - Math.min(...zs);
  const [x, y] = points[Math.floor(points.length / 2)];
  const zMid = zTop - length / 2;
  const tilt = 65;
  const distance = length * 1.7 + 250; // metres
  // Web Mercator units are stretched by 1 / cos(latitude)
  const lat = 2 * Math.atan(Math.exp(y / 6378137)) - Math.PI / 2;
  const k = 1 / Math.cos(lat);
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const horizontal = distance * Math.sin(rad(tilt)) * k;
  const z = Math.max(zMid + distance * Math.cos(rad(tilt)), zTop + 120);
  return new Camera({
    position: {
      x: x - horizontal * Math.sin(rad(heading)),
      y: y - horizontal * Math.cos(rad(heading)),
      z,
      spatialReference: trace.spatialReference,
    },
    heading,
    tilt,
  });
}

/**
 * Bold trace, Cu intervals and the name of one hole on top of the dimmed
 * rest. Returns the parts so the caller can animate them.
 */
async function drawSelection(view: MapView, drill: Drill, holeId: string, collarPoint: Promise<Point | null>, id: number) {
  const where = `HOLEID = '${String(holeId).replace(/'/g, "''")}'`;
  const [traces, assays] = await Promise.all([
    drill.traces.queryFeatures({ where, returnGeometry: true, returnZ: true }),
    drill.assays.visible ? drill.assays.queryFeatures({ where, returnGeometry: true, returnZ: true, outFields: ["CU"] }) : { features: [] },
  ]);
  const trace = traces.features[0]?.geometry as Polyline | undefined;
  let top;
  if (trace) {
    const [x, y, z] = trace.paths[0][0];
    top = new Point({ x, y, z, spatialReference: trace.spatialReference });
  } else {
    // Fully mined holes can have a collar without a remaining underground trace.
    top = await collarPoint;
  }
  if (id !== requestId || !top) return null;
  const layer = getSelectionLayer(view.map!);
  const is3d = view.type === "3d";
  // Bright outline: glow, white frame, then the hole (its Cu intervals on top).
  // Cyan glow matches no area or Cu colour, so the selection always stands out.
  const line = (color: number[], width: number): GraphicProperties["symbol"] => ({ type: "simple-line", color, width, cap: "round", join: "round" });
  const role = { role: "trace", HOLE: holeId };
  // 3D: a lit cyan tube (real metres, shaded like a core) with a thin
  // screen line inside it that keeps it visible from far away; the Cu
  // intervals are slightly wider coloured rings around the tube.
  // 2D: stacked lines (dark edge, cyan, white core) - draw order is kept there.
  const tube = (color: number[], width: number): GraphicProperties["symbol"] => ({
    type: "line-3d",
    symbolLayers: [{ type: "path", profile: "circle", width, height: width, cap: "round", join: "round", material: { color } }],
  });
  const lines = [];
  if (trace) {
    const symbols = is3d
      ? [line([0, 229, 255, 1], 3), tube([0, 214, 240], 14)]
      : [line([4, 40, 52, 0.9], 13), line([0, 229, 255, 1], 9), line([255, 255, 255, 1], 3)];
    for (const symbol of symbols) lines.push(new Graphic({ geometry: trace, symbol, attributes: role }));
  }
  const intervals = assays.features.map(
    (f) =>
      new Graphic({
        geometry: f.geometry,
        symbol: is3d ? tube(cuColor(f.attributes.CU), 19) : line(cuColor(f.attributes.CU), 5),
        attributes: role,
      }),
  );
  const graphics = [...lines, ...intervals];
  // Name at the top of the hole
  graphics.push(
    new Graphic({
      geometry: top,
      symbol: is3d
        ? {
            type: "point-3d",
            symbolLayers: [
              {
                type: "text",
                text: String(holeId),
                size: 14,
                material: { color: [255, 255, 255] },
                background: { color: HOLE_SELECTION_COLOR },
                font: { weight: "bold" },
              },
            ],
            verticalOffset: { screenLength: 64, maxWorldLength: 600, minWorldLength: 20 },
            callout: { type: "line", size: 3, color: HOLE_SELECTION_COLOR, border: { color: "white" } },
          }
        : { type: "text", text: holeId, color: "white", haloColor: [0, 0, 0, 0.85], haloSize: 1.5, yoffset: 10, font: { size: 11, weight: "bold" } },
    }),
  );
  // Hidden until drawn (the drill-down animation reveals them)
  if (trace && !reducedMotion()) lines.forEach((g) => (g.geometry = new Polyline({ paths: [[trace.paths[0][0], trace.paths[0][0]]], hasZ: true, spatialReference: trace.spatialReference })));
  layer.addMany(graphics);
  dimOthers(view.map!);
  return { trace, lines, intervals, top, layer, is3d };
}

function focusSelection(view: MapView, parts: Selection) {
  const { trace, top, is3d } = parts;
  if (view.type === "3d" && trace) return flyToHole(view, holeCamera(trace, view.camera.heading));
  const scale = trace ? Math.max(3000, depthOf(trace) * 9) : 3000;
  return view.goTo({ target: trace ?? top, scale, ...(is3d ? { tilt: 65 } : {}) }, { duration: 1200 }).catch(() => {});
}

/** The selection's entrance: fly there, then ping + drill the hole down. */
async function playSelection(view: MapView, parts: Selection, { fly }: { fly: boolean }) {
  const { trace, lines, intervals, top, layer, is3d } = parts;
  if (fly) await focusSelection(view, parts);
  if (selection !== parts) return;
  ping(layer, Graphic, top, is3d);
  if (trace) await drillDown(trace, lines, intervals, Math.min(1600, 700 + depthOf(trace)));
}

const depthOf = (trace: Polyline) => {
  const zs = trace.paths.flat().map((p) => p[2] ?? 0);
  return Math.max(...zs) - Math.min(...zs);
};

function setRight(title: string, subtitle: React.ReactNode, content: React.ReactNode) {
  rightTitle.textContent = title;
  renderInto(rightSubtitle, subtitle);
  renderInto(rightBody, <Inspector>{content}</Inspector>);
  rightBody.scrollTop = 0;
}

/* ------------------------------------------------------------------ */
/* Nothing selected: overview                                          */
/* ------------------------------------------------------------------ */

const legendCard = byId("legend-card");

/** Folds the legend to its header (to give the hole column the room). */
export function setLegendFolded(folded: boolean) {
  legendCard.classList.toggle("folded", folded);
}

/** Short slide-in when a panel's content changes. */
function reveal(card: HTMLElement) {
  card.classList.remove("reveal");
  void card.offsetWidth;
  card.classList.add("reveal");
}

async function showOverview() {
  requestId++;
  clickId++;
  collarRing.geometry = null;
  clearHighlight();
  columnCard.hidden = true;
  syncLeftColumn();
  setLegendFolded(false);
  clearButton.hidden = true;
  setRight("Ерөнхий мэдээлэл", "Цооног дээр дарж дэлгэрэнгүйг харна", <p className="muted">Ачаалж байна…</p>);
  await renderOverview();
}

/** Counts of all holes, or of the filtered ones when a filter is on. */
async function renderOverview() {
  if (!overview) return;
  const collars = await overview();
  if (!clearButton.hidden) return;
  const filtered = filtersActive();
  let counts: Map<string, number>;
  let minedOut;
  let total;
  if (filtered && filterState.stats) {
    const { byArea, minedOut: mined, count } = filterState.stats;
    counts = new Map(Object.entries(byArea));
    minedOut = mined;
    total = count;
  } else {
    counts = new Map();
    for (const c of collars) {
      const code = PROJECTS.some((p) => p.code === c.project) ? c.project : OTHER.code;
      counts.set(code, (counts.get(code) ?? 0) + 1);
    }
    minedOut = collars.filter((c) => c.surfaceMd > 5).length;
    total = collars.length;
  }
  renderInto(rightBody, (
    <Inspector>
      {filtered && (
        <div className="filter-note">
          <calcite-icon icon="filter" scale="s" />Шүүлт идэвхтэй: <b>{fmt(total, 0)}</b> / {fmt(collars.length, 0)} цооног
        </div>
      )}
      <div className="stat-grid">
        <Stat label={filtered ? "Шүүгдсэн цооног" : "Нийт цооног"}>{fmt(total, 0)}</Stat>
        <Stat label="Дээд хэсэг нь олборлогдсон">{fmt(minedOut, 0)}</Stat>
      </div>
      <h4 className="section-title">Талбайгаар</h4>
      <div className="kv-list flex flex-col">
        {[...PROJECTS, OTHER].map((project) => {
          const count = counts.get(project.code) ?? 0;
          return (
            <div key={project.code} className={count ? "kv" : "kv zero"}>
              <span><ProjectLabel project={project} /></span><b>{fmt(count, 0)}</b>
            </div>
          );
        })}
      </div>
      <details className="hints">
        <summary><calcite-icon icon="question" scale="s" />Хэрхэн ашиглах вэ?</summary>
        <ul className="hint-list">
          <li>Цооног дээр <b>хулгана аваачихад</b> товч мэдээлэл гарна.</li>
          <li>Цооног дээр <b>дарахад</b> энд болон зүүн талд бүх мэдээлэл гарна.</li>
          <li>Дээд мөрний <b>шүүлтүүдээр</b> талбай, Cu, чулуулаг, оноор шүүнэ.</li>
          <li><b>Газрын зүсэлт</b>: талбай зурахад тэр хэсгийн цооногууд нэр, гүн, нөөцийн тооцоотойгоо гарна.</li>
          <li><b>Геологийн загвар</b> дээр биетийг дарж хэмжээ, агуулга, холбогдох цооногуудыг харна.</li>
        </ul>
      </details>
    </Inspector>
  ));
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="stat">
      <div className="value">{children}</div>
      <div className="label">{label}</div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Individual Cu bodies in the 3D model                                */
/* ------------------------------------------------------------------ */

function visibleBodies(geology: GeologyModel) {
  if (!geology.visible || !(geology.parent as Layer | null)?.visible) return [];
  return geology.bodyLayers.filter((layer) => layer.visible).flatMap((layer) => layer.graphics.toArray()) as BodyGraphic[];
}

export function clearBodySelection() {
  if (selectedBody) showOverview();
}

function bodyLabel({ cutoff, shellIndex, bodyNumber }: BodyAttributes) {
  return `${shellTitle(cutoff)} · ${shellIndex === 0 ? "Бүрхүүл" : "Биет"} ${bodyNumber}`;
}

function BodyHoles({ holeIds }: { holeIds: string[] }) {
  const pageSize = 24;
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(pageSize);
  const matches = query ? holeIds.filter((name) => name.toUpperCase().includes(query)) : holeIds;
  return (
    <>
      <h4 className="section-title">Холбогдох цооногууд · {fmt(holeIds.length, 0)}</h4>
      <p className="muted">Сорьцын дунд цэг биет дотор таарсан цооногууд</p>
      <input type="search" placeholder="Цооног хайх" aria-label="Холбогдох цооног хайх" hidden={holeIds.length <= pageSize}
        onInput={(event) => {
          setQuery(event.currentTarget.value.trim().toUpperCase());
          setShown(pageSize);
        }} />
      <div className="body-holes my-2.5 grid gap-1.5" data-no-i18n="">
        {matches.slice(0, shown).map((id) => (
          <button key={id} type="button" onClick={() => selectHole(id)}>{id}</button>
        ))}
      </div>
      <p className="muted body-empty" hidden={matches.length > 0}>Тохирох цооног алга</p>
      <button type="button" className="link-button" hidden={shown >= matches.length} onClick={() => setShown(shown + pageSize)}>Цааш харуулах</button>
    </>
  );
}

function BodyPanel({ body, geology, view }: BodyProps) {
  const [bodies, setBodies] = useState(() => visibleBodies(geology));
  useEffect(() => {
    const watch = reactiveUtils.watch(() => visibleBodies(geology), (next) => {
      if (selectedBody !== body) return;
      if (next.includes(body)) setBodies(next);
      else clearBodySelection();
    });
    return () => watch.remove();
  }, [body, geology]);

  function pickBody(event: React.ChangeEvent<HTMLSelectElement>) {
    const next = bodies.find((item) => String(item.uid) === event.currentTarget.value);
    if (!next) return;
    showBody(next, view, geology);
    rightBody.querySelector<HTMLSelectElement>(".body-picker")?.focus({ preventScroll: true });
    view.goTo({ target: next.geometry!.extent!.clone().expand(1.25), tilt: view.camera.tilt, heading: view.camera.heading })
      .catch(() => {});
  }

  const { volume, meanCu, tonnes, copper, minDepth, maxDepth, holeIds, curve, cutoff } = body.attributes as BodyAttributes;
  const firstEmpty = curve.findIndex((point) => point.volume === 0);
  const bodyCurve = firstEmpty < 0 ? curve : curve.slice(0, firstEmpty + 1);
  return (
    <section className="body-details tabular-nums">
      <select className="body-picker" aria-label="Биет сонгох" value={body.uid} onChange={pickBody}>
        {bodies.map((item) => <option key={item.uid} value={item.uid}>{bodyLabel(item.attributes)}</option>)}
      </select>
      <div className="stat-grid">
        <Stat label="Дундаж Cu">{fmt(meanCu, 2)}<small> %</small></Stat>
        <Stat label="Гадаргаас доош">{minDepth === null ? "—" : <>{fmt(minDepth, 0)}–{fmt(maxDepth, 0)}<small> м</small></>}</Stat>
      </div>
      <Facts rows={[
        ["Эзэлхүүн", `${fmt(volume, 0)} м³`],
        ["Хүдрийн хэмжээ", `${fmt(tonnes, 0)} т`],
        ["Cu металл", `${fmt(copper, 0)} т`],
        ["Тооцооны нягт", `${fmt(ORE_DENSITY, 2)} т/м³`],
      ]} />
      <div className="body-curve"><GradeCurve curve={bodyCurve} scope="Энэ биетийн хүрээнд" initialCutoff={cutoff} /></div>
      <BodyHoles holeIds={holeIds} />
    </section>
  );
}

function showBody(body: BodyGraphic, view: BodyProps["view"], geology: GeologyModel) {
  const bodies = visibleBodies(geology);
  if (!bodies.includes(body)) return;
  const id = ++requestId;
  clickId++;
  clearHighlight(0);
  selectedBody = body;
  collarRing.geometry = null;
  columnCard.hidden = true;
  syncLeftColumn();
  setLegendFolded(false);
  clearButton.hidden = false;
  document.dispatchEvent(new CustomEvent("body-selected"));

  rightTitle.style.setProperty("--hole-selection-color", cssColor(SHELLS[body.attributes.shellIndex].color));
  setRight("Геологийн загвар", "Цооногийн сорьцоор тооцоолсон ойролцоо дүн",
    <BodyPanel key={body.uid} body={body} view={view} geology={geology} />);
  const card = rightBody.closest<HTMLElement>(".card")!;
  reveal(card);
  if (window.matchMedia("(max-width: 1000px)").matches) card.scrollIntoView({ block: "nearest" });
  view.whenLayerView(body.layer).then((layerView) => {
    if (id === requestId) highlight = layerView.highlight(body);
  }).catch((error) => console.warn("Биетийг тодруулж чадсангүй", error));
}

/* ------------------------------------------------------------------ */
/* Hole: strip log (left) + details (right)                            */
/* ------------------------------------------------------------------ */

async function showHole(holeId: string, { view, drill, attributes = {}, clickedCollar = null, zoom = false }: {
  view: MapView;
  drill: Drill;
  attributes?: Partial<HoleAttributes>;
  clickedCollar?: Point | null;
  zoom?: boolean;
}) {
  clickId++;
  const id = ++requestId;
  collarRing.geometry = clickedCollar;
  const collarPoint = drill.getCollarPoint(holeId).then((point) => point ?? clickedCollar, () => clickedCollar);
  collarPoint.then((point) => {
    if (id === requestId) collarRing.geometry = point;
  });
  const project = projectOf(attributes.PROJECT);
  clearButton.hidden = false;
  document.dispatchEvent(new CustomEvent("hole-selected", { detail: holeId }));
  setRight(holeId, <ProjectLabel project={project} />, (
    <>
      <p className="muted">Ачаалж байна…</p>
      <CollarSurface key={holeId} holeId={holeId} location={collarPoint} />
    </>
  ));
  columnCard.hidden = false;
  syncLeftColumn();
  setLegendFolded(true);
  reveal(columnCard);
  reveal(rightBody.closest<HTMLElement>(".card")!);
  renderInto(columnBody, <p className="muted">Ачаалж байна…</p>);

  // "Ойртох" button: the camera only (no animation of the hole)
  const zoomTo = () => {
    if (selection && id === requestId) focusSelection(view, selection);
  };
  clearSelectionGraphics();
  selectedHoleId = holeId;
  drawSelection(view, drill, holeId, collarPoint, id)
    .then((parts) => {
      if (id !== requestId || !parts) return;
      selection = parts;
      return playSelection(view, parts, { fly: zoom });
    })
    .catch(() => {});

  const details = await drill.getHoleDetails(holeId);
  if (id !== requestId) return;
  const summary = summarizeHole(holeId, details, attributes);
  const marker = createRef<DepthHandler>();
  linkDepth(marker, { view, stations: details.hole?.stations, lithology: details.lithology, assays: details.assays });
  renderInto(columnBody, (
    <LogPanel summary={summary} marker={marker} onDepth={(md) => showDepth(md, "log")} onLeave={hideDepth} />
  ));
  setRight(holeId, <ProjectLabel project={summary.project} status={summary.attributes.HOLE_STATUS} />,
    <HolePanel key={holeId} summary={summary} location={collarPoint} onZoom={zoomTo} />);
}

function HoverTip({ graphic }: { graphic: Graphic }) {
  const a = graphic.attributes ?? {};
  if (a.bodyNumber) {
    return (
      <>
        <div className="tip-head"><Dot color={SHELLS[a.shellIndex].color} /><b>{bodyLabel(a)}</b></div>
        <div className="tip-row"><span>Дундаж Cu</span><b>{fmt(a.meanCu, 2)} %</b></div>
        <div className="tip-foot">Дарж дэлгэрэнгүйг харах</div>
      </>
    );
  }
  const proj = projectOf(a.PROJECT);
  const lines = [];
  if (a.DEPTH !== undefined && a.DEPTH !== null && a.FROM === undefined) lines.push(["Гүн", `${fmt(a.DEPTH, 0)} м`]);
  if (a.RL !== undefined && a.RL !== null) lines.push(["Амсрын өндөр", `${fmt(a.RL, 0)} м`]);
  if (a.STARTDATE) lines.push(["Өрөмдсөн", year(a.STARTDATE)]);
  if (a.CU !== undefined && a.CU !== null) lines.push(["Cu", `${fmt(a.CU, 3)} % (${fmt(a.FROM, 0)}–${fmt(a.TO, 0)} м)`]);
  if (a.LITH) lines.push(["Чулуулаг", `${LITH_NAMES[a.LITH] ?? a.LITH} (${fmt(a.FROM, 0)}–${fmt(a.TO, 0)} м)`]);
  if (a.MINED) lines.push(["Олборлогдсон", `${fmt(a.MINED, 0)} м`]);
  return (
    <>
      <div className="tip-head"><Dot color={proj.color} /><b>{a.HOLEID ?? ""}</b><span>{proj.label}</span></div>
      {lines.map(([label, value]) => <div className="tip-row" key={label}><span>{label}</span><b>{value}</b></div>)}
      <div className="tip-foot">Дарж дэлгэрэнгүйг харах</div>
    </>
  );
}

function linkDepth(logMarker: DepthLink["logMarker"], { view, stations, lithology, assays }: Pick<DepthLink, "view" | "lithology" | "assays"> & { stations?: Station[] }) {
  if (!stations?.length) return;
  // Stations in the view's coordinates, for the map -> depth direction
  const merc = stations.map((s) => {
    const [x, y] = utmToMercator(s.x, s.y);
    return { md: s.md, x, y, z: s.z };
  });
  scrub = { logMarker, view, stations, merc, lithology, assays, source: null, marker: null };
}

/** Depth along the selected hole nearest to a 3D map point. */
function mdAtMapPoint(point: Point) {
  const { merc } = scrub!;
  const k = Math.cos(2 * Math.atan(Math.exp(point.y / 6378137)) - Math.PI / 2); // Mercator -> metres
  let best = { d: Infinity, md: merc[0].md };
  for (let i = 1; i < merc.length; i++) {
    const a = merc[i - 1];
    const b = merc[i];
    const ab = [(b.x - a.x) * k, (b.y - a.y) * k, b.z - a.z];
    const ap = [(point.x - a.x) * k, (point.y - a.y) * k, (point.z ?? a.z) - a.z];
    const len2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1;
    const t = Math.max(0, Math.min(1, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / len2));
    const d = Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t);
    if (d < best.d) best = { d, md: a.md + (b.md - a.md) * t };
  }
  return best.md;
}

/** Marker at a depth on both the strip log and the map. */
function showDepth(md: number, source: "log" | "map") {
  if (!scrub) return;
  scrub.source = source;
  const label = depthLabel(md, scrub);
  scrub.logMarker.current?.(md);

  // Map: a dot on the hole with the same label
  const p = positionAt(scrub.stations, md);
  const [mx, my] = utmToMercator(p.x, p.y);
  const geometry = new Point({ x: mx, y: my, z: p.z, spatialReference: { wkid: 3857 } });
  const is3d = scrub.view.type === "3d";
  const symbol: GraphicProperties["symbol"] = is3d
    ? {
        type: "point-3d",
        symbolLayers: [
          { type: "icon", resource: { primitive: "circle" }, size: 15, material: { color: [255, 255, 255] }, outline: { color: SELECT_GLOW.slice(0, 3), size: 3 } },
        ],
      }
    : { type: "simple-marker", size: 13, color: "white", outline: { color: SELECT_GLOW.slice(0, 3), width: 3 } };
  const text: GraphicProperties["symbol"] = is3d
    ? {
        type: "point-3d",
        symbolLayers: [{ type: "text", text: label, size: 11, material: { color: [10, 25, 25] }, background: { color: [255, 255, 255, 0.95] }, font: { weight: "bold" } }],
        verticalOffset: { screenLength: 26, maxWorldLength: 300, minWorldLength: 5 },
        callout: { type: "line", size: 1.5, color: SELECT_GLOW.slice(0, 3) },
      }
    : { type: "text", text: label, color: [10, 25, 25], haloColor: "white", haloSize: 2, yoffset: 14, font: { size: 10, weight: "bold" } };
  if (!scrub.marker && selectionLayer) {
    scrub.marker = [new Graphic({ geometry, symbol }), new Graphic({ geometry, symbol: text })];
    selectionLayer.addMany(scrub.marker);
  } else if (scrub.marker) {
    scrub.marker[0].geometry = geometry;
    scrub.marker[1].geometry = geometry;
    scrub.marker[1].symbol = text;
  }
}

function hideDepth() {
  if (!scrub) return;
  scrub.logMarker.current?.(null);
  if (scrub.marker) selectionLayer?.removeMany(scrub.marker);
  scrub.marker = null;
  scrub.source = null;
}

function setupHover(view: MapView, container: MapElement, hoverLayers: () => Layer[]) {
  let busy = false;
  let last: { x: number; y: number } | null = null;
  let lastKey: string | null = null;

  const hide = () => {
    tip.hidden = true;
    lastKey = null;
    container.style.cursor = "";
  };

  const run = async () => {
    const event = last;
    try {
      if (!event || container.hidden || isDrawing()) return hide();
      const layers = hoverLayers();
      if (view.type === "3d" && selectionLayer) layers.push(selectionLayer);
      const { results } = await view.hitTest(event, { include: layers });
      if (!last || container.hidden || isDrawing()) return;
      // On the selected hole: its depth, linked with the strip log
      const onSelected = results.find((r) => r.type === "graphic" && r.graphic.attributes?.role === "trace");
      if (onSelected && scrub && onSelected.mapPoint) {
        hide();
        container.style.cursor = "crosshair";
        showDepth(mdAtMapPoint(onSelected.mapPoint), "map");
        return;
      }
      if (scrub?.source === "map") hideDepth();
      const hit = results.find((r) => r.type === "graphic" && (r.graphic.attributes?.HOLEID || r.graphic.attributes?.bodyNumber));
      if (hit?.type !== "graphic") hide();
      else {
        const key = `${hit.graphic.layer?.id}:${hit.graphic.getObjectId?.() ?? ("uid" in hit.graphic ? hit.graphic.uid : hit.graphic.attributes?.HOLEID)}`;
        if (key !== lastKey) renderInto(tip, <HoverTip graphic={hit.graphic} />);
        lastKey = key;
        tip.hidden = false;
        container.style.cursor = "pointer";
        const box = container.getBoundingClientRect();
        const x = Math.min(event.x + 16, box.width - tip.offsetWidth - 8);
        const y = Math.min(event.y + 16, box.height - tip.offsetHeight - 8);
        tip.style.transform = `translate(${x}px, ${y}px)`;
      }
    } catch {
      hide();
    } finally {
      if (last && last !== event) setTimeout(run, 60);
      else busy = false;
    }
  };

  view.on("pointer-move", (event) => {
    last = { x: event.x, y: event.y };
    if (busy) return;
    busy = true;
    setTimeout(run, 60);
  });
  const stop = () => {
    last = null;
    hide();
  };
  view.on("pointer-leave", stop);
  view.on("drag", stop);
  view.on("click", stop);
}

/* ------------------------------------------------------------------ */
/* Wiring                                                              */
/* ------------------------------------------------------------------ */

/**
 * @param viewElements arcgis-map / arcgis-scene elements
 * @param drill        createDrillholeLayers() result
 * @param drillLayers  layers whose features belong to a drillhole (HOLEID)
 */
let viewElementsRef: MapElement[] = [];
let drillRef: Drill | null = null;

/** Selects a hole by name (search box): details on both sides + zoom. */
export async function selectHole(holeId: string) {
  const el = viewElementsRef.find((element) => !element.hidden);
  if (!el || !drillRef) return;
  await el.viewOnReady();
  if (el.hidden) return;
  showHole(holeId, { view: el.view, drill: drillRef, zoom: true });
}

export function setupDetails(
  viewElements: MapElement[], drill: Drill, drillLayers: FeatureLayer[],
  { collars, geology, openHoleView }: {
    collars: FeatureLayer;
    geology: GeologyModel;
    openHoleView: () => Promise<HTMLArcgisSceneElement["view"]>;
  },
) {
  viewElementsRef = viewElements;
  drillRef = drill;
  overview = drill.getCollars;
  drillLayersRef = [...new Set([...drillLayers, drill.minedOut, drill.lithology, drill.names, drill.ticks].filter(Boolean))];
  clearButton.addEventListener("click", showOverview);
  showOverview();
  onFilterChange(() => renderOverview());

  for (const el of viewElements) {
    el.viewOnReady().then(() => {
      const view = el.view;
      const is2d = view.type === "2d";
      if (is2d) view.graphics.add(collarRing);
      const clickableLayers: Layer[] = is2d ? [collars] : [...drillLayers, ...geology.bodyLayers];
      view.popupEnabled = false;
      setupHover(view, el, () => clickableLayers.filter((layer) => is2d || layer.visible));
      view.on("click", async (event) => {
        if (el.hidden || isDrawing()) return;
        const id = ++clickId;
        const { results } = await view.hitTest(event, { include: clickableLayers });
        if (id !== clickId || el.hidden || isDrawing()) return;
        const hit = results.find((r) => r.type === "graphic" && clickableLayers.some((layer) => layer === r.graphic.layer));
        if (hit?.type !== "graphic") return;
        const { graphic } = hit;
        if (view.type === "3d" && geology.bodyLayers.some((layer) => graphic.layer === layer)) {
          tip.hidden = true;
          showBody(graphic as BodyGraphic, view, geology);
          return;
        }
        let attributes = graphic.attributes ?? {};
        if (!attributes.HOLEID && graphic.layer?.type === "feature") {
          const { features } = await (graphic.layer as FeatureLayer).queryFeatures({
            objectIds: [graphic.getObjectId()!],
            outFields: ["*"],
            returnGeometry: false,
          });
          attributes = features[0]?.attributes ?? {};
        }
        const holeId = attributes.HOLEID;
        if (!holeId || id !== clickId || el.hidden || (!is2d && holeId === selectedHoleId)) return;
        tip.hidden = true;
        const targetView = is2d ? await openHoleView() : view;
        if (id !== clickId || !viewElements.some((element) => !element.hidden && element.view === targetView)) return;
        const clickedCollar = graphic.layer === collars ? graphic.geometry as Point : null;
        showHole(holeId, { view: targetView, drill, attributes, clickedCollar, zoom: true });
      });
    });
  }
}

/* ------------------------------------------------------------------ */
/* Left column visibility (legend and/or hole column)                  */
/* ------------------------------------------------------------------ */

/** Hides the left column when it has nothing to show (wider map). */
export function syncLeftColumn() {
  const left = document.querySelector<HTMLElement>(".side.left")!;
  const hasVisibleCard = [...left.children].some((card) => card instanceof HTMLElement && !card.hidden);
  document.querySelector(".columns")!.classList.toggle("no-left", !hasVisibleCard);
}
