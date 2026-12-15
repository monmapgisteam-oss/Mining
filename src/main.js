import "./style.css";

// Calcite UI
import "@esri/calcite-components/components/calcite-icon";
import "@esri/calcite-components/components/calcite-segmented-control";
import "@esri/calcite-components/components/calcite-segmented-control-item";
import "@esri/calcite-components/components/calcite-action";
import "@esri/calcite-components/components/calcite-panel";
import "@esri/calcite-components/components/calcite-label";
import "@esri/calcite-components/components/calcite-slider";
import "@esri/calcite-components/components/calcite-switch";
import "@esri/calcite-components/components/calcite-checkbox";
import "@esri/calcite-components/components/calcite-button";

// ArcGIS Maps SDK components (2D/3D view + tools)
import "@arcgis/map-components/components/arcgis-map";
import "@arcgis/map-components/components/arcgis-scene";
import "@arcgis/map-components/components/arcgis-basemap-gallery";
import "@arcgis/map-components/components/arcgis-layer-list";
import "@arcgis/map-components/components/arcgis-distance-measurement-2d";
import "@arcgis/map-components/components/arcgis-area-measurement-2d";
import "@arcgis/map-components/components/arcgis-direct-line-measurement-3d";
import "@arcgis/map-components/components/arcgis-area-measurement-3d";
import "@arcgis/map-components/components/arcgis-time-bar";
import "@arcgis/map-components/components/arcgis-time-bar-slider";
import "@arcgis/map-components/components/arcgis-elevation-profile";
import "@arcgis/map-components/components/arcgis-slice";

import esriConfig from "@arcgis/core/config";
import Map from "@arcgis/core/Map";
import Graphic from "@arcgis/core/Graphic";
import Point from "@arcgis/core/geometry/Point";
import Multipoint from "@arcgis/core/geometry/Multipoint";
import * as reactiveUtils from "@arcgis/core/core/reactiveUtils";
import { createMiningLayers, GEO_DATA_GROUP_ID, RASTER_GROUP_ID } from "./layers.js";
import { setupRasterPreview } from "./rasterPreview.js";
import { createDrillholeLayers, getDrillingTimeExtent } from "./drillholes.js";
import { focusCut, setActiveView, setTimeExtent, setToolContext, SKETCH_LAYER_ID, toggleTool } from "./tools.js";
import { collarRenderer } from "./projects.js";
import { setupDetails, selectHole, syncLeftColumn, clearBodySelection } from "./details.js";
import { setupSearch } from "./search.js";
import { createLegend } from "./legend.js";
import { setFilterDrill, applyFilters, filterState } from "./filters.js";
import { setupHeaderFilters } from "./headerFilters.js";
import { setupGroundControl } from "./groundControl.js";
import { setupSplitters } from "./splitters.js";
import { setupI18n } from "./i18n.js";
import { setupAuth } from "./auth.js";
import { createGeologyModel } from "./gradeShell.js";
import { isDrillholesOnly, setDrillholesOnly } from "./isolate.js";
import { utmToMercator } from "./utm.js";

// Optional ArcGIS Location Platform API key (see .env.example)
const apiKey = import.meta.env.VITE_ARCGIS_API_KEY;
if (apiKey) esriConfig.apiKey = apiKey;

// Default extent: mine site (boreholes, profiles, stockpiles)
const INITIAL_CENTER = [104.135, 49.012];
const INITIAL_ZOOM = 14;

// One Map shared by both views, so layers and the basemap chosen in the
// gallery stay the same when switching between 2D and 3D.
const map = new Map({
  basemap: "satellite",
  ground: "world-elevation",
  layers: createMiningLayers(),
});

// Allow looking at the drillholes from below the surface.
map.ground.navigationConstraint = { type: "none" };
// Half see-through from the start: the holes and the bodies below show
// through the imagery.
map.ground.opacity = 0.6;

const view2d = document.getElementById("map-2d");
const view3d = document.getElementById("map-3d");

for (const el of [view2d, view3d]) {
  el.map = map;
  el.center = INITIAL_CENTER;
  el.zoom = INITIAL_ZOOM;
}

// Underground look: when the camera goes below the terrain, swap the sky
// for an earth-coloured background (as in the reference design).
const UNDERGROUND_COLOR = [138, 126, 96, 1];

