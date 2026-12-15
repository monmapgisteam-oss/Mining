import { Header } from "./Header";
import { LayerControls, MapToolbar } from "./MapControls";
import MapRuntime from "./MapRuntime";

function Splitter({ side, label }: { side: "left" | "right"; label: string }) {
  return (
    <div
      className="splitter relative grid min-w-0 cursor-col-resize touch-none place-items-center outline-none max-[1001px]:hidden"
      data-side={side}
      role="separator"
      aria-orientation="vertical"
      aria-controls="map-card"
      aria-label={label}
      tabIndex={0}
    >
      <span className="grip" />
    </div>
  );
}

const sidebar = "side flex min-h-0 min-w-0 flex-col gap-2 overflow-y-auto [scrollbar-width:thin]";
const card = "card flex min-h-0 flex-col rounded-[14px] border border-solid border-(--app-border) bg-(--app-card) shadow-(--app-shadow)";
const cardHead = "card-head border-0 border-b border-solid border-(--app-border) px-4 pt-3 pb-2.5";
const cardBody = "card-body overflow-y-auto px-4 pt-3 pb-4 [scrollbar-width:thin]";

function LegendAndLog() {
  return (
    <aside className={`${sidebar} left`}>
      <section className={card} id="hole-column" hidden>
        <header className={cardHead}>
          <h3>Цооногийн бүтэц</h3>
          <p>Чулуулгийн давхарга, Cu агуулга гүнээр</p>
        </header>
        <div className={cardBody} id="hole-column-body" />
      </section>
      <section className={card} id="legend-card" hidden>
        <header
          className={`${cardHead} foldable flex cursor-pointer items-center justify-between select-none`}
          id="legend-head"
          title="Нээх / хураах"
        >
          <div>
            <h3>Тайлбар</h3>
            <p>Дарж шүүнэ · давхар дарвал зөвхөн тэр</p>
          </div>
          <calcite-icon className="fold-icon" icon="chevron-up" scale="s" />
        </header>
        <div className={cardBody} id="legend-body" />
      </section>
    </aside>
  );
}

function SelectionDetails() {
  return (
    <aside className={`${sidebar} right`}>
      <section className={`${card} flex-1`}>
        <header className={`${cardHead} flex items-start justify-between gap-2`}>
          <div>
            <h3 id="detail-title">Ерөнхий мэдээлэл</h3>
            <p id="detail-subtitle" />
          </div>
          <button className="round-button small" id="detail-clear" type="button" title="Сонголт арилгах" hidden>
            <calcite-icon icon="x" scale="s" />
          </button>
        </header>
        <div className={cardBody} id="detail-body" />
      </section>
    </aside>
  );
}

function MapPanel() {
  return (
    <section
      className="map-card @container relative min-w-0 overflow-hidden rounded-[14px] border border-solid border-(--app-border) bg-[#cfd5cf] shadow-(--app-shadow) max-[1001px]:order-first max-[1001px]:h-[clamp(240px,68dvh,720px)] max-[1001px]:flex-none"
      id="map-card"
    >
      <arcgis-map id="map-2d" />
      <arcgis-scene id="map-3d" hidden />
      <LayerControls />
      <MapToolbar />
      <calcite-panel id="tool-panel" className="tool-popover" closable hidden>
        <div id="tool-panel-body" className="p-3" />
      </calcite-panel>
      <div id="bottom-dock" className="bottom-dock" hidden />
      <div id="hover-tip" className="hover-tip" hidden />
      <div id="compare-tray" className="compare-tray" hidden />
      <section id="compare-view" className="compare-view" hidden />
      <div id="status-bar" className="status-bar"><b /><span /></div>
      <div id="ground-control" className="ground-control" hidden>
        <button type="button" className="gc-label" title="Дарж солих: 100 → 50 → 15 %">
          <calcite-icon icon="surface" scale="s" />
          Газрын гадарга
        </button>
        <input type="range" min="0" max="100" step="1" defaultValue="60" aria-label="Газрын гадаргын тод байдал" />
        <span className="gc-value">60 %</span>
      </div>
      <div id="load-status" className="load-status" role="status" aria-live="polite">
        <span className="spinner" />
        <b>Цооног ачаалж байна…</b>
      </div>
    </section>
  );
}

export default function Home() {
  return (
    <>
      <div className="app-root flex h-dvh flex-col">
        <Header />
        <main className="workspace flex min-h-0 flex-1 flex-col p-2.5 pt-2 max-[1001px]:overflow-x-hidden max-[1001px]:overflow-y-auto max-[1001px]:pt-2.5">
          <div className="columns no-left grid min-h-0 flex-1 max-[1001px]:flex max-[1001px]:flex-none max-[1001px]:flex-col max-[1001px]:gap-3.5">
            <LegendAndLog />
            <Splitter side="left" label="Зүүн самбарын өргөн" />
            <MapPanel />
            <Splitter side="right" label="Баруун самбарын өргөн" />
            <SelectionDetails />
          </div>
        </main>
      </div>
      <MapRuntime />
    </>
  );
}
