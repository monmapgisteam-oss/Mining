/**
 * Map toolbar: one column of buttons in the top-right corner of the map
 * (navigation first, then the tools). A tool opens in a floating panel next
 * to the column; the time slider docks along the bottom. Tools are created
 * for the active view (2D or 3D) and rebuilt on switch.
 */
import TimeInterval from "@arcgis/core/time/TimeInterval";
import GraphicsLayer from "@arcgis/core/layers/GraphicsLayer";
import SketchViewModel from "@arcgis/core/widgets/Sketch/SketchViewModel";
import { isDrillholesOnly, setDrillholesOnly } from "./isolate.js";
import { filterState, applyFilters, onFilterChange } from "./filters.js";
import { reducedMotion } from "./holeFx.js";
import { t } from "./i18n.js";

/* ------------------------------------------------------------------ */
/* Sketch layer shared by the filter and draw tools                     */
/* ------------------------------------------------------------------ */

let sketchLayer = null;
export const SKETCH_LAYER_ID = "mining-sketch";

function getSketchLayer(map) {
  if (!sketchLayer) {
    sketchLayer = new GraphicsLayer({
      id: SKETCH_LAYER_ID,
      title: "Зурсан талбай",
      listMode: "hide",
      elevationInfo: { mode: "on-the-ground" },
    });
  }
  if (!map.layers.includes(sketchLayer)) map.add(sketchLayer);
  return sketchLayer;
}

const FILTER_SYMBOL = {
  type: "simple-fill",
  color: [47, 125, 87, 0.12],
  outline: { color: [47, 125, 87, 1], width: 2 },
};

// While drawing, map clicks belong to the sketch (no hole selection).
let lastSketchEnd = 0;

/** True while a polygon is being drawn (and just after it is finished). */
let drawingNow = false;

export function isDrawing() {
  return drawingNow || Date.now() - lastSketchEnd < 800;
}

/** Starts drawing; hole clicks are ignored until it is finished. */
function startSketch(sketch, tool) {
  sketch.cancel();
  drawingNow = true;
  sketch.create(tool);
}

function newSketch(view, symbol = FILTER_SYMBOL) {
  const sketch = new SketchViewModel({
    view,
    layer: getSketchLayer(view.map),
    polygonSymbol: symbol,
    updateOnGraphicClick: false,
    defaultCreateOptions: { hasZ: false },
  });
  sketch.on("create", (event) => {
    if (event.state === "complete" || event.state === "cancel") {
      drawingNow = false;
      lastSketchEnd = Date.now();
    }
  });
  return sketch;
}

const countText = (n) => (n === null ? "" : `Харагдаж буй цооног: <strong>${n.toLocaleString()}</strong>`);

/* ------------------------------------------------------------------ */
/* Cut tool: names and depth numbers only for the holes of a drawn area */
/* ------------------------------------------------------------------ */

const CUT_SYMBOL = {
  type: "simple-fill",
  color: [0, 148, 125, 0.1],
  outline: { color: [0, 148, 125, 1], width: 2.5, style: "dash" },
};

const cutState = {
  polygon: null,
  volumes: null, // ore bodies inside the area (null: computing)
  insideOnly: true,
  areaKm2: 0,
  savedOpacity: null,
  savedGeology: null, // geology opacity before the cut faded it
};

/** Geology bodies faded in a cut so they do not hide its holes. */
const CUT_GEOLOGY_OPACITY = 0.35;

function volumeHtml(volumes) {
  if (volumes === null) return `<p class="tool-hint">Тооцоолж байна…</p>`;
  if (!volumes) return `<p class="tool-hint">Геологийн загвар алга.</p>`;
  const n = (v, p = 1) => v.toLocaleString("mn-MN", { maximumFractionDigits: p });
  const big = (v) => (v >= 1e6 ? `${n(v / 1e6, 2)} сая` : `${n(v / 1e3, 1)} мянга`);
  return `
    <div class="volume-table-scroll">
    <table class="volume-table">
      <tr><th>Cu босго</th><th>Эзэлхүүн, м³</th><th>Хүдэр, т</th><th>Дундаж Cu</th><th>Cu металл, т</th></tr>
      ${volumes
        .map(
          (v, i) => `<tr><td><span class="vol-chip ${i ? "inner" : "outer"}"></span>≥ ${v.cutoff.toFixed(2)} %</td>
          <td>${v.volume ? big(v.volume) : "—"}</td><td>${v.volume ? big(v.tonnes) : "—"}</td>
          <td>${v.meanCu === null ? "—" : `${n(v.meanCu, 2)} %`}</td><td>${v.copper ? big(v.copper) : "—"}</td></tr>`,
        )
        .join("")}
    </table>
    </div>`;
}

