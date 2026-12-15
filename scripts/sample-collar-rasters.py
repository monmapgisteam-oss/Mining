"""Refresh the collar/raster snapshot using public ArcGIS services (Python 3 + Pillow)."""

import argparse
import io
import json
import math
import os
import time
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode
from urllib.request import urlopen

from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
COLLARS = "https://services7.arcgis.com/iErGCwr6emXIFjPR/arcgis/rest/services/Collar_update/FeatureServer/1"
TILES = "https://tiles.arcgis.com/tiles/iErGCwr6emXIFjPR/arcgis/rest/services"
RASTERS = [
    ("Geology_200k", "Геологийн зураг 1:200 000"),
    ("geo_2k_tif", "Геологийн зураг 1:2 000"),
    ("Турмалин", "Турмалин"),
    ("2_tif", "Соронзон орны ижил утгын зураг"),
    ("5_tif", "Соронзон орны 1-р босоо уламжлалын зураг"),
    ("4_tif", "Соронзон орны үлдэгдэл гажлын зураг"),
]
AREA = [103.5, 48.5, 105, 49.5]  # Same bounds and collar criteria as src/drillholes.tsx.
WHERE = "DEPTH > 0 AND RL IS NOT NULL AND HOLEID IS NOT NULL"


def read_bytes(url):
    for attempt in range(3):
        try:
            with urlopen(url, timeout=20) as response:
                return response.read()
        except (URLError, TimeoutError) as error:
            if isinstance(error, HTTPError) and error.code < 500 and error.code != 429:
                raise
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)


def arcgis_json(url, **params):
    data = json.loads(read_bytes(url + "?" + urlencode({"f": "json", **params})))
    if "error" in data:
        raise RuntimeError(data["error"])
    return data


def get_collars():
    query = COLLARS + "/query"
    filters = dict(where=WHERE, geometry=",".join(map(str, AREA)), inSR=4326,
                   geometryType="esriGeometryEnvelope", spatialRel="esriSpatialRelIntersects")
    ids = sorted(arcgis_json(query, **filters, returnIdsOnly="true")["objectIds"])
    positions = {}
    duplicates = set()
    for start in range(0, len(ids), 1000):
        batch = ids[start:start + 1000]
        result = arcgis_json(query, **filters, resultOffset=start, resultRecordCount=1000, outFields="OBJECTID,HOLEID",
                             orderByFields="OBJECTID ASC", returnGeometry="true", outSR=3857)
        features = result["features"]
        if [f["attributes"]["OBJECTID"] for f in features] != batch:
            raise ValueError("Collar IDs changed during retrieval. Retry the snapshot.")
        for feature in features:
            hole = feature["attributes"]["HOLEID"]
            geometry = feature.get("geometry") or {}
            x, y = geometry.get("x"), geometry.get("y")
            if not hole or x is None or y is None or not all(map(math.isfinite, (x, y))):
                continue
            if hole in positions:
                duplicates.add(hole)
            # The app retains the last collar in ascending OBJECTID order.
            positions[hole] = (x, y)
    return positions, len(ids), sorted(duplicates)


def sample_raster(service, title, positions, tile_directory):
    url = f"{TILES}/{quote(service)}/MapServer"
    meta = arcgis_json(url)
    grid = meta["tileInfo"]
    sr = grid["spatialReference"]
    if sr.get("latestWkid", sr["wkid"]) not in (3857, 102100):
        raise ValueError(f"{service}: expected Web Mercator")
    level = meta["maxLOD"]
    resolution = next(lod["resolution"] for lod in grid["lods"] if lod["level"] == level)
    extent = [meta["fullExtent"][key] for key in ("xmin", "ymin", "xmax", "ymax")]
    xmin, ymin, xmax, ymax = extent
    width, height = grid["cols"], grid["rows"]
    origin = grid["origin"]
    if tile_directory:
        raster_path = tile_directory / service
        raster_path.mkdir(parents=True, exist_ok=True)
        (raster_path / "metadata.json").write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
    samples = {}
    by_tile = defaultdict(list)
    for hole, (x, y) in positions.items():
        if not (xmin <= x <= xmax and ymin <= y <= ymax):
            samples[hole] = "outside"
            continue
        col, u = divmod(math.floor((x - origin["x"]) / resolution), width)
        row, v = divmod(math.floor((origin["y"] - y) / resolution), height)
        by_tile[row, col].append((hole, u, v))

    def get_pixels(tile):
        row, col = tile
        hits = by_tile[tile]
        try:
            raw = read_bytes(f"{url}/tile/{level}/{row}/{col}")
        except HTTPError as error:
            if error.code not in (404, 410):
                raise
            return [(hole, "unavailable") for hole, _, _ in hits]
        with Image.open(io.BytesIO(raw)) as img:
            if img.size != (width, height):
                raise ValueError(f"{service}: unexpected dimensions at {tile}")
            rgba = img.convert("RGBA")
            if tile_directory:
                (raster_path / f"{level}-{row}-{col}.tile").write_bytes(raw)
            values = []
            for hole, u, v in hits:
                r, g, b, a = rgba.getpixel((u, v))
                if a == 255:
                    value = f"#{r:02X}{g:02X}{b:02X}"
                else:
                    value = "transparent" if a == 0 else "partial"
                values.append((hole, value))
            return values

    print(f"{service}: {len(by_tile)} unique tiles", flush=True)
    with ThreadPoolExecutor(max_workers=6) as pool:
        for values in pool.map(get_pixels, by_tile):
            samples.update(values)
    status_counts = Counter("sampled" if v.startswith("#") else v for v in samples.values())
    print(dict(status_counts), flush=True)
    return ({
        "id": service, "title": title, "url": url, "lod": level, "extent": extent,
        "resolution3857": resolution, "tileCount": len(by_tile), "counts": status_counts,
    }, samples)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tile-directory", type=Path, help="Also save original tile bytes here for legend verification.")
    options = parser.parse_args()
    positions, count, duplicates = get_collars()
    if not positions:
        raise ValueError("No usable collars")
    print(f"{len(positions)} unique hole IDs; {count} source features; {len(duplicates)} duplicate IDs", flush=True)
    rasters = []
    holes = {hole: [] for hole in sorted(positions)}
    for service, title in RASTERS:
        info, samples = sample_raster(service, title, positions, options.tile_directory)
        rasters.append(info)
        for hole in holes:
            holes[hole].append(samples[hole])
    snapshot = {
        "version": 1, "sampledUtc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": {"collars": COLLARS, "where": WHERE, "bounds4326": AREA, "wkid": 3857,
                   "features": count, "duplicateHoleIds": duplicates},
        "rasters": rasters, "positions": {hole: positions[hole] for hole in holes},
        "holes": holes,
    }
    target = ROOT / "public" / "data" / "collar-rasters.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_suffix(f".{os.getpid()}.tmp")
    try:
        temporary.write_text(json.dumps(snapshot, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        temporary.replace(target)
    finally:
        temporary.unlink(missing_ok=True)
    print(f"Saved {target.name} ({target.stat().st_size:,} bytes)", flush=True)


if __name__ == "__main__":
    main()
