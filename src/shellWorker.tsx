export interface Grid {
  x0: number; y0: number; z0: number;
  cell: number; cellZ: number;
  nx: number; ny: number; nz: number;
}
type Kernel = { radiusH: number; radiusV: number; minWeight: number };
type GridState = {
  grid: Grid;
  values: Float32Array;
  ground: Float32Array;
  sampleNodes: Int32Array;
  sampleHoleIds: string[];
};
type Bins = Map<number, { count: number; sum: number }>;
export type Volume = { cutoff: number; volume: number; meanCu: number | null };
type Part = {
  positions: number[];
  faces: number[];
  stats: Volume & { minDepth: number | null; maxDepth: number | null };
  holeIds: Set<string>;
  bins: Bins | null;
};
type BodyStats = Part["stats"] & { holeIds: string[]; curve: Volume[] };
type ShellRequest = { type: "shell"; cutoff: number; cutoffs: number[]; minPart: number; smoothing: number };
export type WorkerRequest =
  | { type: "estimate"; samples: Float64Array; sampleHoleIds: string[]; grid: Grid; ground: Float32Array; kernel: Kernel; blur: number; cutoffs: number[] }
  | ShellRequest
  | { type: "volume"; rings: number[][][] | null; cutoffs: number[] };
export interface WorkerResults {
  estimate: { curve: Volume[] };
  shell: { bodies: { positions: Float64Array; faces: Uint32Array; stats: BodyStats }[] };
  volume: { volumes: Volume[] };
}

/**
 * Grade shells from Cu composites (runs in a Web Worker).
 *
 * 1. Estimate Cu on a regular 3D grid: each sample is spread over nearby grid
 *    nodes with a smooth, anisotropic kernel (wider horizontally than
 *    vertically). Far from any sample the estimate falls towards 0, so shells
 *    stay close to the drilling.
 * 2. Nodes above today's ground are set to 0 (mined out / air).
 * 3. For each cut-off, label connected volumes and extract their surface nets.
 *
 * Coordinates are UTM metres.
 */

// The estimated grid stays here, so shells for a new cut-off and volumes
// inside a drawn area are quick (no re-estimation).
let state: GridState | null = null;

self.onmessage = (event: MessageEvent<WorkerRequest & { id: number }>) => {
  const msg = event.data;
  try {
    if (msg.type === "estimate") {
      const { samples, sampleHoleIds = [], grid, ground, kernel, blur = 0 } = msg;
      const sampleNodes = new Int32Array(sampleHoleIds.length).fill(-1);
      const values = estimate(samples, grid, ground, kernel, sampleNodes);
      blurGrid(values, grid, ground, blur);
      state = { values, grid, ground, sampleNodes, sampleHoleIds };
      const result = { id: msg.id, curve: [] as Volume[] };
      if (msg.cutoffs?.length) {
        const bins: Bins = new Map();
        for (let i = 0; i < values.length; i++) {
          if (values[i] >= msg.cutoffs[0]) recordGrade(bins, msg.cutoffs, values[i]);
        }
        result.curve = cumulativeCurve(bins, msg.cutoffs, grid);
      }
      self.postMessage(result);
    } else if (!state) {
      throw new Error("Estimate the grade grid before querying it.");
    } else if (msg.type === "shell") {
      const bodies = extractBodies(state, msg);
      const buffers = bodies.flatMap(({ positions, faces }) => [positions.buffer, faces.buffer]);
      self.postMessage({ id: msg.id, bodies }, { transfer: buffers });
    } else if (msg.type === "volume") {
      self.postMessage({ id: msg.id, volumes: volumes(state.values, state.grid, msg.rings, msg.cutoffs) });
    }
  } catch (error) {
    self.postMessage({ id: msg.id, error: String(error instanceof Error ? error.message : error) });
  }
};

/** Even-odd point-in-polygon test on all rings. */
function inside(rings: number[][][], x: number, y: number) {
  let hit = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
    }
  }
  return hit;
}

/**
 * Volume above each cut-off (grid nodes x cell volume) inside the rings
 * (all the grid when rings is null), with the mean estimated Cu.
 */
function volumes(values: Float32Array, { x0, y0, cell, cellZ, nx, ny, nz }: Grid, rings: number[][][] | null, cutoffs: number[]) {
  const count = cutoffs.map(() => 0);
  const sum = cutoffs.map(() => 0);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      if (rings && !inside(rings, x0 + i * cell, y0 + j * cell)) continue;
      for (let k = 0; k < nz; k++) {
        const v = values[i + nx * (j + ny * k)];
        if (!v) continue;
        for (let c = 0; c < cutoffs.length; c++) {
          if (v >= cutoffs[c]) {
            count[c]++;
            sum[c] += v;
          }
        }
      }
    }
  }
  const nodeVolume = cell * cell * cellZ;
  return cutoffs.map((cutoff, c) => ({ cutoff, volume: count[c] * nodeVolume, meanCu: count[c] ? sum[c] / count[c] : null }));
}