async function updateVolumes() {
  if (!cutState.polygon || !context.geology) return;
  cutState.volumes = null;
  applyFilters(); // refreshes the panel
  const polygon = cutState.polygon;
  const volumes = await context.geology.volumeIn(polygon).catch((error) => {
    console.error("Эзэлхүүн", error);
    return undefined;
  });
  if (cutState.polygon !== polygon) return;
  cutState.volumes = volumes ?? false;
  applyFilters();
}

// The map's ground slider moved during a cut: clearing the cut keeps it.
document.addEventListener("ground-opacity", (event) => {
  if (cutState.savedOpacity !== null) cutState.savedOpacity = event.detail;
});

// The slider changed the bodies: recompute the cut area's volumes
document.addEventListener("cutoffs-changed", updateVolumes);

function polygonAreaKm2(polygon) {
  // Web Mercator: divide by the scale factor squared at the polygon's latitude
  const y = polygon.extent.center.y;
  const k = 1 / Math.cos(Math.atan(Math.exp(y / 6378137)) * 2 - Math.PI / 2);
  let a = 0;
  for (const ring of polygon.rings) {
    for (let i = 0; i < ring.length - 1; i++) a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  }
  return Math.abs(a / 2) / (k * k) / 1e6;
}

async function setCut(view, polygon) {
  cutState.polygon = polygon;
  cutState.areaKm2 = polygonAreaKm2(polygon);
  filterState.labelPolygon = polygon;
  filterState.polygon = cutState.insideOnly ? polygon : null;
  // Names + depth numbers on for the cut (restored when it is cleared)
  if (!cutState.savedLabels) cutState.savedLabels = context.labels?.map((layer) => [layer, layer.visible]);
  context.labels?.forEach((layer) => (layer.visible = true));
  await applyFilters();
  updateVolumes();
  if (view.type === "3d") {
    focusCut(view);
  } else {
    // Drawn on the flat map (easier from above): show it in depth right away.
    // main.js switches to 3D and calls focusCut there.
    document.dispatchEvent(new CustomEvent("cut-show-3d"));
  }
}

/**
 * 3D look at the cut area: see-through ground and an oblique camera from
 * the current heading, so the area's holes stand out in depth.
 */
export function focusCut(view) {
  if (!cutState.polygon || view.type !== "3d") return;
  if (cutState.savedOpacity === null) cutState.savedOpacity = view.map.ground.opacity;
  view.map.ground.opacity = Math.min(view.map.ground.opacity, 0.45);
  const geology = context.geology;
  if (geology && cutState.savedGeology === null) {
    cutState.savedGeology = geology.opacity;
    geology.opacity = Math.min(geology.opacity, CUT_GEOLOGY_OPACITY);
  }
  view
    .goTo(
      { target: cutState.polygon.extent.clone().expand(1.8), tilt: 62, heading: view.camera.heading },
      reducedMotion() ? { animate: false } : { duration: 1600, easing: "in-out-cubic" },
    )
    .catch(() => {});
}

function clearCut(view) {
  if (sketchLayer) sketchLayer.removeMany(sketchLayer.graphics.filter((g) => g.attributes?.cut).toArray());
  if (!cutState.polygon) return;
  cutState.polygon = null;
  filterState.labelPolygon = null;
  if (filterState.polygon) filterState.polygon = null;
  cutState.savedLabels?.forEach(([layer, visible]) => (layer.visible = visible));
  cutState.savedLabels = null;
  if (cutState.savedOpacity !== null) {
    view.map.ground.opacity = cutState.savedOpacity;
    cutState.savedOpacity = null;
  }
  if (cutState.savedGeology !== null && context.geology) {
    context.geology.opacity = cutState.savedGeology;
    cutState.savedGeology = null;
  }
  applyFilters();
}

/* ------------------------------------------------------------------ */
/* Tools                                                               */
/* ------------------------------------------------------------------ */

