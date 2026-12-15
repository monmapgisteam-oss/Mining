/**
 * Selection details on both sides of the map (replaces the ArcGIS popup):
 *  - right column: hole summary, attributes, lithology and Cu intervals;
 *  - left column (under the legend): the hole's strip log;
 *  - hover: a small card next to the cursor with the basics.
 * Other layers get their attribute table in the right column.
 */
import GraphicsLayer from "@arcgis/core/layers/GraphicsLayer";
import Graphic from "@arcgis/core/Graphic";
import * as reactiveUtils from "@arcgis/core/core/reactiveUtils";
import { PROJECTS, OTHER, HOLE_SELECTION_COLOR, projectOf, cssColor } from "./projects.js";
import { LITH_COLORS, CU_CLASSES } from "./drillholes.js";
import { positionAt } from "./desurvey.js";
import { LITH_NAMES } from "./lithNames.js";
import Point from "@arcgis/core/geometry/Point";
import Polyline from "@arcgis/core/geometry/Polyline";
import { isDrawing } from "./tools.js";
import { cancelFx, drillDown, fadeTo, flyToHole, ping, reducedMotion } from "./holeFx.js";
import { utmToMercator } from "./utm.js";
import { filterState, filtersActive, onFilterChange } from "./filters.js";
import { t } from "./i18n.js";
import { renderCollarSurface } from "./collarSurface.js";
import { ORE_DENSITY, SHELLS, shellTitle } from "./gradeShell.js";
import { createGradeCurve } from "./gradeCurve.js";

const rightBody = document.getElementById("detail-body");
const rightTitle = document.getElementById("detail-title");
rightTitle.style.setProperty("--hole-selection-color", HOLE_SELECTION_COLOR);
const collarRing = new Graphic({
  symbol: { type: "simple-marker", size: 22, color: [0, 0, 0, 0], outline: { color: HOLE_SELECTION_COLOR, width: 3 } },
});
const rightSubtitle = document.getElementById("detail-subtitle");
const clearButton = document.getElementById("detail-clear");
const columnCard = document.getElementById("hole-column");
const columnBody = document.getElementById("hole-column-body");
const tip = document.getElementById("hover-tip");

const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const fmt = (value, places = 1) =>
  value === null || value === undefined || Number.isNaN(value)
    ? "—"
    : Number(value).toLocaleString("mn-MN", { maximumFractionDigits: places });

/** Long database remarks cut to one line. */
const shortText = (text, max = 48) => (!text ? "" : text.length > max ? `${text.slice(0, max - 1).trim()}…` : text);

