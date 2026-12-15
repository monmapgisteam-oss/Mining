/**
 * Exact UTM zone 48N (WGS84) -> Web Mercator, without the geometry engine:
 * Krüger series (sub-millimetre), done on plain numbers so large meshes and
 * thousands of traces need no intermediate geometry objects.
 */
const a = 6378137;
const f = 1 / 298.257223563;
const n = f / (2 - f);
const k0 = 0.9996;
const A = (a / (1 + n)) * (1 + n ** 2 / 4 + n ** 4 / 64);
const beta = [n / 2 - (2 * n ** 2) / 3 + (37 * n ** 3) / 96, n ** 2 / 48 + n ** 3 / 15, (17 * n ** 3) / 480];
const delta = [2 * n - (2 * n ** 2) / 3 - 2 * n ** 3, (7 * n ** 2) / 3 - (8 * n ** 3) / 5, (56 * n ** 3) / 15];
const LON0 = (105 * Math.PI) / 180; // zone 48 central meridian

/** [x, y] UTM 48N metres -> [x, y] Web Mercator metres. */
export function utmToMercator(e: number, nUtm: number) {
  const xi = nUtm / (k0 * A);
  const eta = (e - 500000) / (k0 * A);
  let xi1 = xi;
  let eta1 = eta;
  for (let j = 1; j <= 3; j++) {
    xi1 -= beta[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    eta1 -= beta[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }
  const chi = Math.asin(Math.sin(xi1) / Math.cosh(eta1));
  let lat = chi;
  for (let j = 1; j <= 3; j++) lat += delta[j - 1] * Math.sin(2 * j * chi);
  const lon = LON0 + Math.atan(Math.sinh(eta1) / Math.cos(xi1));
  return [a * lon, a * Math.log(Math.tan(Math.PI / 4 + lat / 2))];
}

/** Flat [x, y, z, x, y, z, …] UTM -> new Float64Array in Web Mercator (z kept). */
export function utmToMercatorXYZ(flat: ArrayLike<number>) {
  const out = new Float64Array(flat.length);
  for (let i = 0; i < flat.length; i += 3) {
    const [x, y] = utmToMercator(flat[i], flat[i + 1]);
    out[i] = x;
    out[i + 1] = y;
    out[i + 2] = flat[i + 2];
  }
  return out;
}