// Store each node once at the highest ascending cut-off it meets. Sparse bins
// keep small components cheap until we know which meshes will be displayed.
function recordGrade(bins: Bins, cutoffs: number[], grade: number) {
  let low = 0;
  let high = cutoffs.length;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (grade >= cutoffs[mid]) low = mid;
    else high = mid;
  }
  let bin = bins.get(low);
  if (!bin) {
    bin = { count: 0, sum: 0 };
    bins.set(low, bin);
  }
  bin.count++;
  bin.sum += grade;
}

function cumulativeCurve(bins: Bins, cutoffs: number[], { cell, cellZ }: Grid) {
  const nodeVolume = cell * cell * cellZ;
  const curve = new Array<Volume>(cutoffs.length);
  let count = 0;
  let sum = 0;
  for (let i = cutoffs.length - 1; i >= 0; i--) {
    const bin = bins.get(i);
    if (bin) {
      count += bin.count;
      sum += bin.sum;
    }
    curve[i] = { cutoff: cutoffs[i], volume: count * nodeVolume, meanCu: count ? sum / count : null };
  }
  return curve;
}

function estimate(samples: Float64Array, grid: Grid, ground: Float32Array, { radiusH, radiusV, minWeight }: Kernel, sampleNodes: Int32Array) {
  const { x0, y0, z0, cell, cellZ, nx, ny, nz } = grid;
  const n = nx * ny * nz;
  const wsum = new Float32Array(n);
  const vsum = new Float32Array(n);
  const ri = Math.ceil(radiusH / cell);
  const rk = Math.ceil(radiusV / cellZ);

  // samples: Float64Array [x, y, z, cu, length, ...]
  for (let s = 0; s < samples.length; s += 5) {
    const x = samples[s];
    const y = samples[s + 1];
    const z = samples[s + 2];
    const cu = samples[s + 3];
    const lengthWeight = Math.min(2, samples[s + 4] / 15);
    const ci = Math.round((x - x0) / cell);
    const cj = Math.round((y - y0) / cell);
    const ck = Math.round((z - z0) / cellZ);
    // A composite identifies a related hole at its midpoint, independently
    // of the much larger kernel over which it influences the Cu estimate.
    const col = ci + nx * cj;
    if (ci >= 0 && ci < nx && cj >= 0 && cj < ny && ck >= 0 && ck < nz && z <= ground[col]) {
      sampleNodes[s / 5] = col + nx * ny * ck;
    }
    for (let k = Math.max(0, ck - rk); k <= Math.min(nz - 1, ck + rk); k++) {
      const dz = (z0 + k * cellZ - z) / radiusV;
      for (let j = Math.max(0, cj - ri); j <= Math.min(ny - 1, cj + ri); j++) {
        const dy = (y0 + j * cell - y) / radiusH;
        for (let i = Math.max(0, ci - ri); i <= Math.min(nx - 1, ci + ri); i++) {
          const dx = (x0 + i * cell - x) / radiusH;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 >= 1) continue;
          const w = (1 - d2) * (1 - d2) * lengthWeight;
          const idx = i + nx * (j + ny * k);
          wsum[idx] += w;
          vsum[idx] += w * cu;
        }
      }
    }
  }

  const values = new Float32Array(n);
  for (let k = 0; k < nz; k++) {
    const z = z0 + k * cellZ;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const col = i + nx * j;
        const idx = col + nx * ny * k;
        // Outside the grid border, above ground, or no data: 0
        if (i === 0 || j === 0 || k === 0 || i === nx - 1 || j === ny - 1 || k === nz - 1) continue;
        if (z > ground[col]) continue;
        if (wsum[idx] > 0) values[idx] = vsum[idx] / Math.max(wsum[idx], minWeight);
      }
    }
  }
  return values;
}

/**
 * Separable [1 2 1] blur, repeated: merges nearby blobs into continuous
 * bodies, like an interpreted wireframe. Air (above ground) stays 0.
 */