const TOOLS = {
  layers: {
    heading: "Давхарга",
    create: () => {
      const list = withView(document.createElement("arcgis-layer-list"));
      list.showFilter = true;
      // Layer titles live in the list's shadow DOM: translate them here.
      list.listItemCreatedFunction = ({ item }) => {
        const english = t(item.title);
        if (english !== item.title) item.title = english;
      };
      list.showCollapseButton = true;
      return list;
    },
  },

  basemap: {
    heading: "Суурь зураг",
    create: () => withView(document.createElement("arcgis-basemap-gallery")),
  },

  filter: {
    heading: "Талбайгаар шүүх",
    create: ({ view }) => {
      const wrap = document.createElement("div");
      wrap.className = "tool-stack";
      wrap.innerHTML = `
        <p class="tool-section-title">Зурсан талбайгаар</p>
        <div class="tool-row">
          <calcite-button data-act="draw" icon-start="polygon" scale="s">Талбай зурах</calcite-button>
          <calcite-button data-act="clear" icon-start="trash" appearance="outline" kind="neutral" scale="s">Арилгах</calcite-button>
        </div>
        <p class="tool-hint">Газрын зураг дээр дарж цэгүүдийг тавиад, давхар дарж дуусгана. Талбай доторх цооногууд л харагдана. Талбай, Cu, чулуулаг, оноор дээд мөрний шүүлтүүдээр шүүнэ.</p>
        <div class="filter-count" data-role="count"></div>`;

      const countEl = wrap.querySelector('[data-role="count"]');
      const sync = (n) => {
        countEl.innerHTML = countText(n);
      };
      sync(filterState.count);
      const unsubscribe = onFilterChange(sync);


      const layer = getSketchLayer(view.map);
      const sketch = newSketch(view);
      sketch.on("create", (event) => {
        if (event.state !== "complete") return;
        layer.removeMany(layer.graphics.filter((g) => g !== event.graphic && !g.attributes?.cut).toArray());
        filterState.polygon = event.graphic.geometry;
        applyFilters();
      });
      wrap.querySelector('[data-act="draw"]').addEventListener("click", () => {
        startSketch(sketch, "polygon");
      });
      wrap.querySelector('[data-act="clear"]').addEventListener("click", () => {
        sketch.cancel();
        layer.removeMany(layer.graphics.filter((g) => !g.attributes?.cut).toArray());
        filterState.polygon = null;
        applyFilters();
      });

      wrap.dispose = () => {
        unsubscribe();
        sketch.cancel();
        sketch.destroy();
      };
      return wrap;
    },
  },

  time: {
    heading: "Өрөмдлөгийн он",
    dock: "bottom",
    create: ({ timeExtent }) => {
      if (!timeExtent) {
        const loading = document.createElement("p");
        loading.className = "tool-hint";
        loading.textContent = "Огнооны мэдээлэл ачаалж байна…";
        return loading;
      }
      const bar = withView(document.createElement("arcgis-time-bar"));
      bar.label = "Өрөмдлөгийн он";
      bar.format = "date";
      bar.fullTimeExtent = timeExtent;
      bar.mode = "cumulative-from-start";
      bar.timeExtent = { start: null, end: timeExtent.end };
      bar.stops = { interval: new TimeInterval({ value: 1, unit: "years" }) };
      bar.playRate = 600;
      bar.floating = true;
      bar.showPlay = true;
      bar.showPrevious = true;
      bar.showNext = true;
      bar.showTimeExtent = true;
      const slider = document.createElement("arcgis-time-bar-slider");
      slider.slot = "time-extent";
      slider.showMin = true;
      slider.showMax = true;
      slider.showTicks = true;
      bar.append(slider);
      return bar;
    },
    dispose: ({ view }) => {
      view.timeExtent = null;
    },
  },

  scene: {
    heading: "3D тохиргоо",
    only3d: true,
    create: ({ view, geology }) => {
      const ground = view.map.ground;
      const wrap = document.createElement("div");
      wrap.className = "tool-stack";
      wrap.innerHTML = `
        <calcite-label layout="inline">
          <calcite-switch data-role="geology"></calcite-switch> Геологийн загвар (биет) харуулах
        </calcite-label>
        <calcite-button data-act="geology" icon-start="layer-3d" width="full" appearance="outline">Геологийн загварын харагдац</calcite-button>
        <calcite-label layout="inline">
          <calcite-switch data-role="terrain"></calcite-switch> Газрын өндөр (terrain)
        </calcite-label>
        <calcite-label>Газрын гадаргын тод байдал
          <calcite-slider min="0" max="100" step="5" label-handles></calcite-slider>
        </calcite-label>
        <calcite-label layout="inline">
          <calcite-switch data-role="navigate"></calcite-switch> Газар доогуур чөлөөтэй шилжих
        </calcite-label>
        <calcite-label layout="inline">
          <calcite-switch data-role="only"></calcite-switch> Зөвхөн цооног (газар, суурь зураггүй)
        </calcite-label>`;
      const geologySwitch = wrap.querySelector('calcite-switch[data-role="geology"]');
      const terrain = wrap.querySelector('calcite-switch[data-role="terrain"]');
      const slider = wrap.querySelector("calcite-slider");
      const navigate = wrap.querySelector('calcite-switch[data-role="navigate"]');
      const only = wrap.querySelector('calcite-switch[data-role="only"]');

      const sync = () => {
        geologySwitch.checked = Boolean(geology?.visible);
        terrain.checked = ground.layers.some((layer) => layer.visible);
        slider.value = Math.round(ground.opacity * 100);
        slider.disabled = isDrillholesOnly();
        navigate.checked = ground.navigationConstraint?.type === "none";
        only.checked = isDrillholesOnly();
      };
      sync();

      geologySwitch.addEventListener("calciteSwitchChange", () => {
        if (geology) geology.visible = geologySwitch.checked;
      });
      wrap.querySelector('[data-act="geology"]').addEventListener("click", () => {
        document.dispatchEvent(new CustomEvent("geology-view"));
        setTimeout(sync, 100);
      });
      terrain.addEventListener("calciteSwitchChange", () => {
        ground.layers.forEach((layer) => (layer.visible = terrain.checked));
      });
      slider.addEventListener("calciteSliderInput", () => {
        ground.opacity = slider.value / 100;
      });
      navigate.addEventListener("calciteSwitchChange", () => {
        ground.navigationConstraint = { type: navigate.checked ? "none" : "stay-above" };
      });
      only.addEventListener("calciteSwitchChange", () => {
        setDrillholesOnly(view, only.checked);
        sync();
      });
      return wrap;
    },
  },

  slice: {
    heading: "Хөндлөн огтлол",
    only3d: true,
    create: () => withView(document.createElement("arcgis-slice")),
  },

  draw: {
    heading: "Газрын зүсэлт",
    create: ({ view }) => {
      const map = view.map;
      const wrap = document.createElement("div");
      wrap.className = "tool-stack";
      wrap.innerHTML = `
        <div class="tool-row">
          <calcite-button data-act="polygon" icon-start="polygon" scale="s">Полигон</calcite-button>
          <calcite-button data-act="rectangle" icon-start="rectangle" scale="s" appearance="outline">Тэгш өнцөгт</calcite-button>
        </div>
        <calcite-label layout="inline">
          <calcite-switch data-role="inside"></calcite-switch> Зөвхөн энэ талбайн цооног
        </calcite-label>
        <div class="block-stats" data-role="stats"></div>
        <calcite-button data-act="clear" icon-start="trash" appearance="outline" kind="neutral" scale="s" width="full">Зүсэлт арилгах</calcite-button>`;

      const inside = wrap.querySelector('[data-role="inside"]');
      const statsEl = wrap.querySelector('[data-role="stats"]');
      inside.checked = cutState.insideOnly;

      const fmt = (v, p = 0) => v.toLocaleString("mn-MN", { maximumFractionDigits: p });
      const showStats = () => {
        const s = filterState.stats;
        if (!cutState.polygon || !s) {
          statsEl.innerHTML = "";
          return;
        }
        statsEl.innerHTML = `
          <div class="stat-grid">
            <div class="stat"><div class="value">${fmt(cutState.areaKm2, 2)}<small> км²</small></div><div class="label">Талбай</div></div>
            <div class="stat"><div class="value">${fmt(s.labelCount)}</div><div class="label">Цооног</div></div>
            <div class="stat"><div class="value">${fmt(s.labelDepth / 1000, 1)}<small> км</small></div><div class="label">Нийт өрөмдсөн</div></div>
            <div class="stat"><div class="value">${s.labelCount ? fmt(s.labelDepth / s.labelCount) : "—"}<small> м</small></div><div class="label">Дундаж гүн</div></div>
          </div>
          <p class="tool-section-title">Хүдрийн биет энэ талбайд (одоогийн гадаргаас доош)</p>
          ${volumeHtml(cutState.volumes)}`;
      };
      showStats();
      const unsubscribe = onFilterChange(showStats);

      const layer = getSketchLayer(map);
      const sketch = newSketch(view, CUT_SYMBOL);
      sketch.on("create", async (event) => {
        if (event.state !== "complete") return;
        layer.removeMany(layer.graphics.filter((g) => g !== event.graphic && g.attributes?.cut).toArray());
        event.graphic.attributes = { cut: true };
        await setCut(view, event.graphic.geometry);
      });
      for (const tool of ["polygon", "rectangle"]) {
        wrap.querySelector(`[data-act="${tool}"]`).addEventListener("click", () => {
          startSketch(sketch, tool);
        });
      }
      inside.addEventListener("calciteSwitchChange", () => {
        cutState.insideOnly = inside.checked;
        if (!cutState.polygon) return;
        filterState.polygon = inside.checked ? cutState.polygon : null;
        applyFilters();
      });
      wrap.querySelector('[data-act="clear"]').addEventListener("click", () => {
        sketch.cancel();
        clearCut(view);
      });

      wrap.dispose = () => {
        unsubscribe();
        sketch.cancel();
        sketch.destroy();
      };
      return wrap;
    },
  },

  measure: {
    heading: "Хэмжилт",
    create: ({ is3d }) => {
      const wrap = document.createElement("div");
      wrap.className = "tool-stack";
      const modes = document.createElement("calcite-segmented-control");
      modes.width = "full";
      modes.scale = "s";
      modes.innerHTML = `
        <calcite-segmented-control-item value="distance" checked icon-start="measure-line">Зай</calcite-segmented-control-item>
        <calcite-segmented-control-item value="area" icon-start="measure-area">Талбай</calcite-segmented-control-item>`;
      const holder = document.createElement("div");
      wrap.append(modes, holder);
      const tags = {
        distance: is3d ? "arcgis-direct-line-measurement-3d" : "arcgis-distance-measurement-2d",
        area: is3d ? "arcgis-area-measurement-3d" : "arcgis-area-measurement-2d",
      };
      const show = (mode) => holder.replaceChildren(withView(document.createElement(tags[mode])));
      modes.addEventListener("calciteSegmentedControlChange", () => show(modes.value));
      show("distance");
      return wrap;
    },
  },

  profile: {
    heading: "Өндрийн профиль",
    create: () => withView(document.createElement("arcgis-elevation-profile")),
  },
};

