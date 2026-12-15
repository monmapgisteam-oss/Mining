"use client";

import { useEffect, useState } from "react";

// Use the screen size only on first visit. An explicit choice survives reloads.
function useFolded(storageKey: string, defaultQuery: string) {
  const [folded, setFolded] = useState(false);

  useEffect(() => {
    const saved = localStorage.getItem(storageKey);
    setFolded(saved === null ? window.matchMedia(defaultQuery).matches : saved === "1");
  }, [storageKey, defaultQuery]);

  function toggle() {
    setFolded(!folded);
    localStorage.setItem(storageKey, folded ? "0" : "1");
  }

  return [folded, toggle] as const;
}

const layers = [
  { id: "drill", icon: "pin-tear", label: "Цооног", title: "Цооногийн зам, Cu агуулга" },
  { id: "geology", icon: "layer-3d", label: "Геологийн загвар", title: "Тооцоолсон хүдрийн биет" },
  { id: "geodata", icon: "layers", label: "Гео мэдээллийн сан", title: "Хил, тусгай зөвшөөрөл, геохимийн судалгаа" },
  { id: "names", icon: "label", label: "Нэр", title: "Цооногийн нэр" },
  { id: "ticks", icon: "number", label: "Гүний тоо", title: "50 м тутмын гүний тоо" },
] as const;

const panel = "flex flex-col rounded-xl border border-solid border-(--app-border) bg-(--app-card) shadow-(--app-shadow)";
const chip = "chip inline-flex cursor-pointer items-center gap-[9px] rounded-lg border border-solid border-transparent bg-transparent px-[9px] py-[7px] [font-family:inherit] text-[0.82rem] font-medium whitespace-nowrap text-(--app-text) hover:bg-(--app-accent-soft)";

function LayerToggle({ id, icon, label, title }: { id: string; icon: React.ComponentProps<"calcite-icon">["icon"]; label: string; title: string }) {
  return (
    <button className={`${chip} toggle`} data-layer={id} type="button" title={title}>
      <calcite-icon icon={icon} scale="s" />
      {label}
      <calcite-icon className="chip-check ml-auto" icon="check" scale="s" />
    </button>
  );
}

export function LayerControls() {
  const [folded, toggle] = useFolded("chipsFolded", "(width < 1200px)");
  return (
    <div
      className={`${panel} side-chips absolute top-3 left-3 z-3 max-h-[calc(100%-64px)] w-[190px] gap-[3px] overflow-y-auto p-2 [scrollbar-width:none] ${folded ? "folded" : ""}`}
      id="mode-chips"
    >
      <button
        className="side-chips-head -mt-0.5 mb-1 flex w-full cursor-pointer items-center justify-between rounded-md border-0 bg-transparent px-1.5 py-1 [font-family:inherit] text-[0.72rem] font-bold tracking-[0.06em] text-(--app-text-2) uppercase"
        id="chips-head"
        type="button"
        onClick={toggle}
        aria-expanded={!folded}
        aria-controls="chips-body"
      >
        <span>Харуулах</span>
        <calcite-icon icon={folded ? "chevron-down" : "chevron-up"} scale="s" />
      </button>
      <div className="side-chips-body flex flex-col gap-[3px]" id="chips-body">
        {layers.map((layer) => <LayerToggle key={layer.id} {...layer} />)}
        <span className="mx-0.5 my-1 h-px bg-(--app-border)" aria-hidden="true" />
        <LayerToggle
          id="only"
          icon="cube"
          label="Газрыг нуух"
          title="Газрын гадарга, суурь зургийг нууж зөвхөн цооног, биетийг харуулна"
        />
        <button className={`${chip} action`} data-mode="draw" type="button" title="Талбай зурж тэр хэсгийн цооногийн нэр, гүн, нөөцийг харах">
          <calcite-icon icon="scissors" scale="s" />
          Газрын зүсэлт
        </button>
        <span className="mx-0.5 my-1 h-px bg-(--app-border)" aria-hidden="true" />
        <div className="raster-preview grid min-w-0 gap-1 text-[0.75rem] font-semibold text-(--app-text-2)">
          <div className="flex items-center justify-between gap-1">
            <label htmlFor="raster-preview">Растер турших</label>
            <a
              className="py-1 text-(--app-accent-text) underline-offset-2"
              href="/raster-preview/"
              target="_blank"
              rel="noopener"
              aria-label="Растерын дээжийг шинэ цонхонд нээх"
            >
              Дээж <span aria-hidden="true">↗</span>
            </a>
          </div>
          <select id="raster-preview">
            <option value="">Унтраалттай</option>
          </select>
        </div>
        <span id="raster-status" className="raster-status" role="status" hidden />
      </div>
    </div>
  );
}