view3d.viewOnReady().then(() => {
  const view = view3d.view;
  const updateEnvironment = () => {
    const position = view.camera?.position;
    const sampler = view.groundView?.elevationSampler;
    if (!position || !sampler || isDrillholesOnly()) return;
    const groundZ = sampler.elevationAt(position.x, position.y);
    // While terrain tiles load the sampler returns a no-data value (~3.4e38).
    const valid = Number.isFinite(groundZ) && Math.abs(groundZ) < 1e6;
    const underground = valid && position.z < groundZ;
    if (view.environment.atmosphereEnabled === !underground) return;
    view.environment.atmosphereEnabled = !underground;
    view.environment.starsEnabled = !underground;
    view.environment.background = underground ? { type: "color", color: UNDERGROUND_COLOR } : null;
  };
  reactiveUtils.watch(() => view.camera, updateEnvironment);
  reactiveUtils.watch(() => view.groundView?.elevationSampler, updateEnvironment);
  // Re-check once terrain has loaded, since the camera may not move again.
  reactiveUtils.watch(() => view.updating, updateEnvironment);
});

// Drillholes: surveyed traces, lithology and Cu intervals (drillhole database
// from the "Collar" web map)
const collars = map.findLayerById("collars");
const drillGroup = map.layers.find((layer) => layer.title === "Цооног");
const geoData = map.findLayerById(GEO_DATA_GROUP_ID);
const rasterGroup = map.findLayerById(RASTER_GROUP_ID);

const drill = createDrillholeLayers(collars, map.ground);
const { traces, minedOut, names, ticks, lithology, assays } = drill;
drillGroup.addMany([minedOut, traces, lithology, assays, ticks, names], 0);
setFilterDrill(drill);
// All holes visible to start with; gives the count for the legend.
applyFilters().catch((error) => console.error("Цооногийн тоо", error));

// Geological model: Cu grade shells + pre-mining surface (computed in the
// browser when first switched on)
const geology = createGeologyModel({
  getSamples: drill.getAssaySamples,
  getCollars: drill.getCollars,
  ground: map.ground,
});
drillGroup.add(geology);

// "Geological model" look (3D settings button): bodies on, see-through
// ground, camera on the whole model. Holes stay as they are.
document.addEventListener("geology-view", async () => {
  if (!view3d.ready) return;
  const view = view3d.view;
  setDrillholesOnly(view, false);
  map.ground.layers.forEach((layer) => (layer.visible = true));
  map.ground.opacity = Math.min(map.ground.opacity, 0.35);
  map.ground.navigationConstraint = { type: "none" };
  geology.visible = true;
  const extent = await geology.whenBuilt();
  if (extent) view.goTo({ target: extent.clone().expand(1.2), tilt: 72, heading: 20 }).catch(() => {});
});

// Collars: the four areas of the Collar web map (Firefly symbols)
collars.renderer = collarRenderer();

// Filter the 2D layer views without changing the shared layers' 3D settings.
view2d.viewOnReady().then(() => {
  const view = view2d.view;
  const configure2dLayer = (layerView) => {
    const { layer } = layerView;
    if (layer === collars || layer === drillGroup) {
      layerView.visible = true;
      return;
    }
    if (layer.id === SKETCH_LAYER_ID || layer === geoData || geoData.allLayers.includes(layer)) return;
    if (layer === rasterGroup || layer.parent === rasterGroup) return;
    const operational = map.layers.some((root) => root === layer || root.allLayers?.includes(layer));
    if (operational) layerView.visible = false;
  };
  view.on("layerview-create", ({ layerView }) => configure2dLayer(layerView));
  view.allLayerViews.forEach(configure2dLayer);
});

// Hover card + details on both sides of the map (instead of the popup)
collars.outFields = ["*"];
setupDetails([view2d, view3d], drill, [traces, minedOut, names, ticks, lithology, assays, collars], {
  collars,
  geology,
  openHoleView,
});

// Filterable legend, top left
createLegend(document.getElementById("legend-body"), { traces, assays, lithology, geology });
document.getElementById("legend-head").addEventListener("click", () => {
  document.getElementById("legend-card").classList.toggle("folded");
});

// Legend: hidden at start, opened with its icon in the map toolbar
const legendCard = document.getElementById("legend-card");
const legendAction = document.querySelector('#map-toolbar [data-cmd="legend"]');
function toggleLegend(show = legendCard.hidden) {
  legendCard.hidden = !show;
  if (show) legendCard.classList.remove("folded");
  legendAction.classList.toggle("active", show);
  syncLeftColumn();
  if (show && window.matchMedia("(max-width: 1000px)").matches) {
    legendCard.scrollIntoView({ block: "nearest" });
  }
}
syncLeftColumn();

