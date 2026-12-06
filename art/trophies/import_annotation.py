"""Read the hand-annotated gold file back (drafts/gold_v2_editable.svg, edited in any vector app) into
drafts/gold_annotation.json for the 3D build.

Layers are found by name (id, inkscape:label or Illustrator's data-name, case-insensitive, "Leaves_1_" works):
Leaves (closed shapes), Veins (open lines), Stems (lines; stroke width = thickness), Berries (circles/ellipses).
Every shape is flattened to points in image pixels, and also given in band coordinates:
  a = clockwise angle from the top (0..1 of a turn), t = across the carved channel (0 outer side .. 1 inner side).
Run with the scratch venv: <venv>/bin/python art/trophies/import_annotation.py [file.svg]"""
import io, json, math, re, sys
import xml.etree.ElementTree as ET
import numpy as np
from svgelements import SVG, Path, Shape, Circle, Ellipse
D = "art/trophies/drafts/"
SRC = sys.argv[1] if len(sys.argv) > 1 else D + "gold_v2_editable.svg"
E = np.load(D + "v2_ellipses.npz"); eo, ei = E["eo"], E["ei"]
T_IN, T_OUT = 0.125, 0.905
NS_INK = "{http://www.inkscape.org/namespaces/inkscape}"
tree = ET.parse(SRC); root = tree.getroot()
vb = root.get("viewBox") or f"0 0 {root.get('width')} {root.get('height')}"
def layer_name(el):
    for k in (NS_INK + "label", "data-name", "id"):
        v = el.get(k)
        if v: return re.sub(r"_\d+_$", "", v).replace("_", " ").strip().lower()
    return ""
WANT = {"leaves": "leaves", "leaf": "leaves", "leaves1": "leaves", "veins": "veins", "leaf veins": "veins", "vein": "veins",
        "stems": "stems", "stem": "stems", "fruit stem": "stems", "fruit stems": "stems", "berries": "berries", "berry": "berries",
        "fruits": "berries", "fruit": "berries"}
def ell_r(e, phi):
    cx, cy, w, h, a = e; t = phi - math.radians(a)
    return 1 / math.sqrt((math.cos(t) / (w / 2)) ** 2 + (math.sin(t) / (h / 2)) ** 2)
cx0, cy0 = (eo[0] + ei[0]) / 2, (eo[1] + ei[1]) / 2
def band(x, y):
    phi = math.atan2(y - cy0, x - cx0); d = math.hypot(x - cx0, y - cy0)
    ro, ri = ell_r(eo, phi), ell_r(ei, phi); tb = (d - ri) / (ro - ri)
    a = ((phi + math.pi / 2) / (2 * math.pi)) % 1.0
    return a, (T_OUT - tb) / (T_OUT - T_IN)
out = {k: [] for k in WANT.values()}
SVGNS = "{http://www.w3.org/2000/svg}"
STYLE = "".join(ET.tostring(e, encoding="unicode") for e in root.iter() if e.tag in (SVGNS + "style", SVGNS + "defs"))
for g in root.iter():
    name = layer_name(g)
    if name not in WANT or g.tag.split("}")[-1] != "g": continue
    kind = WANT[name]
    doc = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}">{STYLE}{ET.tostring(g, encoding="unicode")}</svg>'
    for el in SVG.parse(io.StringIO(doc), reify=True).elements():
        if not isinstance(el, Shape): continue
        title = ""
        if kind == "berries" and isinstance(el, (Circle, Ellipse)):
            c = el.bbox(); x0, y0, x1, y1 = c
            out["berries"].append({"x": (x0 + x1) / 2, "y": (y0 + y1) / 2, "r": ((x1 - x0) + (y1 - y0)) / 4})
            continue
        p = Path(el)
        L = p.length(error=1e-2)
        if not L or L < 2: continue
        n = max(8, int(L / 2))
        pts = [(pt.x, pt.y) for pt in (p.point(i / n) for i in range(n + 1))]
        rec = {"pts": [[round(x, 2), round(y, 2)] for x, y in pts], "band": [[round(v, 5) for v in band(x, y)] for x, y in pts]}
        if kind == "stems":
            sw = el.stroke_width if el.stroke_width else 5.0
            rec["w"] = float(sw)
        out[kind].append(rec)
for b in out["berries"]:
    b["a"], b["t"] = band(b["x"], b["y"])
# drop the example shapes the template ships with (they sit outside the ring, bottom-left)
for k in ("leaves", "veins", "stems"):
    out[k] = [r for r in out[k] if not all(x < 260 and y > 1080 for x, y in r["pts"])]
out["berries"] = [b for b in out["berries"] if not (b["x"] < 260 and b["y"] > 1080)]
json.dump(out, open(D + "gold_annotation.json", "w"))
print({k: len(v) for k, v in out.items()})
