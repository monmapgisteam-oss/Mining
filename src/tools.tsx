/**
 * Map toolbar: one column of buttons in the top-right corner of the map
 * (navigation first, then the tools). A tool opens in a floating panel next
 * to the column; the time slider docks along the bottom. Tools are created
 * for the active view (2D or 3D) and rebuilt on switch.
 */

import type ArcGISMap from "@arcgis/core/Map";
import type Polygon from "@arcgis/core/geometry/Polygon";
import type FeatureLayer from "@arcgis/core/layers/FeatureLayer";
import type { SimpleFillSymbolProperties } from "@arcgis/core/symbols/SimpleFillSymbol";
import TimeExtent from "@arcgis/core/time/TimeExtent";
import { byId, type MapElement, type MapView } from "./dom";
import type { GeologyModel, GradePoint } from "./gradeShell";
import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import * as reactiveUtils from "@arcgis/core/core/reactiveUtils";
import { renderInto, unmountFrom } from "./ui";
import TimeInterval from "@arcgis/core/time/TimeInterval";
import GraphicsLayer from "@arcgis/core/layers/GraphicsLayer";
import SketchViewModel from "@arcgis/core/widgets/Sketch/SketchViewModel";
import { isDrillholesOnly, setDrillholesOnly } from "./isolate";
import { filterState, applyFilters, onFilterChange } from "./filters";
import { reducedMotion } from "./holeFx";
import { t } from "./i18n";

type DrawShape = "polygon" | "rectangle";
type ToolContext = {
  geology: GeologyModel;
  labels: FeatureLayer[];
  home: (view: MapView) => { center: [number, number]; zoom: number; tilt?: number; heading?: number };
  toggleLegend: () => void;
};
type ToolProps = Partial<ToolContext> & {
  referenceElement: MapElement;
  view: MapView;
  timeExtent?: TimeExtent;
  is3d: boolean;
};
type Tool = {
  heading: string;
  dock?: "bottom";
  only3d?: boolean;
  Component: React.ComponentType<ToolProps> | "arcgis-basemap-gallery" | "arcgis-slice" | "arcgis-elevation-profile";
};
type CutState = {
  polygon: Polygon | null;
  volumes: GradePoint[] | null | false;
  insideOnly: boolean;
  areaKm2: number;
  savedOpacity: number | null;
  savedGeology: number | null;
  savedLabels?: [FeatureLayer, boolean][] | null;
};

/* ------------------------------------------------------------------ */
/* Sketch layer shared by the filter and draw tools                     */
/* ------------------------------------------------------------------ */

let sketchLayer: GraphicsLayer | null = null;
export const SKETCH_LAYER_ID = "mining-sketch";

