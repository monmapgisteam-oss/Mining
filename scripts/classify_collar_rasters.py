"""Classify sampled collar neighborhoods against the printed map legends."""

import argparse
import csv
import json
import math
import os
from collections import Counter
from functools import lru_cache
from pathlib import Path

from PIL import Image
from raster_legend import LEGENDS, classify


DATA = Path(__file__).resolve().parents[1] / "public" / "data"
ORDER = ["Турмалин", "2_tif", "4_tif", "5_tif"]


@lru_cache(maxsize=32)
def read_tile(path):
    if not path.is_file():
        return None
    with Image.open(path) as source:
        return source.convert("RGBA")


def read_pixel(directory, level, width, height, px, py):
    col, u = divmod(px, width)
    row, v = divmod(py, height)
    tile = read_tile(directory / f"{level}-{row}-{col}.tile")
    if tile is None:
        return None
    color = tile.getpixel((u, v))
    return color[:3] if color[3] == 255 else None


def classify_map(snapshot, raster_index, directory, results):
    raster = snapshot["rasters"][raster_index]
    service, level = raster["id"], raster["lod"]
    meta = json.loads((directory / "metadata.json").read_text(encoding="utf-8"))
    grid = meta["tileInfo"]
    ox, oy = grid["origin"]["x"], grid["origin"]["y"]
    if level != LEGENDS[service]["lod"]:
        raise ValueError(f"{service}: legend and source tile levels differ")
    res = next(lod["resolution"] for lod in grid["lods"] if lod["level"] == level)
    counts = Counter()
    for hole_id, (x, y) in snapshot["positions"].items():
        value = snapshot["holes"][hole_id][raster_index]
        if value.startswith("#"):
            px, py = math.floor((x - ox) / res), math.floor((oy - y) / res)
            colors = [
                read_pixel(directory, level, grid["cols"], grid["rows"], px + dx, py + dy)
                for dy in (-1, 0, 1) for dx in (-1, 0, 1)
            ]
            if colors[4] != tuple(bytes.fromhex(value[1:])):
                raise ValueError(f"Tile cache does not match snapshot for {hole_id}/{service}")
            code = classify(service, colors[4], colors, px, py)
            value = code if code is not None else "uncertain"
        results[hole_id].append(value)
        counts["matched" if isinstance(value, int) else value] += 1
    return counts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tile-directory", type=Path, required=True)
    args = parser.parse_args()
    snapshot = json.loads((DATA / "collar-rasters.json").read_text(encoding="utf-8"))
    raster_ids = [r["id"] for r in snapshot["rasters"]]
    results = {hole: [] for hole in snapshot["positions"]}
    maps = []
    for service in ORDER:
        index = raster_ids.index(service)
        counts = classify_map(snapshot, index, args.tile_directory / service, results)
        legend = LEGENDS[service]
        maps.append({key: legend[key] for key in ("title", "unit", "labels", "legendTiles")} |
                    {"id": service, "url": snapshot["rasters"][index]["url"], "counts": counts})
        print(f"{service}: {dict(counts)}")

    catalog = {
        "sampledUtc": snapshot["sampledUtc"], "wkid": 3857, "rasters": maps,
        "holes": {hole: {"xy": xy, "classes": results[hole]} for hole, xy in snapshot["positions"].items()},
    }
    json_file = DATA / "collar-raster-classes.json"
    csv_file = DATA / "collar-raster-classes.csv"
    json_tmp = json_file.with_name(f"{json_file.name}.{os.getpid()}.tmp")
    csv_tmp = csv_file.with_name(f"{csv_file.name}.{os.getpid()}.tmp")
    try:
        json_tmp.write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        with csv_tmp.open("w", newline="", encoding="utf-8-sig") as stream:
            writer = csv.writer(stream)
            writer.writerow(["HOLEID", "X_EPSG3857", "Y_EPSG3857"] + [
                name for m in maps for name in (m["id"] + "_status", m["title"] + (f' ({m["unit"]})' if m["unit"] else ""))
            ])
            for hole, values in results.items():
                row = [hole, *snapshot["positions"][hole]]
                for m, value in zip(maps, values):
                    row.extend(("matched", m["labels"][value]) if isinstance(value, int) else (value, ""))
                writer.writerow(row)
        csv_tmp.replace(csv_file)
        json_tmp.replace(json_file)
    finally:
        csv_tmp.unlink(missing_ok=True)
        json_tmp.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
