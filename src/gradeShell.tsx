/**
 * "Geological model" computed in the browser from the drillhole database:
 *  - Cu grade shells: smooth 3D bodies around the composites above a cut-off
 *    (see shellWorker.tsx);
 *  - the pre-mining surface, from the collars of holes drilled before the pit
 *    (their RL is above today's ground).
 * Indicative only: not a resource model.
 */

import type Ground from "@arcgis/core/Ground";
import type Extent from "@arcgis/core/geometry/Extent";
import type Polygon from "@arcgis/core/geometry/Polygon";
import SpatialReference from "@arcgis/core/geometry/SpatialReference";
import type { Collar, Drill } from "./drillholes";
import type { Volume, WorkerRequest, WorkerResults } from "./shellWorker";
import { mark } from "./perfMark";
import { utmToMercator, utmToMercatorXYZ } from "./utm";
import GroupLayer from "@arcgis/core/layers/GroupLayer";
import GraphicsLayer from "@arcgis/core/layers/GraphicsLayer";
import Graphic from "@arcgis/core/Graphic";
import Mesh from "@arcgis/core/geometry/Mesh";
import MeshComponent from "@arcgis/core/geometry/support/MeshComponent";
import Multipoint from "@arcgis/core/geometry/Multipoint";
import * as projectOperator from "@arcgis/core/geometry/operators/projectOperator";
import * as reactiveUtils from "@arcgis/core/core/reactiveUtils";

type ModelInputs = { getSamples: Drill["getAssaySamples"]; getCollars: Drill["getCollars"]; ground: Ground };
type Request = <M extends WorkerRequest>(message: M, transfer?: Transferable[]) => Promise<WorkerResults[M["type"]]>;
export type GradePoint = Volume & { tonnes: number; copper: number };
export type GeologyModel = GroupLayer & {
  bodyLayers: GraphicsLayer[];
  whenBuilt(): Promise<Extent | null>;
  getCutoffs(): number[];
  getGradeCurve(): Promise<GradePoint[]>;
  setCutoffs(cutoffs: number[]): Promise<void>;
  volumeIn(polygon?: Polygon | null): Promise<GradePoint[] | null>;
};

const UTM = { wkid: 32648 };
const VIEW_SR = { wkid: 3857 };

// Colours as in Esri's drillhole sample scene (yellow / red bodies)
// Outer (low grade) and inner (ore) body; cut-offs change with the slider.
export const SHELLS = [
  { cutoff: 0.2, color: [255, 240, 70, 0.55] },
  { cutoff: 0.4, color: [240, 50, 40, 0.92] },
];
export const shellTitle = (cutoff: number) => `Cu ≥ ${cutoff.toFixed(2)} %`;

// Ore density for the tonnage (porphyry Cu ore, t/m³)
export const ORE_DENSITY = 2.65;
// Same percent scale for the model controls and both grade–tonnage charts.
export const CU_STEP = 0.05;
export const CU_MAX = 1.5;
const CURVE_CUTOFFS = Array.from({ length: CU_MAX / CU_STEP }, (_, i) => Number(((i + 1) * CU_STEP).toFixed(2)));
export const PRE_MINING = { title: "Уурхайн анхны гадарга (хуучин амсруудаас)", color: [150, 90, 220, 0.55] };

const KERNEL = { radiusH: 200, radiusV: 90, minWeight: 1.5 };
const BLUR = 6; // grid blur passes: joins the blobs into continuous bodies
const MIN_PART = 0.01; // drop pieces under 1 % of a shell's faces
const SMOOTHING = 30; // Taubin iterations
const CELL = 20; // horizontal grid spacing (m)
const CELL_Z = 12; // vertical grid spacing (m)
const MAX_NODES = 8_000_000;

const GROUP_TITLE = "Геологийн загвар (тооцоолсон)";

async function ensureProjection() {
  if (!projectOperator.projectIsLoaded()) await projectOperator.projectLoad();
}

/** UTM [x, y] list -> Multipoint in the view's spatial reference. */
function toView(points: number[][]) {
  return new Multipoint({ points: points.map(([x, y]) => utmToMercator(x, y)), spatialReference: VIEW_SR });
}

