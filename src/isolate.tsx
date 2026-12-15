import type SceneView from "@arcgis/core/views/SceneView";
import type Layer from "@arcgis/core/layers/Layer";

/**
 * "Drillholes only" mode for the 3D view: hides the terrain, basemap and all
 * groups except the drillholes, so the holes stand on their own in space
 * (like Esri's drillhole sample scene). Turning it off restores everything.
 */

const DRILL_GROUP = "Цооног";
const BACKGROUND = [26, 28, 31, 1];

type Visibility = [Layer, boolean];
let saved: {
  groundOpacity: number;
  weather: SceneView["environment"]["weather"] | null;
  base: Visibility[];
  groups: Visibility[];
} | null = null;

export const isDrillholesOnly = () => saved !== null;

export function setDrillholesOnly(view: SceneView, on: boolean) {
  const { map, environment } = view;
  const baseLayers = [...map!.basemap!.baseLayers, ...map!.basemap!.referenceLayers];
  const otherGroups = map!.layers.filter((layer) => layer.title !== DRILL_GROUP && layer.listMode !== "hide");

  if (on && !saved) {
    saved = {
      groundOpacity: map!.ground.opacity,
      weather: environment.weather?.clone?.() ?? null,
      base: baseLayers.map((layer) => [layer, layer.visible]),
      groups: otherGroups.toArray().map((layer) => [layer, layer.visible]),
    };
    map!.ground.opacity = 0;
    baseLayers.forEach((layer) => (layer.visible = false));
    otherGroups.forEach((layer) => (layer.visible = false));
    environment.atmosphereEnabled = false;
    environment.starsEnabled = false;
    environment.background = { type: "color", color: BACKGROUND };
    environment.weather = { type: "sunny", cloudCover: 0 };
  } else if (!on && saved) {
    map!.ground.opacity = saved.groundOpacity;
    if (saved.weather) environment.weather = saved.weather;
    saved.base.forEach(([layer, visible]) => (layer.visible = visible));
    saved.groups.forEach(([layer, visible]) => (layer.visible = visible));
    saved = null;
    // Back to the sky; the underground check in main.tsx takes over again.
    environment.atmosphereEnabled = true;
    environment.starsEnabled = true;
    environment.background = null;
  }
}