/* ------------------------------------------------------------------ */
/* Navigation buttons (top of the same column)                         */
/* ------------------------------------------------------------------ */

const COMMANDS = {
  "zoom-in": (view) => view.goTo({ zoom: view.zoom + 1 }, { duration: 300 }),
  "zoom-out": (view) => view.goTo({ zoom: view.zoom - 1 }, { duration: 300 }),
  north: (view) => (view.type === "3d" ? view.goTo({ heading: 0 }) : view.goTo({ rotation: 0 })),
  home: (view) => (context.home ? view.goTo(context.home(view)) : null),
  legend: () => context.toggleLegend?.(),
};

/* ------------------------------------------------------------------ */
/* Panel handling                                                      */
/* ------------------------------------------------------------------ */

let activeViewElement = null;
const context = {};
let openTool = null;
let openContent = null;

function withView(el) {
  el.referenceElement = activeViewElement;
  return el;
}

const toolbar = document.getElementById("map-toolbar");
const panel = document.getElementById("tool-panel");
const panelBody = document.getElementById("tool-panel-body");
const bottomDock = document.getElementById("bottom-dock");

function closeTool() {
  if (!openTool) return;
  TOOLS[openTool].dispose?.({ view: activeViewElement.view, content: openContent });
  openContent?.dispose?.();
  panelBody.replaceChildren();
  panel.hidden = true;
  bottomDock.replaceChildren();
  bottomDock.hidden = true;
  toolButtons(openTool).forEach((button) => button.classList.remove("active"));
  openTool = null;
  openContent = null;
}