/** Today's ground height at UTM [x, y] points (Infinity where unknown). */
async function groundHeights(ground: Ground, points: number[][]) {
  const heights = new Float32Array(points.length).fill(Infinity);
  try {
    await ground.load();
    // In chunks: one huge multipoint overflows the stack in the API.
    const CHUNK = 15000;
    for (let start = 0; start < points.length; start += CHUNK) {
      const { geometry } = await ground.queryElevation(toView(points.slice(start, start + CHUNK)));
      (geometry as Multipoint).points.forEach((p, i) => {
        if (Number.isFinite(p[2]) && Math.abs(p[2]) < 1e5) heights[start + i] = p[2];
      });
    }
  } catch (error) {
    console.warn("Газрын өндөргүйгээр тооцооллоо", error);
  }
  return heights;
}

function meshGraphic(positionsUtm: Float64Array, faces: Uint32Array, color: number[]) {
  const mesh = new Mesh({
    vertexAttributes: { position: utmToMercatorXYZ(positionsUtm) },
    components: [new MeshComponent({ faces, shading: "smooth" })],
    spatialReference: VIEW_SR,
  });
  return new Graphic({ geometry: mesh, symbol: { type: "mesh-3d", symbolLayers: [{ type: "fill", material: { color } }] } });
}

function withTonnage(stats: Volume) {
  const tonnes = stats.volume * ORE_DENSITY;
  return { ...stats, tonnes, copper: stats.meanCu === null ? 0 : (tonnes * stats.meanCu) / 100 };
}

async function bodyGraphics(request: Request, cutoff: number, shellIndex: number) {
  const { bodies } = await request({
    type: "shell", cutoff, cutoffs: CURVE_CUTOFFS, smoothing: SMOOTHING, minPart: MIN_PART,
  });
  return bodies.map(({ positions, faces, stats }, index) => {
    const graphic = meshGraphic(positions, faces, SHELLS[shellIndex].color);
    graphic.attributes = { ...withTonnage(stats), curve: stats.curve.map(withTonnage), shellIndex, bodyNumber: index + 1 };
    return graphic;
  });
}

/**
 * @param getSamples () => Promise<[{holeId, x, y, z, cu, length}]> Cu samples (UTM)
 * @param getCollars () => Promise<[{x, y, rl, surfaceMd}]> collars (UTM)
 * @param ground     map.ground, to cut at today's surface
 */
export function createGeologyModel({ getSamples, getCollars, ground }: ModelInputs) {
  const newLayer = (title: string) => new GraphicsLayer({ title, elevationInfo: { mode: "absolute-height" } });
  const shellLayers = SHELLS.map((shell) => newLayer(shellTitle(shell.cutoff)));
  const surfaceLayer = newLayer(PRE_MINING.title);

  const group = new GroupLayer({
    title: GROUP_TITLE,
    visible: false,
    layers: [...shellLayers, surfaceLayer], // last = top of the list
  }) as GeologyModel;

  let built: Promise<void> | null = null;
  let model: Awaited<ReturnType<typeof buildShells>> | null = null; // worker RPC and whole-grid curve, once the grid is estimated
  const build = () => {
    if (built) return built;
    group.title = `${GROUP_TITLE} — тооцоолж байна…`;
    built = ensureProjection()
      .then(() =>
        Promise.all([
          buildShells(shellLayers, { getSamples, ground }),
          buildPreMiningSurface(surfaceLayer, { getCollars, ground }),
        ]),
      )
      .then(([result]) => {
        model = result;
        group.title = GROUP_TITLE;
      })
      .catch((error) => {
        group.title = `${GROUP_TITLE} — алдаа`;
        console.error("Геологийн загвар тооцоолж чадсангүй", error);
        // Next time the group is shown (or the view is asked for), try again.
        built = null;
        shellLayers.forEach((layer) => layer.removeAll());
        surfaceLayer.removeAll();
        reactiveUtils.when(() => !group.visible, () => reactiveUtils.when(() => group.visible, build, { once: true }), { once: true });
      });
    return built;
  };
  // Heavy: only computed the first time the group is switched on.
  reactiveUtils.when(() => group.visible, build, { once: true, initial: true });

  // The historic surface is a separate mesh, without ore-body statistics.
  group.bodyLayers = shellLayers;
  group.whenBuilt = async () => {
    await build();
    let extent: Extent | null = null;
    for (const layer of shellLayers) {
      layer.graphics.forEach(({ geometry }) => {
        if (geometry?.extent) extent = extent ? extent.union(geometry.extent) : geometry.extent.clone();
      });
    }
    return extent;
  };

  /** Current cut-offs [outer, inner]. */
  group.getCutoffs = () => SHELLS.map((shell) => shell.cutoff);
  group.getGradeCurve = async () => {
    await build();
    return model?.curve ?? [];
  };

  /** New cut-offs: the two bodies are re-extracted from the kept grid. */
  let pendingCutoffs = Promise.resolve();
  group.setCutoffs = (cutoffs) => {
    const update = pendingCutoffs.then(async () => {
      await build();
      if (!model) return;
      group.title = `${GROUP_TITLE} — тооцоолж байна…`;
      try {
        // Prepare both thresholds before replacing any visible body.
        const changes = await Promise.all(cutoffs.map((cutoff, index) =>
          SHELLS[index].cutoff === cutoff ? null : bodyGraphics(model!.request, cutoff, index)
        ));
        changes.forEach((graphics, index) => {
          if (!graphics) return;
          const cutoff = cutoffs[index];
          SHELLS[index].cutoff = cutoff;
          shellLayers[index].title = shellTitle(cutoff);
          shellLayers[index].removeAll();
          shellLayers[index].addMany(graphics);
        });
      } finally {
        group.title = GROUP_TITLE;
      }
    });
    pendingCutoffs = update.catch(() => {});
    return update;
  };

  /**
   * Volume, tonnage and mean Cu of both bodies inside a polygon (view SR),
   * or in the whole model without one. Only below today's ground.
   */
  group.volumeIn = async (polygon = null) => {
    await build();
    if (!model) return null;
    let rings = null;
    if (polygon) {
      await ensureProjection();
      rings = (projectOperator.projectExecute(polygon, new SpatialReference(UTM)) as Polygon).rings;
    }
    const { volumes } = await model.request({ type: "volume", rings, cutoffs: group.getCutoffs() });
    return volumes.map(withTonnage);
  };
  return group;
}

