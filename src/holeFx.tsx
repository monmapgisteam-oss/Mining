/**
 * Animations for the selected hole:
 *  - fadeTo:    the other layers fade out / back smoothly;
 *  - flyToHole: an arc flight (rise over the pit, then dive to the hole);
 *  - ping:      rings spreading from the collar;
 *  - drillDown: the hole draws itself from the collar to the bottom.
 * Every animation stops when a newer one starts (token) and is skipped
 * when the system asks for reduced motion.
 */

import Camera from "@arcgis/core/Camera";
import type SceneView from "@arcgis/core/views/SceneView";
import type GraphicsLayer from "@arcgis/core/layers/GraphicsLayer";
import type Point from "@arcgis/core/geometry/Point";
import type GraphicType from "@arcgis/core/Graphic";
import type { GraphicProperties } from "@arcgis/core/Graphic";
import Polyline from "@arcgis/core/geometry/Polyline";

type FadeTarget = [{ opacity: number }, number];

export const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

let token = 0;
/** Cancels every running animation. */
export function cancelFx() {
  token++;
}

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const easeOut = (t: number) => 1 - (1 - t) ** 3;

/** Calls step(t) with t 0 -> 1 over ms; resolves false if cancelled. */
function animate(ms: number, step: (progress: number) => void, ease = easeInOut) {
  const mine = token;
  if (reducedMotion() || ms <= 0) {
    step(1);
    return Promise.resolve(true);
  }
  return new Promise<boolean>((resolve) => {
    const start = performance.now();
    const frame = (now: number) => {
      if (mine !== token) return resolve(false);
      const t = Math.min(1, (now - start) / ms);
      step(ease(t));
      if (t < 1) requestAnimationFrame(frame);
      else resolve(true);
    };
    requestAnimationFrame(frame);
  });
}

/** [[object with .opacity, target]] -> smooth change. */
export function fadeTo(targets: FadeTarget[], ms = 400) {
  const from = targets.map(([object]) => object.opacity);
  return animate(ms, (t) => targets.forEach(([object, to], i) => (object.opacity = from[i] + (to - from[i]) * t)));
}

/**
 * 3D: rise above the pit halfway, then dive to the hole's camera.
 * Short hops (neighbouring holes) go straight.
 */
export async function flyToHole(view: SceneView, camera: Camera) {
  if (reducedMotion()) return view.goTo(camera, { animate: false }).catch(() => {});
  const mine = token;
  const now = view.camera.position;
  const dest = camera.position;
  // Ground distance (Web Mercator units shrunk back to metres)
  const lat = 2 * Math.atan(Math.exp(dest.y / 6378137)) - Math.PI / 2;
  const metres = Math.hypot(dest.x - now.x, dest.y - now.y) * Math.cos(lat);
  if (metres > 700) {
    const rise = new Camera({
      position: {
        x: (now.x + dest.x) / 2,
        y: (now.y + dest.y) / 2,
        z: Math.max(now.z ?? 0, dest.z ?? 0) + Math.min(metres * 0.55, 2500),
        spatialReference: dest.spatialReference,
      },
      heading: camera.heading,
      tilt: 45,
    });
    await view.goTo(rise, { duration: 900, easing: "cubic-in" }).catch(() => {});
    if (mine !== token) return;
  }
  await view.goTo(camera, { duration: metres > 700 ? 1300 : 1100, easing: metres > 700 ? "cubic-out" : "cubic-in-out" }).catch(() => {});
}

/** Rings spreading from a point (3 waves). */
export async function ping(layer: GraphicsLayer, Graphic: typeof GraphicType, point: Point, is3d: boolean, color = [0, 229, 255]) {
  const rings = [0, 1, 2].map(() => new Graphic({ geometry: point }));
  const symbol = (t: number): GraphicProperties["symbol"] => {
    const size = 10 + 90 * t;
    const alpha = 0.95 * (1 - t);
    return is3d
      ? {
          type: "point-3d",
          symbolLayers: [
            { type: "icon", resource: { primitive: "circle" }, size, material: { color: [0, 0, 0, 0] }, outline: { color: [...color, alpha], size: 4 } },
          ],
        }
      : { type: "simple-marker", style: "circle", size, color: [0, 0, 0, 0], outline: { color: [...color, alpha], width: 3 } };
  };
  if (reducedMotion()) return;
  rings.forEach((ring) => (ring.symbol = symbol(1)));
  layer.addMany(rings);
  await Promise.all(
    rings.map(
      (ring, i) =>
        new Promise((resolve) => setTimeout(resolve, i * 380)).then(() => animate(1100, (t) => (ring.symbol = symbol(t)), easeOut)),
    ),
  );
  layer.removeMany(rings);
}

/**
 * Draws the hole from the collar down: the trace graphics grow along the
 * path, each Cu interval appears when the tip reaches it.
 * @param lines     graphics sharing the full trace geometry
 * @param intervals graphics (Cu intervals) shown as the tip passes them
 */
export function drillDown(trace: Polyline, lines: GraphicType[], intervals: GraphicType[], ms = 1100) {
  const pts = trace.paths[0];
  const cumulative = [0];
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay, az = 0] = pts[i - 1];
    const [bx, by, bz = 0] = pts[i];
    cumulative.push(cumulative[i - 1] + Math.hypot(bx - ax, by - ay, bz - az));
  }
  const total = cumulative.at(-1) || 1;
  const topOf = (graphic: GraphicType) => Math.max(...(graphic.geometry as Polyline).paths[0].map((p) => p[2] ?? 0));
  const tops = intervals.map(topOf);
  intervals.forEach((g) => (g.visible = false));

  const partial = (t: number) => {
    const target = total * t;
    const out = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      if (cumulative[i] <= target) {
        out.push(pts[i]);
        continue;
      }
      const f = (target - cumulative[i - 1]) / (cumulative[i] - cumulative[i - 1] || 1);
      const [ax, ay, az = 0] = pts[i - 1];
      const [bx, by, bz = 0] = pts[i];
      out.push([ax + (bx - ax) * f, ay + (by - ay) * f, az + (bz - az) * f]);
      break;
    }
    if (out.length === 1) out.push(out[0]);
    return out;
  };

  return animate(
    ms,
    (t) => {
      const path = partial(t);
      const geometry = new Polyline({ paths: [path], hasZ: true, spatialReference: trace.spatialReference });
      lines.forEach((g) => (g.geometry = geometry));
      const tipZ = path.at(-1)![2] ?? 0;
      intervals.forEach((g, i) => (g.visible = t >= 1 || tipZ <= tops[i]));
      if (t >= 1) lines.forEach((g) => (g.geometry = trace));
    },
    (t) => t,
  );
}
