import type GroupLayer from "@arcgis/core/layers/GroupLayer";
import type TileLayer from "@arcgis/core/layers/TileLayer";
import { byId, type MapElement } from "./dom";
import * as reactiveUtils from "@arcgis/core/core/reactiveUtils";

export function setupRasterPreview(group: GroupLayer, activeViewElement: () => MapElement, restoreGround: () => void) {
  const select = byId<HTMLSelectElement>("raster-preview");
  const status = byId("raster-status");
  for (const layer of group.layers) select.add(new Option(layer.title ?? layer.id, layer.id));

  select.addEventListener("change", () => {
    const layer = group.layers.find((item) => item.id === select.value);
    if (layer) {
      restoreGround();
      layer.visible = true;
    }
    group.visible = Boolean(layer);
  });

  // The layer list and the preview menu control the same exclusive group.
  const selectedLayer = () => group.visible ? group.layers.find((layer) => layer.visible) as TileLayer | undefined : null;
  let request = 0;
  reactiveUtils.watch(selectedLayer, async (layer) => {
    const current = ++request;
    select.value = layer?.id ?? "";
    status.hidden = !layer;
    if (!layer) return;
    status.textContent = "Растер ачаалж байна…";

    try {
      await layer.load();
      if (current !== request || selectedLayer() !== layer) return;
      const element = activeViewElement();
      await element.viewOnReady();
      if (current !== request || selectedLayer() !== layer) return;
      if (!element.hidden) {
        const view = element.view;
        const metadata = layer.sourceJSON as { minLOD: number; maxLOD: number };
        // Stay one level inside the published cache, even on a small screen.
        const level = Math.max(metadata.minLOD, metadata.maxLOD - 1);
        const scale = layer.tileInfo.lods.find((lod) => lod.level === level)?.scale;
        await view.goTo({
          target: layer.fullExtent!.center,
          ...(scale ? { scale } : {}),
          ...(view.type === "3d" ? { tilt: 0 } : {}),
        }, { animate: false });
        await view.whenLayerView(layer);
      }
      if (current === request) status.hidden = true;
    } catch (error) {
      if (current !== request) return;
      if (error instanceof Error && error.name === "AbortError") {
        status.hidden = true;
      } else {
        status.textContent = "Растер ачаалж чадсангүй.";
        console.warn("Растер", layer.id, error);
      }
    }
  }, { initial: true });
}