/** Buttons that open a tool: in the map toolbar or the "Харуулах" panel. */
const toolButtons = (name) => document.querySelectorAll(`[data-tool="${name}"], [data-mode="${name}"]`);

function openToolPanel(name) {
  const tool = TOOLS[name];
  if (tool.only3d && !context.is3d) return;
  closeTool();
  openTool = name;
  openContent = tool.create({ ...context, view: activeViewElement.view });
  if (tool.dock === "bottom") {
    bottomDock.replaceChildren(openContent);
    bottomDock.hidden = false;
  } else {
    panel.dataset.openTool = name;
    panel.heading = t(tool.heading);
    panel.closed = false;
    panel.hidden = false;
    panelBody.replaceChildren(openContent);
  }
  toolButtons(name).forEach((button) => button.classList.add("active"));
}

// Language switched: rebuild the open tool in the new language.
document.addEventListener("langchange", () => {
  if (openTool) openToolPanel(openTool);
});

toolbar.addEventListener("click", (event) => {
  const action = event.target.closest(".tb-btn");
  if (!action || action.getAttribute("aria-disabled") === "true") return;
  if (action.dataset.cmd) {
    activeViewElement?.view && COMMANDS[action.dataset.cmd](activeViewElement.view)?.catch?.(() => {});
    return;
  }
  const name = action.dataset.tool;
  if (!name) return;
  if (openTool === name) closeTool();
  else openToolPanel(name);
});