function getSketchLayer(map: ArcGISMap) {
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

const FILTER_SYMBOL: SimpleFillSymbolProperties & { type: "simple-fill" } = {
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
function startSketch(sketch: SketchViewModel, tool: DrawShape) {
  sketch.cancel();
  drawingNow = true;
  sketch.create(tool);
}

function newSketch(view: MapView, symbol = FILTER_SYMBOL) {
  const sketch = new SketchViewModel({
    view,
    layer: getSketchLayer(view.map!),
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

/* ------------------------------------------------------------------ */
/* Cut tool: names and depth numbers only for the holes of a drawn area */
/* ------------------------------------------------------------------ */

const CUT_SYMBOL: SimpleFillSymbolProperties & { type: "simple-fill" } = {
  type: "simple-fill",
  color: [0, 148, 125, 0.1],
  outline: { color: [0, 148, 125, 1], width: 2.5, style: "dash" },
};

const cutState: CutState = {
  polygon: null,
  volumes: null, // ore bodies inside the area (null: computing)
  insideOnly: true,
  areaKm2: 0,
  savedOpacity: null,
  savedGeology: null, // geology opacity before the cut faded it
};

/** Geology bodies faded in a cut so they do not hide its holes. */
const CUT_GEOLOGY_OPACITY = 0.35;

const toolStack = "tool-stack flex flex-col gap-3";
const toolRow = "tool-row flex gap-2 [&>*]:flex-1";
const toolHint = "tool-hint m-0 text-[0.8rem] leading-[1.4] text-(--calcite-color-text-3)";
const sectionTitle = "tool-section-title m-0 text-[0.72rem] font-bold tracking-[0.06em] text-(--calcite-color-text-3) uppercase";

const formatNumber = (value: number, places = 0) => value.toLocaleString("mn-MN", { maximumFractionDigits: places });
const largeNumber = (v: number) => (v >= 1e6 ? `${formatNumber(v / 1e6, 2)} сая` : `${formatNumber(v / 1e3, 1)} мянга`);

function VolumeTable({ volumes }: Pick<CutState, "volumes">) {
  if (volumes === null) return <p className={toolHint}>Тооцоолж байна…</p>;
  if (!volumes) return <p className={toolHint}>Геологийн загвар алга.</p>;
  return (
    <div className="volume-table-scroll overflow-x-auto">
      <table className="volume-table w-full border-collapse text-[0.74rem] [&_tr]:border-0 [&_tr]:border-b [&_tr]:border-solid [&_tr]:border-(--app-border)">
        <thead className="text-(--calcite-color-text-3) [&_th]:px-[3px] [&_th]:py-1 [&_th]:text-left [&_th]:font-semibold">
          <tr>
            <th>Cu босго</th>
            <th>Эзэлхүүн, м³</th>
            <th>Хүдэр, т</th>
            <th>Дундаж Cu</th>
            <th>Cu металл, т</th>
          </tr>
        </thead>
        <tbody className="whitespace-nowrap [&_td]:px-[3px] [&_td]:py-[5px]">
          {volumes.map((v, index) => (
            <tr key={v.cutoff}>
              <td>
                <span className={`vol-chip mr-[5px] inline-block size-2.5 rounded-full align-[-1px] ${index ? "inner bg-[#f03228]" : "outer bg-[#fff046]"}`} />
                ≥ {v.cutoff.toFixed(2)} %
              </td>
              <td>{v.volume ? largeNumber(v.volume) : "—"}</td>
              <td>{v.volume ? largeNumber(v.tonnes) : "—"}</td>
              <td>{v.meanCu === null ? "—" : `${formatNumber(v.meanCu, 2)} %`}</td>
              <td>{v.copper ? largeNumber(v.copper) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CutStat({ value, unit, label }: { value: string; label: string; unit?: string }) {
  return (
    <div className="stat">
      <div className="value">{value}{unit && <small> {unit}</small>}</div>
      <div className="label">{label}</div>
    </div>
  );
}

function CutStats() {
  const stats = useSyncExternalStore(onFilterChange, () => filterState.stats);
  if (!cutState.polygon || !stats) return null;
  return (
    <>
      <div className="stat-grid">
        <CutStat value={formatNumber(cutState.areaKm2, 2)} unit="км²" label="Талбай" />
        <CutStat value={formatNumber(stats.labelCount)} label="Цооног" />
        <CutStat value={formatNumber(stats.labelDepth / 1000, 1)} unit="км" label="Нийт өрөмдсөн" />
        <CutStat value={stats.labelCount ? formatNumber(stats.labelDepth / stats.labelCount) : "—"} unit="м" label="Дундаж гүн" />
      </div>
      <p className={sectionTitle}>Хүдрийн биет энэ талбайд (одоогийн гадаргаас доош)</p>
      <VolumeTable volumes={cutState.volumes} />
    </>
  );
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

function polygonAreaKm2(polygon: Polygon) {
  // Web Mercator: divide by the scale factor squared at the polygon's latitude
  const y = polygon.extent!.center.y;
  const k = 1 / Math.cos(Math.atan(Math.exp(y / 6378137)) * 2 - Math.PI / 2);
  let a = 0;
  for (const ring of polygon.rings) {
    for (let i = 0; i < ring.length - 1; i++) a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  }
  return Math.abs(a / 2) / (k * k) / 1e6;
}

async function setCut(view: MapView, polygon: Polygon) {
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
    // main.tsx switches to 3D and calls focusCut there.
    document.dispatchEvent(new CustomEvent("cut-show-3d"));
  }
}

/**
 * 3D look at the cut area: see-through ground and an oblique camera from
 * the current heading, so the area's holes stand out in depth.
 */
export function focusCut(view: MapView) {
  if (!cutState.polygon || view.type !== "3d") return;
  if (cutState.savedOpacity === null) cutState.savedOpacity = view.map!.ground.opacity;
  view.map!.ground.opacity = Math.min(view.map!.ground.opacity, 0.45);
  const geology = context.geology;
  if (geology && cutState.savedGeology === null) {
    cutState.savedGeology = geology.opacity;
    geology.opacity = Math.min(geology.opacity, CUT_GEOLOGY_OPACITY);
  }
  view
    .goTo(
      { target: cutState.polygon.extent!.clone().expand(1.8), tilt: 62, heading: view.camera.heading },
      reducedMotion() ? { animate: false } : { duration: 1600, easing: "cubic-in-out" },
    )
    .catch(() => {});
}

function clearCut(view: MapView) {
  if (sketchLayer) sketchLayer.removeMany(sketchLayer.graphics.filter((g) => g.attributes?.cut).toArray());
  if (!cutState.polygon) return;
  cutState.polygon = null;
  filterState.labelPolygon = null;
  if (filterState.polygon) filterState.polygon = null;
  cutState.savedLabels?.forEach(([layer, visible]) => (layer.visible = visible));
  cutState.savedLabels = null;
  if (cutState.savedOpacity !== null) {
    view.map!.ground.opacity = cutState.savedOpacity;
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

function LayerList({ referenceElement }: ToolProps) {
  // Titles inside the custom element's shadow DOM need translating here.
  function translateItem({ item }: { item: { title: string } }) {
    const title = t(item.title);
    if (title !== item.title) item.title = title;
  }

  return (
    <arcgis-layer-list
      referenceElement={referenceElement}
      listItemCreatedFunction={translateItem}
      showFilter
      showCollapseButton
    />
  );
}

// A sketch lives only while its panel is open. Completed graphics stay on
// the shared map when the user switches views or opens another tool.
function useSketch(view: MapView, cut: boolean) {
  const sketch = useRef<SketchViewModel>(null);

  useLayoutEffect(() => {
    const layer = getSketchLayer(view.map!);
    const model = newSketch(view, cut ? CUT_SYMBOL : FILTER_SYMBOL);
    sketch.current = model;
    model.on("create", ({ state, graphic }) => {
      if (state !== "complete" || graphic?.geometry?.type !== "polygon") return;
      const previous = layer.graphics.filter((g) => g !== graphic && Boolean(g.attributes?.cut) === cut);
      layer.removeMany(previous.toArray());
      if (cut) {
        graphic.attributes = { cut: true };
        setCut(view, graphic.geometry);
      } else {
        filterState.polygon = graphic.geometry;
        applyFilters();
      }
    });

    return () => {
      model.cancel();
      model.destroy();
      sketch.current = null;
    };
  }, [view, cut]);

  function clear() {
    sketch.current?.cancel();
    if (cut) return clearCut(view);
    const layer = getSketchLayer(view.map!);
    layer.removeMany(layer.graphics.filter((g) => !g.attributes?.cut).toArray());
    filterState.polygon = null;
    applyFilters();
  }

  return { draw: (shape: DrawShape) => sketch.current && startSketch(sketch.current, shape), clear };
}

function FilterTool({ view }: ToolProps) {
  const { draw, clear } = useSketch(view, false);
  const count = useSyncExternalStore(onFilterChange, () => filterState.count);

  return (
    <div className={toolStack}>
      <p className={sectionTitle}>Зурсан талбайгаар</p>
      <div className={toolRow}>
        <calcite-button data-act="draw" icon-start="polygon" scale="s" onClick={() => draw("polygon")}>
          Талбай зурах
        </calcite-button>
        <calcite-button data-act="clear" icon-start="trash" appearance="outline" kind="neutral" scale="s" onClick={clear}>
          Арилгах
        </calcite-button>
      </div>
      <p className={toolHint}>Газрын зураг дээр дарж цэгүүдийг тавиад, давхар дарж дуусгана. Талбай доторх цооногууд л харагдана. Талбай, Cu, чулуулаг, оноор дээд мөрний шүүлтүүдээр шүүнэ.</p>
      <div className="filter-count text-[0.85rem] text-(--calcite-color-text-2)" data-role="count">
        {count !== null && <>Харагдаж буй цооног: <strong className="text-(--calcite-color-brand)">{count.toLocaleString()}</strong></>}
      </div>
    </div>
  );
}

function CutTool({ view }: ToolProps) {
  const { draw, clear } = useSketch(view, true);

  function updateArea(event: { currentTarget: HTMLCalciteSwitchElement }) {
    cutState.insideOnly = event.currentTarget.checked;
    if (!cutState.polygon) return;
    filterState.polygon = cutState.insideOnly ? cutState.polygon : null;
    applyFilters();
  }

  return (
    <div className={toolStack}>
      <div className={`${toolRow} flex-wrap`}>
        <calcite-button data-act="polygon" icon-start="polygon" scale="s" onClick={() => draw("polygon")}>
          Полигон
        </calcite-button>
        <calcite-button data-act="rectangle" icon-start="rectangle" scale="s" appearance="outline" onClick={() => draw("rectangle")}>
          Тэгш өнцөгт
        </calcite-button>
      </div>
      <calcite-label layout="inline">
        <calcite-switch data-role="inside" checked={cutState.insideOnly} oncalciteSwitchChange={updateArea} />
        Зөвхөн энэ талбайн цооног
      </calcite-label>
      <div className="block-stats" data-role="stats"><CutStats /></div>
      <calcite-button data-act="clear" icon-start="trash" appearance="outline" kind="neutral" scale="s" width="full" onClick={clear}>
        Зүсэлт арилгах
      </calcite-button>
    </div>
  );
}

function DrillingTime({ view, timeExtent, referenceElement }: ToolProps) {
  useLayoutEffect(() => () => { view.timeExtent = null; }, [view]);

  if (!timeExtent) return <p className={toolHint}>Огнооны мэдээлэл ачаалж байна…</p>;
  return (
    <arcgis-time-bar
      referenceElement={referenceElement}
      label="Өрөмдлөгийн он"
      format="date"
      fullTimeExtent={timeExtent}
      mode="cumulative-from-start"
      timeExtent={new TimeExtent({ start: null, end: timeExtent.end })}
      stops={{ interval: new TimeInterval({ value: 1, unit: "years" }) }}
      playRate={600}
      floating
      showPlay
      showPrevious
      showNext
      showTimeExtent
    >
      <arcgis-time-bar-slider slot="time-extent" showMin showMax showTicks />
    </arcgis-time-bar>
  );
}

function SceneSettings({ view, geology }: ToolProps) {
  const ground = view.map!.ground;
  const readSettings = useCallback(() => ({
    geology: Boolean(geology?.visible),
    terrain: ground.layers.some((layer) => layer.visible),
    opacity: Math.round(ground.opacity * 100),
    navigate: ground.navigationConstraint?.type === "none",
    only: isDrillholesOnly(),
  }), [ground, geology]);
  const [settings, setSettings] = useState(readSettings);

  useLayoutEffect(() => {
    const watch = reactiveUtils.watch(readSettings, (next) => setSettings(next));
    return () => watch.remove();
  }, [readSettings]);

  function toggleOnly(event: { currentTarget: HTMLCalciteSwitchElement }) {
    if (view.type === "3d") setDrillholesOnly(view, event.currentTarget.checked);
    setSettings(readSettings());
  }

  return (
    <div className={toolStack}>
      <calcite-label layout="inline">
        <calcite-switch
          data-role="geology"
          checked={settings.geology}
          oncalciteSwitchChange={({ currentTarget }) => { if (geology) geology.visible = currentTarget.checked; }}
        />
        Геологийн загвар (биет) харуулах
      </calcite-label>
      <calcite-button
        data-act="geology"
        icon-start="layer-3d"
        width="full"
        appearance="outline"
        onClick={() => document.dispatchEvent(new CustomEvent("geology-view"))}
      >
        Геологийн загварын харагдац
      </calcite-button>
      <calcite-label layout="inline">
        <calcite-switch
          data-role="terrain"
          checked={settings.terrain}
          oncalciteSwitchChange={({ currentTarget }) => ground.layers.forEach((layer) => (layer.visible = currentTarget.checked))}
        />
        Газрын өндөр (terrain)
      </calcite-label>
      <calcite-label>
        Газрын гадаргын тод байдал
        <calcite-slider
          min={0}
          max={100}
          step={5}
          label-handles
          value={settings.opacity}
          disabled={settings.only}
          oncalciteSliderInput={({ currentTarget }) => { ground.opacity = Number(currentTarget.value) / 100; }}
        />
      </calcite-label>
      <calcite-label layout="inline">
        <calcite-switch
          data-role="navigate"
          checked={settings.navigate}
          oncalciteSwitchChange={({ currentTarget }) => {
            ground.navigationConstraint = { type: currentTarget.checked ? "none" : "stay-above" };
          }}
        />
        Газар доогуур чөлөөтэй шилжих
      </calcite-label>
      <calcite-label layout="inline">
        <calcite-switch data-role="only" checked={settings.only} oncalciteSwitchChange={toggleOnly} />
        Зөвхөн цооног (газар, суурь зураггүй)
      </calcite-label>
    </div>
  );
}

function MeasurementTool({ is3d, referenceElement }: ToolProps) {
  const [mode, setMode] = useState<"distance" | "area">("distance");
  const modes = {
    distance: is3d ? "arcgis-direct-line-measurement-3d" : "arcgis-distance-measurement-2d",
    area: is3d ? "arcgis-area-measurement-3d" : "arcgis-area-measurement-2d",
  } as const;
  const Measurement = modes[mode];

  return (
    <div className={toolStack}>
      <calcite-segmented-control
        width="full"
        scale="s"
        oncalciteSegmentedControlChange={(event) => setMode(event.currentTarget.value === "area" ? "area" : "distance")}
      >
        <calcite-segmented-control-item value="distance" checked={mode === "distance"} icon-start="measure-line">
          Зай
        </calcite-segmented-control-item>
        <calcite-segmented-control-item value="area" checked={mode === "area"} icon-start="measure-area">
          Талбай
        </calcite-segmented-control-item>
      </calcite-segmented-control>
      <div><Measurement referenceElement={referenceElement} /></div>
    </div>
  );
}

const TOOLS: Record<string, Tool> = {
  layers: { heading: "Давхарга", Component: LayerList },
  basemap: { heading: "Суурь зураг", Component: "arcgis-basemap-gallery" },
  filter: { heading: "Талбайгаар шүүх", Component: FilterTool },
  time: { heading: "Өрөмдлөгийн он", dock: "bottom", Component: DrillingTime },
  scene: { heading: "3D тохиргоо", only3d: true, Component: SceneSettings },
  slice: { heading: "Хөндлөн огтлол", only3d: true, Component: "arcgis-slice" },
  draw: { heading: "Газрын зүсэлт", Component: CutTool },
  measure: { heading: "Хэмжилт", Component: MeasurementTool },
  profile: { heading: "Өндрийн профиль", Component: "arcgis-elevation-profile" },
};

/* ------------------------------------------------------------------ */
/* Navigation buttons (top of the same column)                         */
/* ------------------------------------------------------------------ */

const COMMANDS: Record<string, (view: MapView) => Promise<unknown> | null | void> = {
  "zoom-in": (view) => view.goTo({ zoom: view.zoom + 1 }, { duration: 300 }),
  "zoom-out": (view) => view.goTo({ zoom: view.zoom - 1 }, { duration: 300 }),
  north: (view) => (view.type === "3d" ? view.goTo({ center: view.center, heading: 0 }) : view.goTo({ center: view.center, rotation: 0 })),
  home: (view) => (context.home ? view.goTo(context.home(view)) : null),
  legend: () => context.toggleLegend?.(),
};

/* ------------------------------------------------------------------ */
/* Panel handling                                                      */
/* ------------------------------------------------------------------ */

let activeViewElement: MapElement | null = null;
const context: Partial<ToolContext> & { is3d: boolean; timeExtent?: TimeExtent } = { is3d: false };
let openTool: string | null = null;

const toolbar = byId("map-toolbar");
const panel = byId<HTMLCalcitePanelElement>("tool-panel");
const panelBody = byId("tool-panel-body");
const bottomDock = byId("bottom-dock");

function closeTool() {
  if (!openTool) return;
  const name = openTool;
  openTool = null;
  unmountFrom(TOOLS[name].dock === "bottom" ? bottomDock : panelBody);
  panel.hidden = true;
  bottomDock.hidden = true;
  toolButtons(name).forEach((button) => button.classList.remove("active"));
}

/** Buttons that open a tool: in the map toolbar or the "Харуулах" panel. */
const toolButtons = (name: string) => document.querySelectorAll(`[data-tool="${name}"], [data-mode="${name}"]`);

function openToolPanel(name: string) {
  if (!activeViewElement || !TOOLS[name]) return;
  const { Component, heading, dock, only3d } = TOOLS[name];
  if (only3d && !context.is3d) return;
  closeTool();
  openTool = name;
  if (dock === "bottom") {
    bottomDock.hidden = false;
  } else {
    panel.dataset.openTool = name;
    panel.heading = t(heading);
    panel.closed = false;
    panel.hidden = false;
  }

  // Native ArcGIS elements need only the active view reference. React tools
  // also need the shared layers and filter context.
  const content = typeof Component === "string"
    ? <Component referenceElement={activeViewElement} />
    : <Component {...context} referenceElement={activeViewElement} view={activeViewElement.view} />;
  renderInto(dock === "bottom" ? bottomDock : panelBody, content);
  toolButtons(name).forEach((button) => button.classList.add("active"));
}

// Language switched: rebuild the open tool in the new language.
document.addEventListener("langchange", () => {
  if (openTool) openToolPanel(openTool);
});

toolbar.addEventListener("click", (event) => {
  const action = (event.target as Element).closest<HTMLElement>(".tb-btn");
  if (!action || action.getAttribute("aria-disabled") === "true") return;
  if (action.dataset.cmd) {
    if (activeViewElement?.view) Promise.resolve(COMMANDS[action.dataset.cmd]?.(activeViewElement.view)).catch(() => {});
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
function showTooltip(button: HTMLElement) {
  const box = button.getBoundingClientRect();
  const label = button.querySelector(".tb-tip")?.textContent ?? button.ariaLabel;
  tooltip.textContent = button.getAttribute("aria-disabled") === "true" ? `${label} — зөвхөн 3D горимд` : label;
  tooltip.style.left = `${box.left - 10}px`;
  tooltip.style.top = `${box.top + box.height / 2}px`;
  tooltip.hidden = false;
}
toolbar.addEventListener("pointerover", (event) => {
  const button = (event.target as Element).closest<HTMLElement>(".tb-btn");
  if (button) showTooltip(button);
});
toolbar.addEventListener("pointerout", (event) => {
  if (!(event.relatedTarget instanceof Element && event.relatedTarget.closest(".tb-btn"))) tooltip.hidden = true;
});
toolbar.addEventListener("focusin", (event) => {
  const button = (event.target as Element).closest<HTMLElement>(".tb-btn");
  if (button?.matches(":focus-visible")) showTooltip(button);
});
toolbar.addEventListener("focusout", () => (tooltip.hidden = true));
toolbar.addEventListener("click", () => (tooltip.hidden = true));

/** Point the toolbar at the visible view; the open tool is rebuilt for it. */
export function setActiveView(viewElement: MapElement, is3d: boolean) {
  const reopen = openTool;
  closeTool();
  activeViewElement = viewElement;
  context.is3d = is3d;
  for (const action of toolbar.querySelectorAll<HTMLElement>(".tb-btn[data-tool]")) {
    action.setAttribute("aria-disabled", String(Boolean(TOOLS[action.dataset.tool!].only3d && !is3d)));
  }
  if (reopen && !(TOOLS[reopen].only3d && !is3d)) {
    viewElement.viewOnReady().then(() => openToolPanel(reopen));
  }
}

/** Opens a tool from elsewhere (mode chips). */
export function showTool(name: string) {
  if (openTool !== name) openToolPanel(name);
}

/** Open the tool, or close it when it is already open. */
export function toggleTool(name: string) {
  if (openTool === name) closeTool();
  else openToolPanel(name);
}

/** Drilling time range, once known. */
export function setTimeExtent(timeExtent: TimeExtent) {
  context.timeExtent = timeExtent;
  if (openTool === "time") openToolPanel("time");
}

/** Geology model group, label layers (names, depth ticks) and the home view. */
export function setToolContext({ geology, home, labels, toggleLegend }: ToolContext) {
  context.toggleLegend = toggleLegend;
  context.geology = geology;
  context.home = home;
  context.labels = labels;
}