// Search box in the header
setupSearch(drill.getCollars, async (holeId) => {
  if (view3d.hidden) await openHoleView();
  if (!view3d.hidden) await selectHole(holeId);
}, previewSearchHole);
setupHeaderFilters(document.getElementById("header-filters"), drill);
setupGroundControl(map);
setupSplitters();
setupRasterPreview(rasterGroup, () => view3d.hidden ? view2d : view3d, () => {
  if (isDrillholesOnly()) {
    setDrillholesOnly(view3d.view, false);
    syncChips();
  }
});
setupI18n();
setupAuth();

const initialCollars = drill.getCollars();
{
  const box = document.getElementById("load-status");
  box.innerHTML = '<span class="spinner"></span><b>Цооног ачаалж байна…</b>';
  initialCollars.then(() => {
    box.classList.add("done");
    box.innerHTML = "<b>✓ Бэлэн</b>";
    setTimeout(() => (box.hidden = true), 1500);
  }, () => { box.textContent = "Алдаа гарлаа"; });
}

// "Харуулах" panel folds to its heading (kept between visits; folded on small screens)
{
  const panel = document.getElementById("mode-chips");
  const head = document.getElementById("chips-head");
  const stored = localStorage.getItem("chipsFolded");
  const setFolded = (folded) => {
    panel.classList.toggle("folded", folded);
    head.setAttribute("aria-expanded", String(!folded));
    head.querySelector("calcite-icon").icon = folded ? "chevron-down" : "chevron-up";
  };
  setFolded(stored === null ? window.innerWidth < 1200 : stored === "1");
  head.addEventListener("click", () => {
    const folded = !panel.classList.contains("folded");
    setFolded(folded);
    localStorage.setItem("chipsFolded", folded ? "1" : "0");
  });
}

// Map toolbar folds to 2D/3D (and an open tool's button); remembered.
{
  const toolbar = document.getElementById("map-toolbar");
  const fold = document.getElementById("tb-fold");
  const setFolded = (folded) => {
    toolbar.classList.toggle("folded", folded);
    const label = folded ? "Хэрэгслийг дэлгэх" : "Хэрэгслийг хураах";
    fold.setAttribute("aria-expanded", String(!folded));
    fold.setAttribute("aria-label", label);
    fold.querySelector(".tb-tip").textContent = label;
    fold.querySelector("calcite-icon").icon = folded ? "chevrons-down" : "chevrons-up";
  };
  const stored = localStorage.getItem("toolbarFolded");
  setFolded(stored === null ? window.innerHeight < 700 : stored === "1");
  fold.addEventListener("click", () => {
    const folded = !toolbar.classList.contains("folded");
    setFolded(folded);
    localStorage.setItem("toolbarFolded", folded ? "1" : "0");
  });
}

setToolContext({
  toggleLegend: () => toggleLegend(),
  geology,
  labels: [names, ticks],
  home: (view) => ({ center: INITIAL_CENTER, zoom: INITIAL_ZOOM, ...(view.type === "3d" ? { tilt: 60, heading: 0 } : {}) }),
});



getDrillingTimeExtent(collars)
  .then(setTimeExtent)
  .catch((error) => console.error("Өрөмдлөгийн огноо уншиж чадсангүй", error));

// 2D <-> 3D switch, keeping the current location
const toggle = document.getElementById("view-toggle");

/** 2D / 3D buttons at the top of the map toolbar. */
function markView(mode) {
  toggle.querySelectorAll("[data-view]").forEach((button) => {
    const on = button.dataset.view === mode;
    button.classList.toggle("active", on);
    button.setAttribute("aria-pressed", String(on));
  });
}

let holeViewFrom2d = false;
let saved2dViewpoint = null;
let searchPreview = null;

// Only a temporary 3D drillhole visit returns to the saved map on close.
document.getElementById("detail-clear").addEventListener("click", () => {
  if (holeViewFrom2d) showView("2d");
});
document.addEventListener("body-selected", () => {
  holeViewFrom2d = false;
});

function previewSearchHole(hole) {
  if (hole && searchPreview?.hole === hole) return;
  searchPreview?.view.graphics.remove(searchPreview.graphic);
  const element = view3d.hidden ? view2d : view3d;
  if (!hole || !element.ready || !Number.isFinite(hole.x) || !Number.isFinite(hole.y)) {
    if (searchPreview?.viewpoint) searchPreview.view.viewpoint = searchPreview.viewpoint;
    searchPreview = null;
    return;
  }

  const view = element.view;
  const [x, y] = utmToMercator(hole.x, hole.y);
  const geometry = new Point({ x, y, spatialReference: { wkid: 3857 } });
  const graphic = new Graphic({
    geometry,
    symbol: { type: "simple-marker", size: 19, color: [31, 191, 159, 0.55], outline: { color: "white", width: 2 } },
  });
  let viewpoint = searchPreview?.viewpoint;
  const screen = view.toScreen(geometry);
  if (!screen || screen.x < 32 || screen.x > view.width - 60 || screen.y < 45 || screen.y > view.height - 40) {
    viewpoint ??= view.viewpoint?.clone();
    const orientation = view.type === "3d" ? { heading: view.camera.heading, tilt: view.camera.tilt } : {};
    view.goTo({ target: geometry, scale: view.scale, ...orientation }, { animate: false }).catch(() => {});
  }
  searchPreview = { hole, view, graphic, viewpoint };
  view.graphics.add(graphic);
}