const year = (date) => (date ? new Date(date).getFullYear() : "—");
const dateText = (date) => {
  if (!date) return "—";
  const d = new Date(date);
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`;
};
const STATUS = { Complete: "Дууссан", Planned: "Төлөвлөсөн" };
const statusText = (value) => STATUS[value] ?? value;

let highlight = null;
let requestId = 0;
let clickId = 0;
let selectedBody = null;
let selectedHoleId = null;
let selection = null; // graphics of the selected hole
let scrub = null; // depth link between the strip log and the 3D hole
let overview = null;

/* Selected hole: drawn bold in its own layer, the other holes dimmed. */
const DIM_OPACITY = 0.15;
const SELECT_GLOW = [0, 229, 255, 0.6];
let drillLayersRef = [];
let dimmed = null; // [[layer, opacity before]]
let selectionLayer = null;

function getSelectionLayer(map) {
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
function dimOthers(map) {
  const geology = map.allLayers.find((layer) => layer.type === "group" && layer.title.startsWith("Геологийн загвар"));
  const targets = [
    ...drillLayersRef.map((layer) => [layer, DIM_OPACITY]),
    ...(geology ? [[geology, GEOLOGY_DIM]] : []),
    [map.ground, GROUND_DIM], // see the hole below today's surface
  ];
  if (!dimmed) dimmed = targets.map(([layer]) => [layer, layer.opacity]);
  return fadeTo(targets.map(([layer, opacity]) => [layer, Math.min(dimmed.find(([l]) => l === layer)?.[1] ?? 1, opacity)]), 400);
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
function holeCamera(trace, heading) {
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
  const rad = (deg) => (deg * Math.PI) / 180;
  const horizontal = distance * Math.sin(rad(tilt)) * k;
  const z = Math.max(zMid + distance * Math.cos(rad(tilt)), zTop + 120);
  return {
    position: {
      x: x - horizontal * Math.sin(rad(heading)),
      y: y - horizontal * Math.cos(rad(heading)),
      z,
      spatialReference: trace.spatialReference,
    },
    heading,
    tilt,
  };
}

/**
 * Bold trace, Cu intervals and the name of one hole on top of the dimmed
 * rest. Returns the parts so the caller can animate them.
 */
async function drawSelection(view, drill, holeId, collarPoint, id) {
  const where = `HOLEID = '${String(holeId).replace(/'/g, "''")}'`;
  const [traces, assays] = await Promise.all([
    drill.traces.queryFeatures({ where, returnGeometry: true, returnZ: true }),
    drill.assays.visible ? drill.assays.queryFeatures({ where, returnGeometry: true, returnZ: true, outFields: ["CU"] }) : { features: [] },
  ]);
  const trace = traces.features[0]?.geometry;
  let top;
  if (trace) {
    const [x, y, z] = trace.paths[0][0];
    top = new Point({ x, y, z, spatialReference: trace.spatialReference });
  } else {
    // Fully mined holes can have a collar without a remaining underground trace.
    top = await collarPoint;
  }
  if (id !== requestId || !top) return null;
  const layer = getSelectionLayer(view.map);
  const is3d = view.type === "3d";
  // Bright outline: glow, white frame, then the hole (its Cu intervals on top).
  // Cyan glow matches no area or Cu colour, so the selection always stands out.
  const line = (color, width) => ({ type: "simple-line", color, width, cap: "round", join: "round" });
  const role = { role: "trace", HOLE: holeId };
  // 3D: a lit cyan tube (real metres, shaded like a core) with a thin
  // screen line inside it that keeps it visible from far away; the Cu
  // intervals are slightly wider coloured rings around the tube.
  // 2D: stacked lines (dark edge, cyan, white core) - draw order is kept there.
  const tube = (color, width) => ({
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
  if (!reducedMotion()) lines.forEach((g) => (g.geometry = new Polyline({ paths: [[trace.paths[0][0], trace.paths[0][0]]], hasZ: true, spatialReference: trace.spatialReference })));
  layer.addMany(graphics);
  dimOthers(view.map);
  return { trace, lines, intervals, top, layer, is3d };
}

function focusSelection(view, parts) {
  const { trace, top, is3d } = parts;
  if (is3d && trace) return flyToHole(view, holeCamera(trace, view.camera.heading));
  const scale = trace ? Math.max(3000, depthOf(trace) * 9) : 3000;
  return view.goTo({ target: trace ?? top, scale, ...(is3d ? { tilt: 65 } : {}) }, { duration: 1200 }).catch(() => {});
}

/** The selection's entrance: fly there, then ping + drill the hole down. */
async function playSelection(view, parts, { fly }) {
  const { trace, lines, intervals, top, layer, is3d } = parts;
  if (fly) await focusSelection(view, parts);
  if (selection !== parts) return;
  ping(layer, Graphic, top, is3d);
  if (trace) await drillDown(trace, lines, intervals, Math.min(1600, 700 + depthOf(trace)));
}

const depthOf = (trace) => {
  const zs = trace.paths.flat().map((p) => p[2] ?? 0);
  return Math.max(...zs) - Math.min(...zs);
};

function cuColor(cu) {
  return (CU_CLASSES.find((c) => cu >= c.min && cu < c.max) ?? CU_CLASSES.at(-1)).color;
}

const lithColor = (code) => LITH_COLORS[code] ?? [120, 120, 120];

function setRight(title, subtitle, html) {
  rightTitle.textContent = title;
  rightSubtitle.innerHTML = subtitle;
  rightBody.innerHTML = html;
  rightBody.scrollTop = 0;
}

/* ------------------------------------------------------------------ */
/* Nothing selected: overview                                          */
/* ------------------------------------------------------------------ */

const legendCard = document.getElementById("legend-card");

/** Folds the legend to its header (to give the hole column the room). */
export function setLegendFolded(folded) {
  legendCard.classList.toggle("folded", folded);
}

/** Short slide-in when a panel's content changes. */
function reveal(card) {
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
  setRight("Ерөнхий мэдээлэл", "Цооног дээр дарж дэлгэрэнгүйг харна", `<p class="muted">Ачаалж байна…</p>`);
  await renderOverview();
}

/** Counts of all holes, or of the filtered ones when a filter is on. */
async function renderOverview() {
  if (!overview) return;
  const collars = await overview();
  if (!clearButton.hidden) return;
  const filtered = filtersActive();
  let counts;
  let minedOut;
  let total;
  if (filtered) {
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
  const hintsOpen = rightBody.querySelector("details.hints")?.open ?? false;
  rightBody.innerHTML = `
    ${filtered ? `<div class="filter-note"><calcite-icon icon="filter" scale="s"></calcite-icon>Шүүлт идэвхтэй: <b>${fmt(total, 0)}</b> / ${fmt(collars.length, 0)} цооног</div>` : ""}
    <div class="stat-grid">
      <div class="stat"><div class="value">${fmt(total, 0)}</div><div class="label">${filtered ? "Шүүгдсэн цооног" : "Нийт цооног"}</div></div>
      <div class="stat"><div class="value">${fmt(minedOut, 0)}</div><div class="label">Дээд хэсэг нь олборлогдсон</div></div>
    </div>
    <h4 class="section-title">Талбайгаар</h4>
    <div class="kv-list">
      ${[...PROJECTS, OTHER]
        .map(
          (p) => `<div class="kv${(counts.get(p.code) ?? 0) === 0 ? " zero" : ""}"><span><i class="dot" style="--c:${cssColor(p.color)}"></i>${escapeHtml(p.label)}</span><b>${fmt(counts.get(p.code) ?? 0, 0)}</b></div>`,
        )
        .join("")}
    </div>
    <details class="hints"${hintsOpen ? " open" : ""}>
      <summary><calcite-icon icon="question" scale="s"></calcite-icon>Хэрхэн ашиглах вэ?</summary>
      <ul class="hint-list">
        <li>Цооног дээр <b>хулгана аваачихад</b> товч мэдээлэл гарна.</li>
        <li>Цооног дээр <b>дарахад</b> энд болон зүүн талд бүх мэдээлэл гарна.</li>
        <li>Дээд мөрний <b>шүүлтүүдээр</b> талбай, Cu, чулуулаг, оноор шүүнэ.</li>
        <li><b>Газрын зүсэлт</b>: талбай зурахад тэр хэсгийн цооногууд нэр, гүн, нөөцийн тооцоотойгоо гарна.</li>
        <li><b>Геологийн загвар</b> дээр биетийг дарж хэмжээ, агуулга, холбогдох цооногуудыг харна.</li>
      </ul>
    </details>`;
}

/* ------------------------------------------------------------------ */
/* Individual Cu bodies in the 3D model                                */
/* ------------------------------------------------------------------ */

function visibleBodies(geology) {
  if (!geology.visible || !geology.parent.visible) return [];
  return geology.bodyLayers.filter((layer) => layer.visible).flatMap((layer) => layer.graphics.toArray());
}

export function clearBodySelection() {
  if (selectedBody) showOverview();
}

function bodyLabel({ cutoff, shellIndex, bodyNumber }) {
  return `${shellTitle(cutoff)} · ${shellIndex === 0 ? "Бүрхүүл" : "Биет"} ${bodyNumber}`;
}

// The lower cut-off often surrounds the higher one, concealing it from clicks.
function updateBodyPicker(bodies) {
  if (!selectedBody) return;
  if (!bodies.includes(selectedBody)) {
    clearBodySelection();
    return;
  }
  const picker = rightBody.querySelector(".body-picker");
  picker.replaceChildren(...bodies.map((body) => new Option(bodyLabel(body.attributes), body.uid)));
  picker.value = selectedBody.uid;
}

function setupBodyHoles(panel, holeIds) {
  const list = panel.querySelector(".body-holes");
  const search = panel.querySelector('input[type="search"]');
  const more = panel.querySelector(".link-button");
  const pageSize = 24;
  let matches = holeIds;
  let shown = 0;
  const appendPage = () => {
    const next = matches.slice(shown, shown + pageSize);
    for (const holeId of next) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = holeId;
      button.addEventListener("click", () => selectHole(holeId));
      list.append(button);
    }
    shown += next.length;
    more.hidden = shown === matches.length;
    panel.querySelector(".body-empty").hidden = matches.length > 0;
  };
  search.hidden = holeIds.length <= pageSize;
  search.addEventListener("input", () => {
    const query = search.value.trim().toUpperCase();
    matches = holeIds.filter((name) => name.toUpperCase().includes(query));
    shown = 0;
    list.replaceChildren();
    appendPage();
  });
  more.addEventListener("click", appendPage);
  appendPage();
}

function showBody(body, view, geology) {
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

  const { volume, meanCu, tonnes, copper, minDepth, maxDepth, holeIds, shellIndex, curve, cutoff } = body.attributes;
  const depth = minDepth === null ? "—" : `${fmt(minDepth, 0)}–${fmt(maxDepth, 0)}<small> м</small>`;
  rightTitle.style.setProperty("--hole-selection-color", cssColor(SHELLS[shellIndex].color));
  setRight("Геологийн загвар", "Цооногийн сорьцоор тооцоолсон ойролцоо дүн", `
    <section class="body-details">
      <select class="body-picker" aria-label="Биет сонгох"></select>
      <div class="stat-grid">
        <div class="stat"><div class="value">${fmt(meanCu, 2)}<small> %</small></div><div class="label">Дундаж Cu</div></div>
        <div class="stat"><div class="value">${depth}</div><div class="label">Гадаргаас доош</div></div>
      </div>
      <div class="kv-list">
        <div class="kv"><span>Эзэлхүүн</span><b>${fmt(volume, 0)} м³</b></div>
        <div class="kv"><span>Хүдрийн хэмжээ</span><b>${fmt(tonnes, 0)} т</b></div>
        <div class="kv"><span>Cu металл</span><b>${fmt(copper, 0)} т</b></div>
        <div class="kv"><span>Тооцооны нягт</span><b>${fmt(ORE_DENSITY, 2)} т/м³</b></div>
      </div>
      <div class="body-curve"></div>
      <h4 class="section-title">Холбогдох цооногууд · ${fmt(holeIds.length, 0)}</h4>
      <p class="muted">Сорьцын дунд цэг биет дотор таарсан цооногууд</p>
      <input type="search" placeholder="Цооног хайх" aria-label="Холбогдох цооног хайх">
      <div class="body-holes" data-no-i18n></div>
      <p class="muted body-empty" hidden>Тохирох цооног алга</p>
      <button type="button" class="link-button" hidden>Цааш харуулах</button>
    </section>`);
  updateBodyPicker(bodies);
  rightBody.querySelector(".body-picker").addEventListener("change", (event) => {
    const next = visibleBodies(geology).find((item) => String(item.uid) === event.target.value);
    if (!next) return;
    showBody(next, view, geology);
    rightBody.querySelector(".body-picker").focus({ preventScroll: true });
    view.goTo({ target: next.geometry.extent.clone().expand(1.25), tilt: view.camera.tilt, heading: view.camera.heading })
      .catch(() => {});
  });
  // The fixed body can run out of ore well below the model slider's upper limit.
  const firstEmpty = curve.findIndex((point) => point.volume === 0);
  const bodyCurve = firstEmpty < 0 ? curve : curve.slice(0, firstEmpty + 1);
  createGradeCurve(rightBody.querySelector(".body-curve"), bodyCurve, "Энэ биетийн хүрээнд", cutoff);
  setupBodyHoles(rightBody, holeIds);
  const card = rightBody.closest(".card");
  reveal(card);
  if (window.matchMedia("(max-width: 1000px)").matches) card.scrollIntoView({ block: "nearest" });
  view.whenLayerView(body.layer).then((layerView) => {
    if (id === requestId) highlight = layerView.highlight(body);
  }).catch((error) => console.warn("Биетийг тодруулж чадсангүй", error));
}

/* ------------------------------------------------------------------ */
/* Hole: strip log (left) + details (right)                            */
/* ------------------------------------------------------------------ */

const shade = ([r, g, b], f) => `rgb(${Math.round(r * f)}, ${Math.round(g * f)}, ${Math.round(b * f)})`;

/**
 * The hole drawn as it really is: a core cylinder following its surveyed
 * path (vertical section along the hole's direction, true scale), coloured
 * by lithology, with the Cu grade ribbon beside it, depth marks along it,
 * today's ground at the top and the mined-out part as a ghost.
 */
function holeColumn({ depth, surfaceMd, lithology, assays, stations, scaleDepth = null }) {
  const W = 300;
  const top = 46;
  const merged = mergeLithology(lithology);
  const surf = Math.max(0, Math.min(surfaceMd, depth));

  // Path in a vertical section: h = horizontal distance along the hole's
  // overall direction, v = drop below the collar (metres).
  const path = stations?.length > 1 ? stations : [{ md: 0, x: 0, y: 0, z: 0 }, { md: depth, x: 0, y: 0, z: -depth }];
  const c0 = path[0];
  const end = path.at(-1);
  let dirX = end.x - c0.x;
  let dirY = end.y - c0.y;
  const len = Math.hypot(dirX, dirY);
  if (len < 1) [dirX, dirY] = [1, 0];
  else [dirX, dirY] = [dirX / len, dirY / len];
  const at = (md) => {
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
  const pt = (md) => {
    const p = at(md);
    return [x0 + p.h * scale, top + p.v * scale];
  };
  const line = (from, to, dx = 0) => {
    const step = Math.max(1, (to - from) / 40);
    const pts = [];
    for (let md = from; md < to; md += step) pts.push(pt(md));
    pts.push(pt(to));
    return "M" + pts.map(([x, y]) => `${(x + dx).toFixed(1)} ${y.toFixed(1)}`).join(" L");
  };

  const p = [];
  const tube = (from, to, color, ghost = false) => {
    if (to - from < 0.2) return;
    const d = line(from, to);
    if (ghost) {
      p.push(`<path d="${d}" stroke="rgba(150,150,150,0.28)" stroke-width="22" fill="none"/>`);
      return;
    }
    // Concentric strokes: dark rim, body, highlight = a lit cylinder
    p.push(`<path d="${d}" stroke="${shade(color, 0.62)}" stroke-width="22" fill="none"/>`);
    p.push(`<path d="${d}" stroke="${cssColor(color)}" stroke-width="16" fill="none"/>`);
    p.push(`<path d="${d}" stroke="${shade(color, 1.22)}" stroke-width="5" fill="none" opacity="0.75"/>`);
  };

  // Ground at today's surface (soil slab with grass)
  const [gx, gy] = pt(surf);
  p.push(`<rect x="${areaX - 18}" y="${gy - 7}" width="146" height="9" rx="2" fill="#8b6a46" opacity="0.85"/>`);
  p.push(`<rect x="${areaX - 18}" y="${gy - 9}" width="146" height="4" rx="2" fill="#6fa64d"/>`);
  for (let k = 0; k < 12; k++) {
    const tx = areaX - 12 + k * 12 + (k % 2) * 4;
    p.push(`<path d="M${tx} ${gy - 8} l-2 -6 M${tx} ${gy - 8} l1 -8 M${tx} ${gy - 8} l3 -5" stroke="#4f8a37" stroke-width="1.2" stroke-linecap="round"/>`);
  }

  // Mined out (ghost), then the lithology below today's surface
  tube(0, surf, null, true);
  tube(surf, end.md, [176, 170, 160]);
  for (const r of merged) {
    const from = Math.max(r.from, surf);
    const to = Math.min(r.to, end.md);
    if (to > from) tube(from, to, lithColor(r.lith));
  }
  // Collar and bottom caps
  const [bx, by] = pt(end.md);
  p.push(`<ellipse cx="${bx}" cy="${by}" rx="11" ry="4" fill="rgba(0,0,0,0.25)"/>`);
  p.push(`<ellipse cx="${gx}" cy="${gy}" rx="11" ry="4" fill="#3d3a33" stroke="#8b6a46"/>`);

  // Cu ribbon beside the hole
  p.push(`<path d="${line(0, end.md, 17)}" stroke="var(--app-card-2, #f3f8f6)" stroke-width="7" fill="none"/>`);
  for (const a of assays) {
    if (a.to <= 0 || a.from >= end.md) continue;
    p.push(
      `<path d="${line(Math.max(0, a.from), Math.min(a.to, end.md), 17)}" stroke="${cssColor(cuColor(a.cu))}" stroke-width="6" fill="none"><title>${escapeHtml(
        `${fmt(a.from)}–${fmt(a.to)} м: Cu ${fmt(a.cu, 3)}%`,
      )}</title></path>`,
    );
  }
  const [cx, cy] = pt(0);
  p.push(`<text x="${cx + 17}" y="${cy - 22}" text-anchor="middle" class="axis">Cu</text>`);

  // Depth marks along the hole (measured depth)
  const step = depth > 900 ? 200 : depth > 400 ? 100 : 50;
  for (let md = step; md < end.md; md += step) {
    const [x, y] = pt(md);
    p.push(`<line x1="${x + 22}" x2="${x + 28}" y1="${y}" y2="${y}" class="leader"/>`);
    p.push(`<text x="${x + 31}" y="${y + 3}" class="axis">${md} м</text>`);
  }
  p.push(`<text x="${bx + 31}" y="${by + 3}" class="axis"><tspan font-weight="700">${fmt(end.md, 0)} м</tspan></text>`);

  // Rock codes on the left with leader lines
  let lastLabel = -Infinity;
  for (const r of merged) {
    const from = Math.max(r.from, surf);
    const to = Math.min(r.to, end.md);
    if (to <= from) continue;
    const [mx, my] = pt((from + to) / 2);
    const [, y1] = pt(from);
    const [, y2] = pt(to);
    if (y2 - y1 < 9 || my - lastLabel < 11) continue;
    lastLabel = my;
    p.push(`<line x1="46" x2="${mx - 13}" y1="${my}" y2="${my}" class="leader"/>`);
    p.push(`<text x="43" y="${my + 3}" text-anchor="end" class="code">${escapeHtml(r.lith ?? "?")}</text>`);
  }
  // Today's surface mark
  if (surf >= 1) {
    p.push(`<text x="${areaX + 132}" y="${gy - 12}" class="surface-text" text-anchor="end">▽ ${fmt(surf, 0)} м олборлогдсон</text>`);
  }
  // Dip of the hole
  const dip = len >= 1 ? Math.round((Math.atan2(vMax, Math.max(1, hMax - hMin)) * 180) / Math.PI) : 90;
  if (scaleDepth === null) {
    p.push(`<text x="4" y="13" class="axis">Налуу ≈ ${dip}° · жинхэнэ масштаб</text>`);
  }

  if (!lithology.length && !assays.length) {
    p.push(`<text x="${areaX + 55}" y="${top + 60}" class="axis" text-anchor="middle">Мэдээлэл алга</text>`);
  }
  const height = (scaleDepth === null ? Math.max(by, ...samples.map((q) => top + q.v * scale)) : top + H) + 24;
  // md -> [x, y] in the drawing, for the depth link with the 3D hole
  const map = [];
  const firstMd = scaleDepth === null ? surf : 0;
  for (let md = firstMd; md < end.md; md += Math.max(1, (end.md - firstMd) / 160)) map.push([+md.toFixed(1), ...pt(md).map((v) => +v.toFixed(1))]);
  map.push([+end.md.toFixed(1), ...pt(end.md).map((v) => +v.toFixed(1))]);
  return `<svg viewBox="0 0 ${W} ${height}" role="img" aria-label="Цооногийн бүтэц" data-path='${JSON.stringify(map)}'>${p.join("")}</svg>`;
}

function weightedCu(assays, min = 0) {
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
function mergeLithology(rows) {
  const merged = [];
  for (const r of rows) {
    const last = merged.at(-1);
    if (last && last.lith === r.lith && Math.abs(last.to - r.from) < 0.5) last.to = r.to;
    else merged.push({ ...r });
  }
  return merged;
}

const summaries = new Map(); // holeId -> loaded details (compare, print)
let current = null;

function infoListHtml(h) {
  const a = h.attributes;
  return `
    <h4 class="section-title">Үндсэн мэдээлэл</h4>
    <div class="kv-list">
      <div class="kv"><span>Талбай</span><b>${escapeHtml(h.project.label)}</b></div>
      <div class="kv"><span>Амсрын өндөр (RL)</span><b>${fmt(a.RL, 1)} м</b></div>
      <div class="kv"><span>Олборлогдсон дээд хэсэг</span><b>${fmt(h.surfaceMd, 0)} м</b></div>
      <div class="kv"><span>Эхэлсэн огноо</span><b>${dateText(a.STARTDATE)}</b></div>
      <div class="kv"><span>Хазайлтын хэмжилт</span><b>${h.surveyed ? "Тийм" : "Үгүй"}</b></div>
      <div class="kv"><span>Ёроолын өндөр</span><b>${h.bottomZ === null ? "—" : `${fmt(h.bottomZ, 0)} м`}</b></div>
      <div class="kv"><span>Хамгийн их Cu</span><b>${h.maxCu ? `${fmt(h.maxCu, 2)} %` : "—"}</b></div>
      <div class="kv"><span>Cu ≥ 0.4 % хэсэг</span><b>${h.ore.length ? `${fmt(h.ore.length, 0)} м · ${fmt(h.ore.mean, 2)} %` : "—"}</b></div>
      <div class="kv"><span>Сорьцын тоо</span><b>${fmt(h.details.assays.length, 0)}</b></div>
      <div class="kv"><span>Чулуулгийн давхарга</span><b>${fmt(h.lith.length, 0)}</b></div>
      <div class="kv"><span>Зонхилох чулуулаг</span><b>${escapeHtml(h.rock)}</b></div>
    </div>`;
}

function topCuHtml(rows) {
  if (!rows.length) return `<p class="muted">Агуулгын мэдээлэл алга.</p>`;
  return `<div class="layer-list">${rows
    .map(
      (r) => `
      <div class="layer-row">
        <span class="lith-chip" style="--c:${cssColor(cuColor(r.cu))}"></span>
        <span class="code">${fmt(r.cu, 2)}%</span>
        <span class="name">${r.mo !== null ? `Mo ${fmt(r.mo, 3)}%` : ""}</span>
        <span class="range">${fmt(r.from, 0)}–${fmt(r.to, 0)} м</span>
      </div>`,
    )
    .join("")}</div>`;
}

function lithListHtml(rows) {
  if (!rows.length) return `<p class="muted">Литологийн мэдээлэл алга.</p>`;
  return `<div class="layer-list">${rows
    .map(
      (r) => `
      <div class="layer-row">
        <span class="lith-chip" style="--c:${cssColor(lithColor(r.lith))}"></span>
        <span class="code">${escapeHtml(r.lith ?? "?")}</span>
        <span class="name">${escapeHtml(LITH_NAMES[r.lith] ?? shortText(r.remarks))}</span>
        <span class="range">${fmt(r.from, 0)}–${fmt(r.to, 0)} м</span>
      </div>`,
    )
    .join("")}</div>`;
}

/** Rock with the greatest total length in the hole. */
function dominantRock(rows) {
  const total = new Map();
  for (const r of rows) total.set(r.lith, (total.get(r.lith) ?? 0) + (r.to - r.from));
  const [code] = [...total.entries()].sort((x, y) => y[1] - x[1])[0] ?? [];
  return code ? (LITH_NAMES[code] ? `${LITH_NAMES[code]} (${code})` : code) : "—";
}

async function showHole(holeId, { view, drill, attributes = {}, clickedCollar = null, zoom = false }) {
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
  setRight(holeId, `<i class="dot" style="--c:${cssColor(project.color)}"></i>${escapeHtml(project.label)}`, `<p class="muted">Ачаалж байна…</p>`);
  const surfacePanel = document.createElement("section");
  surfacePanel.className = "collar-surface";
  rightBody.append(surfacePanel);
  renderCollarSurface(surfacePanel, holeId, collarPoint);
  columnCard.hidden = false;
  syncLeftColumn();
  setLegendFolded(true);
  reveal(columnCard);
  reveal(rightBody.closest(".card"));
  columnBody.innerHTML = `<p class="muted">Ачаалж байна…</p>`;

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
  const a = details.hole?.attributes ?? attributes;
  const stations = details.hole?.stations;
  const depth = Math.max(a.DEPTH ?? 0, stations?.at(-1)?.md ?? 0, details.assays.at(-1)?.to ?? 0, details.lithology.at(-1)?.to ?? 0);
  const surfaceMd = details.hole?.surfaceMd ?? 0;
  const proj = projectOf(a.PROJECT);
  const cu = weightedCu(details.assays);
  const ore = weightedCu(details.assays, 0.4);
  const maxCu = details.assays.reduce((m, r) => Math.max(m, r.cu), 0);
  const collar = stations?.[0];
  const last = stations?.at(-1);

  // Left: strip log
  const lithRows = mergeLithology(details.lithology);
  columnBody.innerHTML = `
    <div class="strip-log">${holeColumn({ depth: depth || 1, surfaceMd, lithology: details.lithology, assays: details.assays, stations })}</div>
    <div class="cu-scale"><b>Cu %</b>${CU_CLASSES.map((c) => `<span style="--c:${cssColor(c.color)}">${c.label}</span>`).join("")}</div>
    ${
      lithRows.length
        ? `<div class="layer-list">${lithRows
            .map(
              (r) => `
        <div class="layer-row">
          <span class="lith-chip" style="--c:${cssColor(lithColor(r.lith))}"></span>
          <span class="code">${escapeHtml(r.lith ?? "?")}</span>
          <span class="name">${escapeHtml(LITH_NAMES[r.lith] ?? shortText(r.remarks))}</span>
          <span class="range">${fmt(r.from, 0)}–${fmt(r.to, 0)} м</span>
        </div>`,
            )
            .join("")}</div>`
        : `<p class="muted">Литологийн мэдээлэл алга.</p>`
    }`;

  linkDepth(columnBody.querySelector(".strip-log svg"), { view, holeId, stations, lithology: details.lithology, assays: details.assays });

  // Right: everything else
  const lith = mergeLithology(details.lithology);
  const topCu = [...details.assays].sort((x, y) => y.cu - x.cu).slice(0, 8);
  const summary = {
    holeId,
    attributes: a,
    project: proj,
    depth: depth || 1,
    surfaceMd,
    details,
    cu,
    ore,
    maxCu,
    lith,
    topCu,
    bottomZ: last?.z ?? null,
    rock: dominantRock(lith),
    surveyed: Boolean(details.hole?.surveyed),
  };
  summaries.set(holeId, summary);
  current = summary;

  rightSubtitle.innerHTML = `<i class="dot" style="--c:${cssColor(proj.color)}"></i>${escapeHtml(proj.label)}${a.HOLE_STATUS ? ` · ${escapeHtml(statusText(a.HOLE_STATUS))}` : ""}`;
  rightBody.innerHTML = `
    <dl class="hole-metrics">
      <div class="hole-metric"><dt>Гүн</dt><dd>${fmt(depth, 0)}<small> м</small></dd></div>
      <div class="hole-metric"><dt>Дундаж Cu</dt><dd>${cu.mean === null ? '<span class="no-sample">Сорьц алга</span>' : `${fmt(cu.mean, 2)}<small> %</small>`}</dd></div>
      <div class="hole-year"><dt>Өрөмдсөн он</dt><dd>${year(a.STARTDATE)}</dd></div>
    </dl>
    <div class="action-row">
      <calcite-button data-act="zoom" icon-start="magnifying-glass-plus" scale="s" appearance="outline">Ойртох</calcite-button>
      <calcite-button data-act="print" icon-start="print" scale="s" appearance="outline">PDF тайлан</calcite-button>
      <calcite-button data-act="compare" icon-start="compare" scale="s" appearance="outline">${compareLabel(holeId)}</calcite-button>
    </div>
    ${infoListHtml(summary)}
    <h4 class="section-title">Cu өндөр интервалууд</h4>
    ${topCuHtml(topCu)}`;

  rightBody.querySelector(".action-row").after(surfacePanel);
  rightBody.querySelector('[data-act="zoom"]').addEventListener("click", zoomTo);
  rightBody.querySelector('[data-act="print"]').addEventListener("click", () => printReport(summary));
  rightBody.querySelector('[data-act="compare"]').addEventListener("click", () => addToCompare(summary));
}

/* ------------------------------------------------------------------ */
/* Hover card                                                          */
/* ------------------------------------------------------------------ */

function tipHtml(graphic) {
  const a = graphic.attributes ?? {};
  if (a.bodyNumber) {
    return `
      <div class="tip-head"><i class="dot" style="--c:${cssColor(SHELLS[a.shellIndex].color)}"></i><b>${bodyLabel(a)}</b></div>
      <div class="tip-row"><span>Дундаж Cu</span><b>${fmt(a.meanCu, 2)} %</b></div>
      <div class="tip-foot">Дарж дэлгэрэнгүйг харах</div>`;
  }
  const proj = projectOf(a.PROJECT);
  const lines = [];
  if (a.DEPTH !== undefined && a.DEPTH !== null && a.FROM === undefined) lines.push(["Гүн", `${fmt(a.DEPTH, 0)} м`]);
  if (a.RL !== undefined && a.RL !== null) lines.push(["Амсрын өндөр", `${fmt(a.RL, 0)} м`]);
  if (a.STARTDATE) lines.push(["Өрөмдсөн", year(a.STARTDATE)]);
  if (a.CU !== undefined && a.CU !== null) lines.push(["Cu", `${fmt(a.CU, 3)} % (${fmt(a.FROM, 0)}–${fmt(a.TO, 0)} м)`]);
  if (a.LITH) lines.push(["Чулуулаг", `${LITH_NAMES[a.LITH] ?? a.LITH} (${fmt(a.FROM, 0)}–${fmt(a.TO, 0)} м)`]);
  if (a.MINED) lines.push(["Олборлогдсон", `${fmt(a.MINED, 0)} м`]);
  return `
    <div class="tip-head"><i class="dot" style="--c:${cssColor(proj.color)}"></i><b>${escapeHtml(a.HOLEID ?? "")}</b><span>${escapeHtml(proj.label)}</span></div>
    ${lines.map(([k, v]) => `<div class="tip-row"><span>${k}</span><b>${escapeHtml(v)}</b></div>`).join("")}
    <div class="tip-foot">Дарж дэлгэрэнгүйг харах</div>`;
}

/* ------------------------------------------------------------------ */
/* Depth link: strip log (left) <-> the selected hole in the map       */
/* ------------------------------------------------------------------ */

/** Starts the link for the shown hole: hover the strip log or the 3D hole. */
function linkDepth(svg, { view, holeId, stations, lithology, assays }) {
  if (!svg || !stations?.length) return;
  const map = JSON.parse(svg.dataset.path || "[]");
  if (map.length < 2) return;
  // Stations in the view's coordinates, for the map -> depth direction
  const merc = stations.map((s) => {
    const [x, y] = utmToMercator(s.x, s.y);
    return { md: s.md, x, y, z: s.z };
  });
  scrub = { svg, map, view, holeId, stations, merc, lithology, assays, source: null, marker: null };

  const mdAtY = (y) => {
    let best = map[0];
    for (const row of map) if (Math.abs(row[2] - y) < Math.abs(best[2] - y)) best = row;
    return best[0];
  };
  svg.addEventListener("pointermove", (event) => {
    const ctm = svg.getScreenCTM();
    if (!ctm) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(ctm.inverse());
    showDepth(mdAtY(point.y), "log");
  });
  svg.addEventListener("pointerleave", () => hideDepth());
}

/** Depth along the selected hole nearest to a 3D map point. */
function mdAtMapPoint(point) {
  const { merc } = scrub;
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

function depthLabel(md, { lithology, assays }) {
  const rock = lithology.find((r) => md >= r.from && md < r.to)?.lith;
  const cu = assays.find((r) => md >= r.from && md < r.to)?.cu;
  return [`${fmt(md, 0)} м`, rock, cu !== undefined ? `Cu ${fmt(cu, 2)} %` : null].filter(Boolean).join(" · ");
}

function markLogDepth(svg, x, y, label) {
  const width = svg.viewBox.baseVal.width;
  let g = svg.querySelector(".scrub");
  if (!g) {
    g = document.createElementNS("http://www.w3.org/2000/svg", "g");
    g.setAttribute("class", "scrub");
    svg.append(g);
  }
  const textX = x > width * 0.55 ? x - 16 : x + 16;
  g.innerHTML = `<line x1="0" x2="${width}" y1="${y}" y2="${y}"/>
    ${x === null ? "" : `<circle cx="${x}" cy="${y}" r="6"/>`}
    <text x="${textX}" y="${y - 7}" text-anchor="${x > width * 0.55 ? "end" : "start"}">${escapeHtml(label)}</text>`;
}

/** Marker at a depth on both the strip log and the map. */
function showDepth(md, source) {
  if (!scrub) return;
  scrub.source = source;
  const label = depthLabel(md, scrub);
  const { svg, map } = scrub;
  let row = map[0];
  for (const r of map) if (Math.abs(r[0] - md) < Math.abs(row[0] - md)) row = r;
  markLogDepth(svg, row[1], row[2], label);

  // Map: a dot on the hole with the same label
  const p = positionAt(scrub.stations, md);
  const [mx, my] = utmToMercator(p.x, p.y);
  const geometry = new Point({ x: mx, y: my, z: p.z, spatialReference: { wkid: 3857 } });
  const is3d = scrub.view.type === "3d";
  const symbol = is3d
    ? {
        type: "point-3d",
        symbolLayers: [
          { type: "icon", resource: { primitive: "circle" }, size: 15, material: { color: [255, 255, 255] }, outline: { color: SELECT_GLOW.slice(0, 3), size: 3 } },
        ],
      }
    : { type: "simple-marker", size: 13, color: "white", outline: { color: SELECT_GLOW.slice(0, 3), width: 3 } };
  const text = is3d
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
  scrub.svg.querySelector(".scrub")?.remove();
  if (scrub.marker) selectionLayer?.removeMany(scrub.marker);
  scrub.marker = null;
  scrub.source = null;
}

function setupHover(view, container, hoverLayers) {
  let busy = false;
  let last = null;
  let lastKey = null;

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
      if (!hit) hide();
      else {
        const key = `${hit.graphic.layer?.id}:${hit.graphic.getObjectId?.() ?? hit.graphic.uid}`;
        if (key !== lastKey) tip.innerHTML = tipHtml(hit.graphic);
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
let viewElementsRef = [];
let drillRef = null;

/** Selects a hole by name (search box): details on both sides + zoom. */
export async function selectHole(holeId) {
  const el = viewElementsRef.find((element) => !element.hidden);
  if (!el || !drillRef) return;
  await el.viewOnReady();
  if (el.hidden) return;
  showHole(holeId, { view: el.view, drill: drillRef, zoom: true });
}

export function setupDetails(viewElements, drill, drillLayers, { collars, geology, openHoleView }) {
  viewElementsRef = viewElements;
  drillRef = drill;
  overview = drill.getCollars;
  drillLayersRef = [...new Set([...drillLayers, drill.minedOut, drill.lithology, drill.names, drill.ticks].filter(Boolean))];
  clearButton.addEventListener("click", showOverview);
  reactiveUtils.watch(() => visibleBodies(geology), updateBodyPicker);
  showOverview();
  onFilterChange(() => renderOverview());

  for (const el of viewElements) {
    el.viewOnReady().then(() => {
      const view = el.view;
      const is2d = view.type === "2d";
      if (is2d) view.graphics.add(collarRing);
      const clickableLayers = is2d ? [collars] : [...drillLayers, ...geology.bodyLayers];
      view.popupEnabled = false;
      setupHover(view, el, () => clickableLayers.filter((layer) => is2d || layer.visible));
      view.on("click", async (event) => {
        if (el.hidden || isDrawing()) return;
        const id = ++clickId;
        const { results } = await view.hitTest(event, { include: clickableLayers });
        if (id !== clickId || el.hidden || isDrawing()) return;
        const hit = results.find((r) => r.type === "graphic" && clickableLayers.includes(r.graphic.layer));
        if (!hit) return;
        const { graphic } = hit;
        if (geology.bodyLayers.includes(graphic.layer)) {
          tip.hidden = true;
          showBody(graphic, view, geology);
          return;
        }
        let attributes = graphic.attributes ?? {};
        if (!attributes.HOLEID) {
          const { features } = await graphic.layer.queryFeatures({
            objectIds: [graphic.getObjectId()],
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
        const clickedCollar = graphic.layer === collars ? graphic.geometry : null;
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
  const left = document.querySelector(".side.left");
  const any = [...left.children].some((card) => !card.hidden);
  document.querySelector(".columns").classList.toggle("no-left", !any);
}

/* ------------------------------------------------------------------ */
/* Compare two holes                                                   */
/* ------------------------------------------------------------------ */

const tray = document.getElementById("compare-tray");
const compareView = document.getElementById("compare-view");
const compareList = []; // up to two summaries

function compareLabel(holeId) {
  if (!compareList.length) return "Харьцуулах";
  if (compareList.some((h) => h.holeId === holeId)) return "Сонгогдсон";
  return `${compareList[0].holeId}-тэй харьцуулах`;
}

function renderTray() {
  if (!compareList.length) {
    tray.hidden = true;
    return;
  }
  tray.hidden = false;
  tray.innerHTML = `
    <calcite-icon icon="compare" scale="s"></calcite-icon>
    <span>Харьцуулах: <b>${escapeHtml(compareList[0].holeId)}</b> — өөр цооног сонгоод «харьцуулах» дарна уу</span>
    <button type="button" class="round-button small" title="Болих"><calcite-icon icon="x" scale="s"></calcite-icon></button>`;
  tray.querySelector("button").addEventListener("click", () => {
    compareList.length = 0;
    renderTray();
    refreshCompareButton();
  });
}

function refreshCompareButton() {
  const button = rightBody.querySelector('[data-act="compare"]');
  if (button && current) button.textContent = compareLabel(current.holeId);
}

function addToCompare(summary) {
  if (compareList.some((h) => h.holeId === summary.holeId)) return;
  compareList.push(summary);
  if (compareList.length === 2) {
    openCompare(compareList[0], compareList[1]);
    compareList.length = 0;
  }
  renderTray();
  refreshCompareButton();
}

function compareColumnHtml(h, scaleDepth) {
  const a = h.attributes;
  const row = (label, value) => `<div class="kv"><span>${label}</span><b>${value}</b></div>`;
  return `
    <div class="compare-col">
      <div class="compare-title"><i class="dot" style="--c:${cssColor(h.project.color)}"></i><b>${escapeHtml(h.holeId)}</b><span>${escapeHtml(h.project.label)}</span></div>
      <div class="kv-list">
        ${row("Гүн", `${fmt(h.depth, 0)} м`)}
        ${row("Амсрын өндөр", `${fmt(a.RL, 0)} м`)}
        ${row("Өрөмдсөн он", year(a.STARTDATE))}
        ${row("Дундаж Cu", h.cu.mean === null ? "—" : `${fmt(h.cu.mean, 2)} %`)}
        ${row("Хамгийн их Cu", h.maxCu ? `${fmt(h.maxCu, 2)} %` : "—")}
        ${row("Cu ≥ 0.4 % хэсэг", h.ore.length ? `${fmt(h.ore.length, 0)} м` : "—")}
        ${row("Зонхилох чулуулаг", escapeHtml(h.rock))}
      </div>
      <div class="strip-log">${holeColumn({
        depth: h.depth,
        surfaceMd: h.surfaceMd,
        lithology: h.details.lithology,
        assays: h.details.assays,
        stations: h.details.hole?.stations,
        scaleDepth,
      })}</div>
    </div>`;
}

function openCompare(first, second) {
  const scaleDepth = Math.max(1, first.depth, second.depth);
  compareView.innerHTML = `
    <header class="compare-head">
      <div><h3>Цооног харьцуулах</h3></div>
      <button type="button" class="round-button small" title="Хаах"><calcite-icon icon="x" scale="s"></calcite-icon></button>
    </header>
    <label class="compare-depth">
      <span id="compare-depth-label">Хэмжсэн гүн</span>
      <input type="range" aria-labelledby="compare-depth-label" min="0" max="${Math.ceil(scaleDepth)}" step="1" value="0">
      <output>0 м</output>
    </label>
    <div class="compare-body">
      ${compareColumnHtml(first, scaleDepth)}
      ${compareColumnHtml(second, scaleDepth)}
    </div>
    <div class="cu-scale compare-scale"><b>Cu %</b>${CU_CLASSES.map((c) => `<span style="--c:${cssColor(c.color)}">${c.label}</span>`).join("")}</div>`;
  compareView.hidden = false;
  const slider = compareView.querySelector(".compare-depth input");
  const value = compareView.querySelector(".compare-depth output");
  const logs = [...compareView.querySelectorAll(".strip-log svg")].map((svg, index) => {
    const path = JSON.parse(svg.dataset.path);
    const [, x, top] = path[0];
    const span = svg.viewBox.baseVal.height - top - 24;
    return { svg, x, top, span, depth: path.at(-1)[0], details: [first, second][index].details };
  });
  const showComparedDepth = (depth) => {
    const md = Math.min(scaleDepth, Math.max(0, Math.round(depth)));
    slider.value = md;
    value.textContent = `${fmt(md, 0)} м`;
    for (const { svg, x, top, span, depth: end, details } of logs) {
      const below = md > end;
      const label = below ? `${fmt(md, 0)} м · —` : depthLabel(md, details);
      markLogDepth(svg, below ? null : x, top + (md / scaleDepth) * span, label);
    }
  };
  slider.addEventListener("input", () => showComparedDepth(slider.valueAsNumber));
  for (const { svg, top, span } of logs) {
    svg.addEventListener("pointermove", (event) => {
      if (event.pointerType === "touch") return;
      const transform = svg.getScreenCTM();
      if (!transform) return;
      const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(transform.inverse());
      showComparedDepth(((point.y - top) / span) * scaleDepth);
    });
  }
  showComparedDepth(0);
  compareView.querySelector(".compare-head button").addEventListener("click", () => (compareView.hidden = true));
}

/* ------------------------------------------------------------------ */
/* One-page report (print / save as PDF)                               */
/* ------------------------------------------------------------------ */

const REPORT_CSS = `
  @page { size: A4 portrait; margin: 12mm; }
  .print-btn { position: fixed; top: 12px; right: 12px; padding: 8px 14px; border: 0; border-radius: 8px; background: #00947d; color: #fff; font: 600 13px "Segoe UI", Arial, sans-serif; cursor: pointer; }
  @media print { .print-btn { display: none; } }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: "Segoe UI", Arial, sans-serif; color: #15302a; font-size: 10.5px; }
  header { display: flex; align-items: center; gap: 14px; padding-bottom: 8px; border-bottom: 3px solid #00947d; }
  header img { height: 46px; }
  header h1 { margin: 0; font-size: 15px; color: #00947d; }
  header p { margin: 2px 0 0; color: #5d736e; }
  header .date { margin-left: auto; text-align: right; color: #5d736e; }
  .title { display: flex; align-items: baseline; gap: 10px; margin: 12px 0 8px; }
  .title h2 { margin: 0; font-size: 20px; }
  .dot { display: inline-block; width: 10px; height: 10px; border-radius: 50%; background: var(--c); margin-right: 5px; }
  .stats { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; margin-bottom: 10px; }
  .stat { border: 1px solid #dbe6e2; border-radius: 6px; padding: 6px 8px; background: #f3f8f6; }
  .stat b { display: block; font-size: 14px; }
  .stat span { color: #5d736e; font-size: 9.5px; }
  .grid { display: grid; grid-template-columns: 255px 1fr; gap: 16px; }
  h4 { margin: 10px 0 4px; font-size: 10px; letter-spacing: .08em; text-transform: uppercase; color: #42605a; }
  .kv { display: flex; justify-content: space-between; padding: 3px 0; border-bottom: 1px solid #e6eeeb; }
  .kv span { color: #42605a; }
  table { width: 100%; border-collapse: collapse; }
  td, th { padding: 3px 4px; border-bottom: 1px solid #e6eeeb; text-align: left; }
  th { color: #5d736e; font-weight: 600; font-size: 9.5px; }
  .chip { display: inline-block; width: 18px; height: 10px; border-radius: 2px; background: var(--c); vertical-align: middle; }
  svg { width: 100%; height: auto; }
  svg text { font-family: inherit; font-size: 9px; fill: #7a908b; }
  svg .code { font-size: 10px; font-weight: 700; fill: #15302a; }
  svg .leader { stroke: #7a908b; stroke-dasharray: 2 2; }
  svg .track { fill: #f3f8f6; }
  svg .surface { stroke: #00947d; stroke-dasharray: 4 3; }
  svg .surface-text { fill: #00947d; font-weight: 700; }
  svg .ghost-text { font-style: italic; }
  .legend { display: flex; flex-wrap: wrap; gap: 4px 10px; color: #5d736e; font-size: 9px; }
  footer { margin-top: 12px; padding-top: 6px; border-top: 1px solid #dbe6e2; color: #7a908b; font-size: 9px; }
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
`;

function printReport(h) {
  const a = h.attributes;
  const today = new Date().toLocaleDateString("mn-MN");
  const stat = (value, label) => `<div class="stat"><b>${value}</b><span>${label}</span></div>`;
  const lithRows = h.lith
    .map(
      (r) =>
        `<tr><td><span class="chip" style="--c:${cssColor(lithColor(r.lith))}"></span></td><td><b>${escapeHtml(r.lith ?? "?")}</b></td><td>${escapeHtml(
          LITH_NAMES[r.lith] ?? shortText(r.remarks),
        )}</td><td>${fmt(r.from, 1)}–${fmt(r.to, 1)} м</td></tr>`,
    )
    .join("");
  const cuRows = h.topCu
    .map(
      (r) =>
        `<tr><td><span class="chip" style="--c:${cssColor(cuColor(r.cu))}"></span></td><td><b>${fmt(r.cu, 3)} %</b></td><td>${
          r.mo !== null ? `Mo ${fmt(r.mo, 4)} %` : ""
        }</td><td>${fmt(r.from, 1)}–${fmt(r.to, 1)} м</td></tr>`,
    )
    .join("");
  const html = `<!doctype html><html lang="mn"><head><meta charset="utf-8"><title>${escapeHtml(h.holeId)} — цооногийн тайлан</title><style>${REPORT_CSS}</style></head>
  <body>
    <header>
      <img src="${location.origin}/erdenet-logo.png" alt="">
      <div><h1>“ЭРДЭНЭТ ҮЙЛДВЭР” ТӨҮГ</h1><p>Геологийн мэдээллийн систем · Цооногийн тайлан</p></div>
      <div class="date">Хэвлэсэн: ${today}</div>
    </header>
    <div class="title"><h2>${escapeHtml(h.holeId)}</h2><span><i class="dot" style="--c:${cssColor(h.project.color)}"></i>${escapeHtml(h.project.label)}${
      a.HOLE_STATUS ? ` · ${escapeHtml(statusText(a.HOLE_STATUS))}` : ""
    }</span></div>
    <div class="stats">
      ${stat(`${fmt(h.depth, 0)} м`, "Гүн")}
      ${stat(h.cu.mean === null ? "—" : `${fmt(h.cu.mean, 2)} %`, "Дундаж Cu")}
      ${stat(h.maxCu ? `${fmt(h.maxCu, 2)} %` : "—", "Хамгийн их Cu")}
      ${stat(h.ore.length ? `${fmt(h.ore.length, 0)} м` : "—", "Cu ≥ 0.4 % хэсэг")}
      ${stat(year(a.STARTDATE), "Өрөмдсөн он")}
    </div>
    <div class="grid">
      <div>
        <h4>Цооногийн бүтэц</h4>
        ${holeColumn({ depth: h.depth, surfaceMd: h.surfaceMd, lithology: h.details.lithology, assays: h.details.assays, stations: h.details.hole?.stations })}
        <div class="legend"><b>Cu %</b>${CU_CLASSES.map((c) => `<span><span class="chip" style="--c:${cssColor(c.color)}"></span> ${c.label}</span>`).join("")}</div>
      </div>
      <div>
        <h4>Үндсэн мэдээлэл</h4>
        <div class="kv"><span>Амсрын өндөр (RL)</span><b>${fmt(a.RL, 1)} м</b></div>
        <div class="kv"><span>Ёроолын өндөр</span><b>${h.bottomZ === null ? "—" : `${fmt(h.bottomZ, 0)} м`}</b></div>
        <div class="kv"><span>Олборлогдсон дээд хэсэг</span><b>${fmt(h.surfaceMd, 0)} м</b></div>
        <div class="kv"><span>Эхэлсэн огноо</span><b>${dateText(a.STARTDATE)}</b></div>
        <div class="kv"><span>Хазайлтын хэмжилт</span><b>${h.surveyed ? "Тийм" : "Үгүй"}</b></div>
        <div class="kv"><span>Сорьцын тоо</span><b>${fmt(h.details.assays.length, 0)}</b></div>
        <div class="kv"><span>Зонхилох чулуулаг</span><b>${escapeHtml(h.rock)}</b></div>
        <h4>Чулуулгийн давхарга</h4>
        <table><tr><th></th><th>Код</th><th>Чулуулаг</th><th>Гүн</th></tr>${lithRows || `<tr><td colspan="4">Мэдээлэл алга</td></tr>`}</table>
        <h4>Cu өндөр интервалууд</h4>
        <table><tr><th></th><th>Cu</th><th>Mo</th><th>Гүн</th></tr>${cuRows || `<tr><td colspan="4">Мэдээлэл алга</td></tr>`}</table>
      </div>
    </div>
    <footer>Эх сурвалж: цооногийн мэдээллийн сан (collar, survey, литологи, assay composite). Гүн нь амсраас хэмжсэн урт (MD).</footer>
    <button class="print-btn" onclick="print()">Хэвлэх / PDF хадгалах</button>
  </body></html>`;
  // Own tab with its own process (noopener, blob URL): printing it never
  // blocks or crashes the map page with its 3D scene.
  const url = URL.createObjectURL(new Blob([t(html)], { type: "text/html;charset=utf-8" }));
  const link = Object.assign(document.createElement("a"), { href: url, target: "_blank", rel: "noopener" });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