function blurGrid(values: Float32Array, { nx, ny, nz, z0, cellZ }: Grid, ground: Float32Array, passes: number) {
  if (!passes) return;
  const tmp = new Float32Array(values.length);
  const strides = [1, nx, nx * ny];
  const sizes = [nx, ny, nz];
  for (let p = 0; p < passes; p++) {
    for (let axis = 0; axis < 3; axis++) {
      const s = strides[axis];
      const len = sizes[axis];
      for (let idx = 0; idx < values.length; idx++) {
        const pos = Math.floor(idx / s) % len;
        const a = pos > 0 ? values[idx - s] : values[idx];
        const b = pos < len - 1 ? values[idx + s] : values[idx];
        tmp[idx] = 0.25 * a + 0.5 * values[idx] + 0.25 * b;
      }
      values.set(tmp);
    }
  }
  // Grid border and air back to 0
  for (let k = 0; k < nz; k++) {
    const z = z0 + k * cellZ;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const col = i + nx * j;
        if (i === 0 || j === 0 || k === 0 || i === nx - 1 || j === ny - 1 || k === nz - 1 || z > ground[col]) {
          values[col + nx * ny * k] = 0;
        }
      }
    }
  }
}

/**
 * All above-cutoff corners of a cube share its surface-net vertex. Use the
 * matching 26-neighbour connectivity, labelling the solid so a cavity and the
 * outer surface around it belong to the same body.
 */
function labelBodies({ values, grid, ground }: GridState, cutoff: number, curveCutoffs: number[] | null) {
  const { nx, ny, z0, cellZ } = grid;
  const plane = nx * ny;
  const offsets = [];
  for (let dz = -1; dz <= 1; dz++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx || dy || dz) offsets.push(dx + nx * dy + plane * dz);
      }
    }
  }
  const labels = new Uint32Array(values.length);
  const parts: Part[] = [];
  const stack = [];
  for (let seed = 0; seed < values.length; seed++) {
    if (labels[seed] || !(values[seed] >= cutoff)) continue;
    // Label zero is background. Each grid node is visited exactly once.
    const label = parts.length + 1;
    labels[seed] = label;
    stack.push(seed);
    const bins: Bins | null = curveCutoffs ? new Map() : null;
    let count = 0;
    let sum = 0;
    let minDepth = Infinity;
    let maxDepth = -Infinity;
    while (stack.length) {
      const node: number = stack.pop()!;
      count++;
      sum += values[node];
      if (bins && curveCutoffs) recordGrade(bins, curveCutoffs, values[node]);
      const depth = ground[node % plane] - (z0 + Math.floor(node / plane) * cellZ);
      minDepth = Math.min(minDepth, depth);
      maxDepth = Math.max(maxDepth, depth);
      // The zero-valued border around the grid keeps all neighbours in bounds.
      for (const offset of offsets) {
        const next: number = node + offset;
        if (!labels[next] && values[next] >= cutoff) {
          labels[next] = label;
          stack.push(next);
        }
      }
    }
    const hasGround = Number.isFinite(minDepth) && Number.isFinite(maxDepth);
    const stats = {
      cutoff,
      volume: count * grid.cell * grid.cell * cellZ,
      meanCu: sum / count,
      minDepth: hasGround ? minDepth : null,
      maxDepth: hasGround ? maxDepth : null,
    };
    parts.push({ positions: [], faces: [], stats, holeIds: new Set(), bins });
  }
  return { labels, parts };
}

function extractBodies(model: GridState, { cutoff, cutoffs, minPart = 0, smoothing = 0 }: ShellRequest) {
  if (!(cutoff > 0)) throw new RangeError("The Cu cutoff must be positive");
  const { values, grid, sampleNodes, sampleHoleIds } = model;
  // Higher thresholds filter the current body's nodes, even if it splits.
  const curveCutoffs = cutoffs?.length ? [cutoff, ...cutoffs.filter((value) => value > cutoff)] : null;
  const { labels, parts } = labelBodies(model, cutoff, curveCutoffs);
  if (!parts.length) return [];
  for (let i = 0; i < sampleNodes.length; i++) {
    const label = labels[sampleNodes[i]];
    if (label && sampleHoleIds[i]) parts[label - 1].holeIds.add(sampleHoleIds[i]);
  }

  surfaceNets(values, grid, cutoff, labels, parts);
  const minIndices = minPart * parts.reduce((total, part) => total + part.faces.length, 0);
  const bodies = [];
  for (const part of parts) {
    if (!part.faces.length || part.faces.length < minIndices) continue;
    const positions = new Float64Array(part.positions);
    const faces = new Uint32Array(part.faces);
    taubinSmooth(positions, faces, smoothing);
    const stats: BodyStats = { ...part.stats, holeIds: [...part.holeIds].sort(), curve: [] };
    if (curveCutoffs && part.bins) stats.curve = cumulativeCurve(part.bins, curveCutoffs, grid);
    bodies.push({ positions, faces, stats });
  }
  return bodies.sort((a, b) => b.stats.volume - a.stats.volume);
}