function showView(mode, { focusHole = false } = {}) {
  markView(mode);
  const is3d = mode === "3d";
  const from = is3d ? view2d : view3d;
  const to = is3d ? view3d : view2d;
  if (!to.hidden) return;
  previewSearchHole(null);
  holeViewFrom2d = is3d && focusHole;

  // The map is shared: leaving 3D brings back the layers hidden for it.
  if (!is3d) clearBodySelection();
  if (!is3d && view3d.ready) setDrillholesOnly(view3d.view, false);
  if (!is3d) syncChips?.();

  const fromViewpoint = from.ready ? from.view.viewpoint : null;
  if (is3d) saved2dViewpoint = fromViewpoint?.clone() ?? null;
  const nextViewpoint = is3d ? fromViewpoint : saved2dViewpoint ?? fromViewpoint;
  if (nextViewpoint) to.viewpoint = nextViewpoint.clone();
  from.hidden = true;
  to.hidden = false;
  setActiveView(to, is3d);
  // The ground slider only means something over the 3D terrain.
  document.getElementById("ground-control").hidden = !is3d;

  // Coming from the flat 2D map: tilt the camera so the terrain reads as 3D.
  if (is3d && !focusHole) {
    to.viewOnReady().then(() => {
      if (!to.hidden && !holeViewFrom2d && to.view.camera.tilt < 10) to.view.goTo({ tilt: 65 }).catch(() => {});
    });
  }

  const url = new URL(window.location.href);
  url.searchParams.set("view", mode);
  window.history.replaceState(null, "", url);
}

setActiveView(view2d, false);
markView("2d");

toggle.addEventListener("click", (event) => {
  const button = event.target.closest("[data-view]");
  if (button && !button.classList.contains("active")) showView(button.dataset.view);
});

// Frame the drillholes without waiting for optional geology.
const firstFrame = Promise.all([view3d.viewOnReady(), initialCollars]).then(async ([, holes]) => {
  if (view3d.hidden || holeViewFrom2d || !document.getElementById("detail-clear").hidden || filterState.labelPolygon || geology.visible || rasterGroup.visible) return;
  const points = holes.filter(({ x, y }) => Number.isFinite(x) && Number.isFinite(y)).map(({ x, y }) => utmToMercator(x, y));
  if (points.length < 2) return;
  const extent = new Multipoint({ points, spatialReference: { wkid: 3857 } }).extent;
  if (extent.width || extent.height) {
    await view3d.view.goTo({ target: extent.expand(1.1), tilt: 65, heading: 15 }, { duration: 1500 }).catch(() => {});
  }
});
firstFrame.catch((error) => console.warn("Эхний харагдац", error));

// Stockpiles half see-through: they sit on the pit and would hide the holes
map.layers.find((layer) => layer.title === "Овоолго")?.set("opacity", 0.45);

// Opens with drillholes in 3D; ?view=2d for the collar map.
if (new URLSearchParams(window.location.search).get("view") !== "2d") {
  showView("3d");
}

// Fullscreen for the whole app
const fullscreenButton = document.getElementById("fullscreen");
fullscreenButton.addEventListener("click", () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen();
});
document.addEventListener("fullscreenchange", () => {
  const on = Boolean(document.fullscreenElement);
  fullscreenButton.querySelector("calcite-icon").icon = on ? "full-screen-exit" : "full-screen";
  const label = on ? "Бүтэн дэлгэцээс гарах" : "Дэлгэц дүүргэх";
  fullscreenButton.setAttribute("aria-label", label);
  fullscreenButton.querySelector(".tb-tip").textContent = label;
});

// Light / dark theme (remembered)
const themeButton = document.getElementById("theme-toggle");
function setTheme(dark) {
  document.body.classList.toggle("calcite-mode-dark", dark);
  document.body.classList.toggle("calcite-mode-light", !dark);
  themeButton.querySelector("calcite-icon").icon = dark ? "brightness" : "moon";
  localStorage.setItem("theme", dark ? "dark" : "light");
}
setTheme(localStorage.getItem("theme") === "dark");
themeButton.addEventListener("click", () => setTheme(!document.body.classList.contains("calcite-mode-dark")));

