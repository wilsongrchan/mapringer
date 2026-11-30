"""Build the world "countries & regions" grids for My World and the trophies.

Every Natural Earth admin-0 unit is its own region (Hong Kong, Macao, Taiwan,
Greenland, Puerto Rico…), apart from a few slivers: the Cyprus base areas and
UN buffer zone fold into Cyprus, Guantanamo into Cuba, Baikonur into Kazakhstan,
and disputed glaciers, reefs and unclaimed land (Siachen, Bir Tawil, the
Spratlys…) are land but no region.

This is NOT public/data/countries.tif (the 39 quest countries, src/countries.json).

Outputs:
  src/regions.json             [{id, en, zh, flag, island}], value - 1 = position in this list
  public/hints/regions.tif     1 arc-minute uint16 COG (same grid as land.tif)
  public/hints/regions_5x.tif  5 arc-minute uint16 COG, for rings of 100 km or more

Cell value = region | land << 9:
  region (low 9 bits): 1-based position in regions.json, 0 = none. Drawn with
    all_touched, smallest regions last, so every region (even Vatican City) owns
    at least one cell and a ring that touches it sees it.
  land (bits 9+): how many 1' cells there have their centre on land: 0 or 1 on the
    1' grid, 0-25 on the 5' grid. Used for the land area explored.

Island regions (for Island hopper): almost all of their cells are islands in
land.tif (or they're too small to show up in it at all).

Names: English from Natural Earth (China shortened); Chinese from src/countries.json
where the quests already name the country, else Natural Earth's NAME_ZHT.

Usage:
    .venv/bin/python scripts/build_regions.py data/raw/ne public/data/land.tif src/countries.json
"""

import json
import sys
import tempfile
from pathlib import Path

import numpy as np
import rasterio
from rasterio.features import rasterize
from rasterio.shutil import copy as rio_copy
from rasterio.transform import from_origin
from shapely.geometry import shape

W, H = 360 * 60, 180 * 60
FOLD = {"ESB": "CYP", "WSB": "CYP", "CNM": "CYP", "USG": "CUB", "KAB": "KAZ"}
NO_REGION = {"KAS", "SPI", "BRT", "BRI", "PGA", "BJN", "SER", "SCR"}
EN = {"CHN": "China"}
ZH = {"CHN": "中國", "TWN": "台灣", "PRK": "北韓", "KOR": "南韓"}
LAND_SHIFT = 9


def write_cog(arr: np.ndarray, res: float, dst: Path) -> None:
    h, w = arr.shape
    transform = from_origin(-180, 90, res, res)
    with tempfile.TemporaryDirectory(dir=dst.parent) as tmp:
        tmp_path = Path(tmp) / "t.tif"
        with rasterio.open(
            tmp_path, "w", driver="GTiff", width=w, height=h, count=1, dtype="uint16",
            crs="EPSG:4326", transform=transform, tiled=True, blockxsize=256, blockysize=256, compress="DEFLATE",
        ) as out:
            out.write(arr, 1)
        rio_copy(tmp_path, dst, driver="COG", BLOCKSIZE=256, COMPRESS="DEFLATE", PREDICTOR="2", OVERVIEWS="NONE")
    print(f"wrote {dst} ({dst.stat().st_size / 1e6:.1f} MB)")


def main(src_dir: str, land_tif: str, quest_countries: str) -> None:
    feats = json.load(open(Path(src_dir) / "ne_10m_admin_0_countries.geojson"))["features"]
    quest_zh = {c["id"]: c["zh"] for c in json.load(open(quest_countries))}

    # the regions, in Natural Earth's order (folded / dropped units aren't regions)
    regions = []
    index = {}
    for f in feats:
        p = f["properties"]
        a3 = p["ADM0_A3"]
        if a3 in FOLD or a3 in NO_REGION:
            continue
        a2 = p["ISO_A2_EH"] if len(p["ISO_A2_EH"]) == 2 else ""
        index[a3] = len(regions) + 1
        regions.append({"id": a3, "en": EN.get(a3, p["NAME_EN"]), "zh": ZH.get(a3, quest_zh.get(a3, p["NAME_ZHT"])), "flag": a2})
    assert len(regions) < 1 << LAND_SHIFT

    value_of = lambda a3: index.get(FOLD.get(a3, a3), 0)
    # smallest last, so they win the cells they share with a big neighbour
    parts = sorted(((f["geometry"], value_of(f["properties"]["ADM0_A3"]), shape(f["geometry"]).area) for f in feats), key=lambda x: -x[2])
    touch = [(g, v) for g, v, _ in parts if v]

    t1 = from_origin(-180, 90, 1 / 60, 1 / 60)
    t5 = from_origin(-180, 90, 5 / 60, 5 / 60)
    land1 = rasterize([(g, 1) for g, _, _ in parts], out_shape=(H, W), transform=t1, fill=0, dtype="uint8")
    centre1 = rasterize(touch, out_shape=(H, W), transform=t1, fill=0, dtype="uint16")
    touch1 = rasterize(touch, out_shape=(H, W), transform=t1, fill=0, dtype="uint16", all_touched=True)
    touch5 = rasterize(touch, out_shape=(H // 5, W // 5), transform=t5, fill=0, dtype="uint16", all_touched=True)
    land5 = land1.reshape(H // 5, 5, W // 5, 5).sum(axis=(1, 3), dtype=np.uint16)

    # islands: from land.tif's island flag (16 | 8 | continent), over each region's own cells
    with rasterio.open(land_tif) as src:
        lm = src.read(1)
    on_land = lm > 0
    counts = np.bincount(centre1[on_land], minlength=len(regions) + 1)
    island = np.bincount(centre1[on_land & ((lm & 8) > 0)], minlength=len(regions) + 1)
    # (regions smaller than a cell have no centre cells: use the cells they touch)
    t_counts = np.bincount(touch1[on_land], minlength=len(regions) + 1)
    t_island = np.bincount(touch1[on_land & ((lm & 8) > 0)], minlength=len(regions) + 1)
    c1 = np.bincount(touch1.ravel(), minlength=len(regions) + 1)
    c5 = np.bincount(touch5.ravel(), minlength=len(regions) + 1)
    for i, r in enumerate(regions, start=1):
        n, k = (counts[i], island[i]) if counts[i] else (t_counts[i], t_island[i])
        r["island"] = bool(n == 0 or k / n >= 0.95)
        assert c1[i] > 0 and c5[i] > 0, f"{r['id']} has no cells"
    print(f"{len(regions)} regions, {sum(r['island'] for r in regions)} islands")
    print("islands:", " ".join(r["id"] for r in regions if r["island"]))

    write_cog((touch1 | (land1.astype(np.uint16) << LAND_SHIFT)).astype(np.uint16), 1 / 60, Path("public/hints/regions.tif"))
    write_cog((touch5 | (land5 << LAND_SHIFT)).astype(np.uint16), 5 / 60, Path("public/hints/regions_5x.tif"))
    Path("src/regions.json").write_text(
        "[\n" + ",\n".join("  " + json.dumps(r, ensure_ascii=False) for r in regions) + "\n]\n"
    )
    print("wrote src/regions.json")


if __name__ == "__main__":
    main(*sys.argv[1:4])