/* ------------------------------------------------------------------ */
/* Grade shells                                                        */
/* ------------------------------------------------------------------ */

async function buildShells(layers: GraphicsLayer[], { getSamples, ground }: Omit<ModelInputs, "getCollars">) {
  const samples = await getSamples();
  mark("samples " + samples.length);
  if (!samples.length) return;

  // Grid around the samples (padded by the search radius)
  const pad = KERNEL.radiusH + CELL;
  const padZ = KERNEL.radiusV + CELL_Z;
  const box = { xmin: Infinity, ymin: Infinity, zmin: Infinity, xmax: -Infinity, ymax: -Infinity, zmax: -Infinity };
  for (const s of samples) {
    box.xmin = Math.min(box.xmin, s.x); box.xmax = Math.max(box.xmax, s.x);
    box.ymin = Math.min(box.ymin, s.y); box.ymax = Math.max(box.ymax, s.y);
    box.zmin = Math.min(box.zmin, s.z); box.zmax = Math.max(box.zmax, s.z);
  }
  let cell = CELL;
  let cellZ = CELL_Z;
  const dims = () => [
    Math.ceil((box.xmax - box.xmin + 2 * pad) / cell) + 1,
    Math.ceil((box.ymax - box.ymin + 2 * pad) / cell) + 1,
    Math.ceil((box.zmax - box.zmin + 2 * padZ) / cellZ) + 1,
  ];
  let [nx, ny, nz] = dims();
  while (nx * ny * nz > MAX_NODES) {
    cell *= 1.25;
    cellZ *= 1.25;
    [nx, ny, nz] = dims();
  }
  const grid = { x0: box.xmin - pad, y0: box.ymin - pad, z0: box.zmin - padZ, cell, cellZ, nx, ny, nz };

  // Today's ground for every grid column: the shells stop there.
  const columns = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) columns.push([grid.x0 + i * cell, grid.y0 + j * cell]);
  mark("grid " + [nx, ny, nz].join("x"));
  const groundZ = await groundHeights(ground, columns);
  mark("ground heights " + columns.length);

  const flat = new Float64Array(samples.length * 5);
  samples.forEach((s, i) => flat.set([s.x, s.y, s.z, s.cu, s.length], i * 5));
  // The worker keeps the estimated grid for later cut-offs and volumes.
  const request = workerRpc(new Worker(new URL("./shellWorker.tsx", import.meta.url), { type: "module" }));
  const sampleHoleIds = samples.map((s) => s.holeId);
  const { curve } = await request({
    type: "estimate", samples: flat, sampleHoleIds, grid, ground: groundZ, kernel: KERNEL, blur: BLUR, cutoffs: CURVE_CUTOFFS,
  }, [flat.buffer, groundZ.buffer]);
  mark("estimated");
  const graphics = await Promise.all(SHELLS.map(({ cutoff }, index) => bodyGraphics(request, cutoff, index)));
  graphics.forEach((bodies, index) => {
    layers[index].addMany(bodies);
    mark("meshes added " + SHELLS[index].cutoff + ": " + bodies.length);
  });
  return { request, curve: curve.map(withTonnage) };
}