// Show / hide chips above the map: each one switches its content on or
// off on its own, so holes and the geological model can be seen one at a
// time or together. "Газрын зүсэлт" opens the cut tool.
const chips = document.getElementById("mode-chips");
const crumb = document.getElementById("crumb-mode");

async function ensure3d(options) {
  if (view3d.hidden) showView("3d", options);
  await view3d.viewOnReady();
  return view3d.view;
}

async function openHoleView() {
  const view = await ensure3d({ focusHole: true });
  // Let the copied 2D viewpoint land before flying to the hole.
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  return view;
}

// A cut drawn on the 2D map: jump to 3D and look at its holes in depth.
// (After showView's own tilt move, which this one replaces.)
document.addEventListener("cut-show-3d", async () => {
  const view = await ensure3d();
  // The viewpoint copied from 2D lands on the first frames and would cut
  // the move short: wait until the switch has settled.
  await reactiveUtils.whenOnce(() => view.stationary);
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  focusCut(view);
});

const CHIPS = {
  drill: {
    name: "Цооног",
    on: () => traces.visible,
    set: (on) => {
      traces.visible = on;
      assays.visible = on;
    },
  },
  geology: {
    name: "Геологийн загвар",
    on: () => geology.visible,
    set: (on) => {
      geology.visible = on;
      // See the bodies through the ground
      if (on) map.ground.opacity = Math.min(map.ground.opacity, 0.45);
    },
  },
  geodata: {
    name: geoData.title,
    on: () => geoData.visible,
    set: (on) => {
      if (on && isDrillholesOnly()) setDrillholesOnly(view3d.view, false);
      geoData.visible = on;
    },
  },
  names: { name: "Нэр", on: () => names.visible, set: (on) => (names.visible = on) },
  ticks: { name: "Гүний тоо", on: () => ticks.visible, set: (on) => (ticks.visible = on) },
  only: {
    name: "Газаргүй",
    on: () => isDrillholesOnly(),
    set: async (on) => setDrillholesOnly(await ensure3d(), on),
  },
};

function syncChips() {
  const shown = [];
  for (const [key, chip] of Object.entries(CHIPS)) {
    const on = Boolean(chip.on());
    const button = chips.querySelector(`.chip[data-layer="${key}"]`);
    button.classList.toggle("active", on);
    button.setAttribute("aria-pressed", String(on));
    if (on && (key === "drill" || key === "geology" || key === "geodata")) shown.push(chip.name);
  }
  crumb.textContent = shown.length ? shown.join(" + ") : "Газрын зураг";
}

chips.addEventListener("click", async (event) => {
  const button = event.target.closest(".chip");
  if (!button) return;
  if (button.dataset.mode === "draw") {
    // Drawn in the current view; a cut drawn in 2D then opens in 3D.
    toggleTool("draw");
    return;
  }
  const chip = CHIPS[button.dataset.layer];
  if (!chip) return;
  if (button.dataset.layer === "geology" && !chip.on()) await ensure3d();
  await chip.set(!chip.on());
  syncChips();
});

// Layers switched elsewhere (legend, layer list, cut tool) update the chips
for (const layer of [traces, geology, geoData, names, ticks]) reactiveUtils.watch(() => layer.visible, syncChips);
syncChips();

// Status line (bottom left): scale, cursor position and height, tips
const statusBar = document.getElementById("status-bar");
const TIPS_3D = "Баруун товч + чирэх: эргүүлэх · Цооног дээр дарж мэдээлэл харах";
const TIPS_2D = "Цооног дээр дарж мэдээлэл харах";
let cursorText = "";
function updateStatus(view) {
  if (!view) return;
  const scale = `1:${Math.round(view.scale).toLocaleString("en-US")}`;
  statusBar.innerHTML = [`<b>${scale}</b>`, cursorText, view.type === "3d" ? TIPS_3D : TIPS_2D].filter(Boolean).join(" · ");
}
for (const el of [view2d, view3d]) {
  el.viewOnReady().then(() => {
    const view = el.view;
    reactiveUtils.watch(() => view.scale, () => !el.hidden && updateStatus(view), { initial: true });
    view.on("pointer-move", (event) => {
      const point = view.toMap(event);
      if (!point) return;
      const z = view.type === "3d" && Number.isFinite(point.z) ? ` · Өндөр ${Math.round(point.z).toLocaleString("en-US")} м` : "";
      cursorText = `${point.latitude.toFixed(4)}°N ${point.longitude.toFixed(4)}°E${z}`;
      updateStatus(view);
    });
  });
}