panel.addEventListener("calcitePanelClose", closeTool);

// Hover label to the left of a toolbar button (kept outside the scrolling bar)
const tooltip = Object.assign(document.createElement("div"), { className: "tb-tooltip", hidden: true });
document.body.append(tooltip);
function showTooltip(button) {
  const box = button.getBoundingClientRect();
  const label = button.querySelector(".tb-tip")?.textContent ?? button.ariaLabel;
  tooltip.textContent = button.getAttribute("aria-disabled") === "true" ? `${label} — зөвхөн 3D горимд` : label;
  tooltip.style.left = `${box.left - 10}px`;
  tooltip.style.top = `${box.top + box.height / 2}px`;
  tooltip.hidden = false;
}
toolbar.addEventListener("pointerover", (event) => {
  const button = event.target.closest(".tb-btn");
  if (button) showTooltip(button);
});
toolbar.addEventListener("pointerout", (event) => {
  if (!event.relatedTarget?.closest?.(".tb-btn")) tooltip.hidden = true;
});
toolbar.addEventListener("focusin", (event) => {
  const button = event.target.closest(".tb-btn");
  if (button?.matches(":focus-visible")) showTooltip(button);
});
toolbar.addEventListener("focusout", () => (tooltip.hidden = true));
toolbar.addEventListener("click", () => (tooltip.hidden = true));

/** Point the toolbar at the visible view; the open tool is rebuilt for it. */
export function setActiveView(viewElement, is3d) {
  const reopen = openTool;
  closeTool();
  activeViewElement = viewElement;
  context.is3d = is3d;
  for (const action of toolbar.querySelectorAll(".tb-btn[data-tool]")) {
    action.setAttribute("aria-disabled", String(Boolean(TOOLS[action.dataset.tool].only3d && !is3d)));
  }
  if (reopen && !(TOOLS[reopen].only3d && !is3d)) {
    viewElement.viewOnReady().then(() => openToolPanel(reopen));
  }
}

/** Opens a tool from elsewhere (mode chips). */
export function showTool(name) {
  if (openTool !== name) openToolPanel(name);
}

/** Open the tool, or close it when it is already open. */
export function toggleTool(name) {
  if (openTool === name) closeTool();
  else openToolPanel(name);
}

/** Drilling time range, once known. */
export function setTimeExtent(timeExtent) {
  context.timeExtent = timeExtent;
  if (openTool === "time") openToolPanel("time");
}

/** Geology model group, label layers (names, depth ticks) and the home view. */
export function setToolContext({ geology, home, labels, toggleLegend }) {
  context.toggleLegend = toggleLegend;
  context.geology = geology;
  context.home = home;
  context.labels = labels;
}
