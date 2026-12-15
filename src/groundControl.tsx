/**
 * Ground see-through slider at the bottom of the 3D map: changes
 * map.ground.opacity directly and follows every other change to it (cut
 * tool, geology view, scene settings, selection dimming).
 */

import type Map from "@arcgis/core/Map";
import { byId } from "./dom";
import * as reactiveUtils from "@arcgis/core/core/reactiveUtils";
import { isDrillholesOnly } from "./isolate";

export function setupGroundControl(map: Map) {
  const root = byId("ground-control");
  const input = root.querySelector("input")!;
  const value = root.querySelector(".gc-value")!;
  let dragging = false;

  const show = (opacity: number) => {
    const percent = Math.round(opacity * 100);
    value.textContent = `${percent} %`;
    root.style.setProperty("--gc-fill", `${percent}%`);
    if (!dragging) input.value = String(percent);
    // "Газаргүй" mode hides the ground: the slider would do nothing there.
    const off = isDrillholesOnly();
    input.disabled = off;
    root.classList.toggle("disabled", off);
    root.title = off ? "«Газаргүй» горимд газар нуугдсан" : "";
  };

  reactiveUtils.watch(() => map.ground.opacity, show, { initial: true });

  input.addEventListener("input", () => {
    dragging = true;
    const opacity = Number(input.value) / 100;
    map.ground.opacity = opacity;
    // Lets the selection dimming restore this value instead of the old one.
    document.dispatchEvent(new CustomEvent("ground-opacity", { detail: opacity }));
  });
  input.addEventListener("change", () => (dragging = false));
  input.addEventListener("pointerup", () => (dragging = false));

  // Quick presets: click the label to cycle solid -> half -> faint
  root.querySelector(".gc-label")!.addEventListener("click", () => {
    if (input.disabled) return;
    const now = Math.round(map.ground.opacity * 100);
    const next = now > 70 ? 50 : now > 25 ? 15 : 100;
    input.value = String(next);
    input.dispatchEvent(new Event("input"));
    dragging = false;
  });
}