/** Promise-based requests to the worker (matched by id). */
function workerRpc(worker: Worker): Request {
  let next = 0;
  const pending = new Map<number, { resolve(value: unknown): void; reject(error: unknown): void }>();
  worker.onmessage = ({ data }) => {
    const call = pending.get(data.id);
    if (!call) return;
    pending.delete(data.id);
    if (data.error) call.reject(new Error(data.error));
    else call.resolve(data);
  };
  worker.onerror = (event) => {
    pending.forEach((call) => call.reject(event));
    pending.clear();
  };
  return <M extends WorkerRequest,>(message: M, transfer: Transferable[] = []) =>
    new Promise<WorkerResults[M["type"]]>((resolve, reject) => {
      const id = ++next;
      pending.set(id, { resolve: (reply) => resolve(reply as WorkerResults[M["type"]]), reject });
      worker.postMessage({ ...message, id }, transfer);
    });
}

/* ------------------------------------------------------------------ */
/* Pre-mining surface                                                  */
/* ------------------------------------------------------------------ */

async function buildPreMiningSurface(layer: GraphicsLayer, { getCollars, ground }: Omit<ModelInputs, "getSamples">) {
  // Collars now above the ground: drilled on the original surface.
  const old = (await getCollars()).filter((c) => c.surfaceMd > 5 && Number.isFinite(c.rl));
  if (old.length < 3) return;

  const cell = 25;
  const radius = 220;
  const xs = old.map((c) => c.x);
  const ys = old.map((c) => c.y);
  const x0 = Math.min(...xs) - cell;
  const y0 = Math.min(...ys) - cell;
  const nx = Math.ceil((Math.max(...xs) - x0 + cell) / cell) + 1;
  const ny = Math.ceil((Math.max(...ys) - y0 + cell) / cell) + 1;

  // Bucket the collars for the neighbourhood search
  const bucket = radius;
  const buckets = new Map<string, Collar[]>();
  for (const c of old) {
    const key = `${Math.floor(c.x / bucket)},${Math.floor(c.y / bucket)}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key)!.push(c);
  }

  // Inverse-distance surface where there are at least 3 collars nearby;
  // today's ground is asked only for those nodes (not the whole box).
  const z = new Float64Array(nx * ny).fill(NaN);
  const candidates = [];
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const x = x0 + i * cell;
      const y = y0 + j * cell;
      const bx = Math.floor(x / bucket);
      const by = Math.floor(y / bucket);
      let wsum = 0;
      let zsum = 0;
      let count = 0;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (const c of buckets.get(`${bx + dx},${by + dy}`) ?? []) {
            const d2 = (c.x - x) ** 2 + (c.y - y) ** 2;
            if (d2 > radius * radius) continue;
            const w = 1 / (d2 + 100);
            wsum += w;
            zsum += w * c.rl;
            count++;
          }
        }
      }
      if (count >= 3) {
        z[i + nx * j] = zsum / wsum;
        candidates.push(i + nx * j);
      }
    }
  }
  const nodes = candidates.map((n) => [x0 + (n % nx) * cell, y0 + Math.floor(n / nx) * cell]);
  const groundZ = await groundHeights(ground, nodes);
  mark("pre-mining ground " + nodes.length + " of " + nx * ny);
  // Only where the old surface was above today's ground (mined out)
  candidates.forEach((n, k) => {
    if (!(z[n] > groundZ[k] + 2)) z[n] = NaN;
  });

  const index = new Int32Array(nx * ny).fill(-1);
  const positions = [];
  for (const n of candidates) {
    if (Number.isNaN(z[n])) continue;
    index[n] = positions.length / 3;
    positions.push(x0 + (n % nx) * cell, y0 + Math.floor(n / nx) * cell, z[n]);
  }
  const faces = [];
  const id = (i: number, j: number) => index[i + nx * j];
  for (let j = 0; j < ny - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = id(i, j), b = id(i + 1, j), c = id(i + 1, j + 1), d = id(i, j + 1);
      if (a >= 0 && b >= 0 && c >= 0) faces.push(a, b, c);
      if (a >= 0 && c >= 0 && d >= 0) faces.push(a, c, d);
    }
  }
  if (faces.length) layer.add(meshGraphic(new Float64Array(positions), new Uint32Array(faces), PRE_MINING.color));
}