function ToolbarButton({ icon, label, tip = label, children, className = "", ...props }: React.ComponentProps<"button"> & {
  icon?: React.ComponentProps<"calcite-icon">["icon"];
  label: string;
  tip?: string;
}) {
  return (
    <button
      type="button"
      className={`tb-btn relative grid size-[34px] cursor-pointer place-items-center rounded-lg border-0 bg-transparent p-0 text-(--app-text-2) transition-colors hover:bg-(--app-accent-soft) hover:text-(--app-accent-text) ${className}`}
      aria-label={label}
      {...props}
    >
      {icon ? <calcite-icon icon={icon} scale="s" /> : children}
      <span className="tb-tip hidden">{tip}</span>
    </button>
  );
}

const group = `tb-group ${panel} pointer-events-auto flex-none gap-0.5 p-[3px]`;

function FullscreenButton() {
  const [fullscreen, setFullscreen] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    const update = () => {
      setFullscreen(Boolean(document.fullscreenElement));
      setUnavailable(!document.fullscreenEnabled);
    };
    update();
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      // Browsers can decline a fullscreen request even when the API exists.
      setUnavailable(true);
    }
  }

  const label = fullscreen ? "Бүтэн дэлгэцээс гарах" : "Дэлгэц дүүргэх";
  return (
    <ToolbarButton
      id="fullscreen"
      icon={fullscreen ? "full-screen-exit" : "full-screen"}
      label={unavailable ? "Бүтэн дэлгэцийн горим боломжгүй байна" : label}
      onClick={toggleFullscreen}
    />
  );
}

export function MapToolbar() {
  const [folded, toggle] = useFolded("toolbarFolded", "(height < 700px)");
  return (
    <div
      className={`map-toolbar pointer-events-none absolute top-3 right-3 bottom-10 z-3 flex flex-col gap-2 overflow-y-auto [scrollbar-width:none] ${folded ? "folded" : ""}`}
      id="map-toolbar"
    >
      <div className={`${group} tb-keep`}>
        <ToolbarButton
          className="tb-fold"
          id="tb-fold"
          onClick={toggle}
          aria-expanded={!folded}
          aria-controls="map-toolbar"
          icon={folded ? "chevrons-down" : "chevrons-up"}
          label={folded ? "Хэрэгслийг дэлгэх" : "Хэрэгслийг хураах"}
        />
      </div>
      <div className={`${group} tb-views tb-keep`} id="view-toggle" role="group" aria-label="Харагдац">
        <ToolbarButton className="tb-text" data-view="2d" label="2D рүү буцах">2D</ToolbarButton>
        <ToolbarButton className="tb-text" data-view="3d" label="3D харагдац">3D</ToolbarButton>
      </div>
      <div className={group}>
        <ToolbarButton data-cmd="zoom-in" icon="plus" label="Ойртуулах" />
        <ToolbarButton data-cmd="zoom-out" icon="minus" label="Холдуулах" />
        <ToolbarButton data-cmd="north" icon="compass-north-circle" label="Хойд зүг" tip="Хойд зүг рүү эргүүлэх" />
        <ToolbarButton data-cmd="home" icon="home" label="Анхны байрлал" />
        <FullscreenButton />
      </div>
      <div className={group}>
        <ToolbarButton data-cmd="legend" icon="legend" label="Тайлбар" tip="Тайлбар ба шүүлт" />
        <ToolbarButton data-tool="layers" icon="layers" label="Давхарга" />
        <ToolbarButton data-tool="basemap" icon="map" label="Суурь зураг" />
        <ToolbarButton data-tool="filter" icon="polygon" label="Талбайгаар шүүх" tip="Зурсан талбайгаар шүүх" />
        <ToolbarButton data-tool="time" icon="clock" label="Өрөмдлөгийн он" />
      </div>
      <div className={group}>
        <ToolbarButton data-tool="scene" icon="sliders-horizontal" label="3D тохиргоо" />
        <ToolbarButton data-tool="slice" icon="slice" label="Хөндлөн огтлол" tip="Хөндлөн огтлол (3D)" />
        <ToolbarButton data-tool="measure" icon="measure" label="Хэмжилт" />
        <ToolbarButton data-tool="profile" icon="altitude" label="Өндрийн профиль" />
      </div>
    </div>
  );
}