/** Naive surface nets: one vertex per crossing cell, a quad per crossing edge. */
function surfaceNets(values: Float32Array, grid: Grid, cutoff: number, labels: Uint32Array, parts: Part[]) {
  const { x0, y0, z0, cell, cellZ, nx, ny, nz } = grid;
  const plane = nx * ny;
  // Only two planes of vertex indices are needed when emitting quads in
  // scan order. Indices are local to the body of the crossing cell.
  let previous = new Uint32Array(plane);
  let current = new Uint32Array(plane);
  const quad = (faces: number[], a: number, b: number, c: number, d: number, flip: boolean) => {
    if (flip) faces.push(a, c, b, a, d, c);
    else faces.push(a, b, c, a, c, d);
  };

  // Cube corners and edges
  const corners = [
    [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
    [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
  ];
  const edges = [
    [0, 1], [2, 3], [4, 5], [6, 7],
    [0, 2], [1, 3], [4, 6], [5, 7],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];
  const offsets = corners.map(([x, y, z]) => x + nx * y + plane * z);
  const v = new Float64Array(8);

  for (let k = 0; k < nz - 1; k++) {
    for (let j = 0; j < ny - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const col = i + nx * j;
        const node = col + plane * k;
        let inside = 0;
        let label = 0;
        for (let c = 0; c < 8; c++) {
          const corner = labels[node + offsets[c]];
          if (corner) {
            label = corner;
            inside++;
          }
        }
        if (inside === 0 || inside === 8) continue;
        const { positions, faces } = parts[label - 1];
        for (let c = 0; c < 8; c++) v[c] = values[node + offsets[c]] - cutoff;
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let count = 0;
        for (const [e0, e1] of edges) {
          const a = v[e0];
          const b = v[e1];
          if ((a >= 0) === (b >= 0)) continue;
          const t = a / (a - b);
          const p = corners[e0];
          const q = corners[e1];
          sx += p[0] + t * (q[0] - p[0]);
          sy += p[1] + t * (q[1] - p[1]);
          sz += p[2] + t * (q[2] - p[2]);
          count++;
        }
        current[col] = positions.length / 3;
        positions.push(x0 + (i + sx / count) * cell, y0 + (j + sy / count) * cell, z0 + (k + sz / count) * cellZ);

        // Each crossing edge has four crossing cells in this body, all
        // already visited by the time we reach the last one here.
        const here = labels[node];
        if (here !== labels[node + 1]) {
          quad(faces, previous[col - nx], previous[col], current[col], current[col - nx], !here);
        }
        if (here !== labels[node + nx]) {
          quad(faces, previous[col - 1], current[col - 1], current[col], previous[col], !here);
        }
        if (here !== labels[node + plane]) {
          quad(faces, current[col - nx - 1], current[col - nx], current[col], current[col - 1], !here);
        }
      }
    }
    [previous, current] = [current, previous];
  }
}

/**
 * Taubin smoothing (shrink-free Laplacian): rounds off the blocky grid steps
 * so the bodies look like modelled wireframes.
 */
function taubinSmooth(positions: Float64Array, faces: Uint32Array, iterations: number) {
  const n = positions.length / 3;
  if (!iterations || !n) return;
  // Vertex neighbours (CSR) from the triangle edges
  const degree = new Int32Array(n);
  for (let f = 0; f < faces.length; f += 3) {
    for (let e = 0; e < 3; e++) {
      degree[faces[f + e]] += 2;
    }
  }
  const offset = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) offset[i + 1] = offset[i] + degree[i];
  const neighbours = new Int32Array(offset[n]);
  const fill = offset.slice(0, n);
  for (let f = 0; f < faces.length; f += 3) {
    for (let e = 0; e < 3; e++) {
      const a = faces[f + e];
      neighbours[fill[a]++] = faces[f + ((e + 1) % 3)];
      neighbours[fill[a]++] = faces[f + ((e + 2) % 3)];
    }
  }
  const delta = new Float64Array(positions.length);
  const step = (factor: number) => {
    for (let i = 0; i < n; i++) {
      const start = offset[i];
      const end = offset[i + 1];
      if (start === end) continue;
      let sx = 0, sy = 0, sz = 0;
      for (let k = start; k < end; k++) {
        const j = neighbours[k] * 3;
        sx += positions[j]; sy += positions[j + 1]; sz += positions[j + 2];
      }
      const count = end - start;
      delta[i * 3] = sx / count - positions[i * 3];
      delta[i * 3 + 1] = sy / count - positions[i * 3 + 1];
      delta[i * 3 + 2] = sz / count - positions[i * 3 + 2];
    }
    for (let i = 0; i < positions.length; i++) positions[i] += factor * delta[i];
  };
  for (let it = 0; it < iterations; it++) {
    step(0.5);
    step(-0.53);
  }
}
