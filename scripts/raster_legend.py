"""Interpret high-confidence rendered pixels using the legends printed on the source maps.

Locations in the evidence below are native ArcGIS global pixels measured from the
tile matrix's top-left origin. Tile column/row = global pixel x/y // 256.
"""

from colorsys import rgb_to_hsv
from math import ceil
from urllib.parse import quote


TILE_ROOT = "https://tiles.arcgis.com/tiles/iErGCwr6emXIFjPR/arcgis/rest/services"


def tile_url(service, level, x, y):
    return f"{TILE_ROOT}/{quote(service)}/MapServer/tile/{level}/{y // 256}/{x // 256}"


def rgb(hex_color):
    return tuple(bytes.fromhex(hex_color))


def hue(color):
    return rgb_to_hsv(*color)[0] * 360


def magnetic_legend(service, title, unit, x0, sample_y, ticks, columns, colors):
    # Read each legend at native LOD 14. The ticks are not linearly spaced.
    x = [x0 + col for col in columns]
    y = 1446304 + sample_y
    return {
        "title": title, "unit": unit, "lod": 14,
        "labels": [f"{a} … {b}" for a, b in zip(ticks, ticks[1:])],
        "ticks": ticks, "colors": colors, "hues": [hue(rgb(c)) for c in colors],
        "tickPixels": [[px, y] for px in x],
        "source": tile_url(service, 14, x[len(x) // 2], y),
        "legendTiles": list(dict.fromkeys(tile_url(service, 14, px, y) for px in x)),
    }


LEGENDS = {
    "2_tif": magnetic_legend(
        "2_tif", "Соронзон орны ижил утгын зураг", "нТ", 3308896, 300,
        [59000, 59400, 59600, 59800, 60000, 60400],
        [196, 588, 1194, 1779, 2143, 2451],
        ["0101ff", "008cff", "4dffc1", "ffff00", "ff8f00", "ff2401"],
    ),
    "4_tif": magnetic_legend(
        "4_tif", "Соронзон орны үлдэгдэл гажлын зураг", "нТ", 3309056, 320,
        [-600, -300, -200, -100, -50, 0, 50, 100, 200, 300, 400, 550, 750, 1200],
        [139, 320, 524, 819, 988, 1152, 1300, 1435, 1681, 1871, 2014, 2183, 2322, 2464],
        ["0000fe", "0142fe", "0087fd", "01e9ff", "14fff8", "50febf", "81ff8d",
         "b1fe62", "ffff07", "ffd800", "ffab00", "ff7000", "ff4001", "fe0e01"],
    ),
    "5_tif": magnetic_legend(
        "5_tif", "Соронзон орны 1-р босоо уламжлалын зураг", "нТ/м²", 3308864, 270,
        [-2.8, -1.0, -0.6, -0.4, -0.2, 0.0, 0.2, 0.4, 0.8, 1.4],
        [167, 367, 620, 844, 1148, 1499, 1782, 1978, 2213, 2377],
        ["0000fe", "0047ff", "019fff", "02eaff", "43ffc8", "baff54", "fefe00",
         "ffbb01", "ff6e01", "ff3401"],
    ),
}

# Interior modal colors from 41 × 21 native pixels of each printed geological
# swatch. Andesite and dacite porphyry share the same violet fill (#c7aada);
# only their printed hatching separates them, so neither gets a pixel class.
ROCKS = [
    ("Голоцены голын аллюви, аллюви-пролювийн хурдас", "e3dee2", 112, 305),
    ("Дээд плейстоцен–голоцены делюви-пролювийн хурдас", "fffecd", 112, 380),
    ("Сиенит порфир", "a50100", 112, 604),
    ("Гранит", "db3b3b", 112, 682),
    ("Монцонит", "fb460f", 768, 259),
    ("Лейкогранит", "f75958", 768, 332),
    ("Шүлтлэгдүү гранит", "f95f85", 768, 408),
    ("Гранодиорит", "f78295", 768, 484),
    ("Диорит", "599559", 768, 560),
    ("Дацит", "fb9620", 768, 635),
]
ROCK_COLORS = [rgb(c) for _, c, _, _ in ROCKS]
ROCK_PIXELS = [[26492408 + x, 11535120 + y] for _, _, x, y in ROCKS]
LEGENDS["Турмалин"] = {
    "title": "Турмалин", "unit": "", "lod": 17, "labels": [row[0] for row in ROCKS],
    "colors": [row[1] for row in ROCKS], "swatchPixels": ROCK_PIXELS,
    "source": tile_url("Турмалин", 17, *ROCK_PIXELS[0]),
    "legendTiles": list(dict.fromkeys(tile_url("Турмалин", 17, *p) for p in ROCK_PIXELS)),
}

# Conservative interior edges traced on the published sheets. Convert the
# finest-level global pixel back to the corresponding overview coordinates.
# The magnetic surveys have an L-shaped footprint with a large SW cutout.
MAGNETIC_FRAME = [(29, 36), (721, 33), (722, 647), (186, 651), (182, 192), (29, 193)]
TOURMALINE_FRAME = [(32, 52), (835, 40), (840, 640), (40, 680)]


def inside_polygon(x, y, vertices):
    inside = False
    prev_x, prev_y = vertices[-1]
    for next_x, next_y in vertices:
        if (prev_y > y) != (next_y > y):
            cross_x = prev_x + (y - prev_y) * (next_x - prev_x) / (next_y - prev_y)
            if x < cross_x:
                inside = not inside
        prev_x, prev_y = next_x, next_y
    return inside


def magnetic_class(color, legend):
    # The maps are shaded: use hue rather than absolute brightness. Reject
    # gray labels, deep shadows, and colors near a tick, including clipped ends.
    h, s, v = rgb_to_hsv(*color)
    degrees = h * 360
    if v < 64 or s < 0.40:
        return None
    # In all three printed ramps, blue→cyan and yellow→red have full
    # saturation. Cyan→yellow trades red for blue at maximum green.
    if 60 < degrees < 180:
        if abs((color[0] + color[2]) / v - 1) > 0.18:
            return None
    elif s < 0.82:
        return None
    for index, (hi, lo) in enumerate(zip(legend["hues"], legend["hues"][1:])):
        if lo + 1.5 < degrees < hi - 1.5:
            return index
    return None


def rock_class(color):
    # The retained swatches have disjoint 16-RGB-unit neighborhoods.
    for index, swatch in enumerate(ROCK_COLORS):
        if sum((a - b) ** 2 for a, b in zip(color, swatch)) <= 16 ** 2:
            return index
    return None


def classify(service, center_rgb, neighborhood_rgb, global_px, global_py):
    """Return a label index or None; RGB tuples contain 0–255 components.

    neighborhood_rgb is the 8 neighbors or a full 3×3 window. Transparent,
    unavailable or off-tile neighbors are None and count against agreement.
    """
    if service not in LEGENDS or center_rgb is None or not neighborhood_rgb:
        return None
    if service == "Турмалин":
        x, y = global_px / 8 - 3311530, global_py / 8 - 1441210
        if not inside_polygon(x, y, TOURMALINE_FRAME):
            return None
        pixel_class = rock_class
    else:
        x, y = global_px / 16 - 206438, global_py / 16 - 89727
        if not inside_polygon(x, y, MAGNETIC_FRAME):
            return None

        def pixel_class(color):
            return magnetic_class(color, LEGENDS[service])

    result = pixel_class(center_rgb)
    if result is None:
        return None
    agreements = sum(c is not None and pixel_class(c) == result for c in neighborhood_rgb)
    return result if agreements >= max(5, ceil(0.75 * len(neighborhood_rgb))) else None
