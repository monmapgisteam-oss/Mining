export type Station = { md: number; x: number; y: number; z: number };
type Shot = { depth: number; azimuth: number; dip: number };

/**
 * Drillhole desurveying (minimum curvature).
 *
 * Coordinates are projected metres (UTM): x = easting, y = northing,
 * z = elevation. Azimuth is degrees clockwise from north; dip is degrees
 * from horizontal, negative downwards (-90 = vertical down).
 */

const RAD = Math.PI / 180;

function direction(azimuth: number, dip: number) {
  const az = azimuth * RAD;
  const d = dip * RAD;
  return [Math.sin(az) * Math.cos(d), Math.cos(az) * Math.cos(d), Math.sin(d)];
}

/**
 * @param collar {x, y, z, depth}
 * @param surveys [{depth, azimuth, dip}] in any order; may be empty (vertical hole)
 * @returns stations [{md, x, y, z}] from the collar to the end of hole
 */
export function desurveyHole(collar: Omit<Station, 'md'> & { depth: number }, surveys: Shot[]) {
  const sorted = surveys.filter((s) => s.depth >= 0).sort((a, b) => a.depth - b.depth);
  const totalDepth = Math.max(collar.depth ?? 0, sorted.at(-1)?.depth ?? 0);

  // Orientation at the collar = first survey; to the end of hole = last survey.
  const first = sorted[0] ?? { depth: 0, azimuth: 0, dip: -90 };
  const shots = first.depth > 0 ? [{ ...first, depth: 0 }, ...sorted] : [...sorted];
  if (shots.length === 0) shots.push(first);
  const last = shots.at(-1)!;
  if (last.depth < totalDepth) shots.push({ ...last, depth: totalDepth });

  const stations = [{ md: 0, x: collar.x, y: collar.y, z: collar.z }];
  for (let i = 1; i < shots.length; i++) {
    const a = shots[i - 1];
    const b = shots[i];
    const length = b.depth - a.depth;
    if (length <= 0) continue;

    const d1 = direction(a.azimuth, a.dip);
    const d2 = direction(b.azimuth, b.dip);
    const cos = Math.min(1, Math.max(-1, d1[0] * d2[0] + d1[1] * d2[1] + d1[2] * d2[2]));
    const dogleg = Math.acos(cos);
    const ratio = dogleg > 1e-6 ? (2 / dogleg) * Math.tan(dogleg / 2) : 1;
    const f = (length / 2) * ratio;

    const prev = stations.at(-1)!;
    stations.push({
      md: b.depth,
      x: prev.x + f * (d1[0] + d2[0]),
      y: prev.y + f * (d1[1] + d2[1]),
      z: prev.z + f * (d1[2] + d2[2]),
    });
  }
  return stations;
}

/** Position along the hole at measured depth `md` (linear between stations). */
export function positionAt(stations: Station[], md: number) {
  if (md <= stations[0].md) return stations[0];
  for (let i = 1; i < stations.length; i++) {
    const b = stations[i];
    if (md <= b.md) {
      const a = stations[i - 1];
      const t = (md - a.md) / (b.md - a.md || 1);
      return { md, x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y), z: a.z + t * (b.z - a.z) };
    }
  }
  return stations.at(-1)!;
}

/** Path vertices between two depths, including the survey stations in between. */
export function pathBetween(stations: Station[], from: number, to: number) {
  const path = [positionAt(stations, from)];
  for (const s of stations) if (s.md > from && s.md < to) path.push(s);
  path.push(positionAt(stations, to));
  return path.map((p) => [p.x, p.y, p.z]);
}
