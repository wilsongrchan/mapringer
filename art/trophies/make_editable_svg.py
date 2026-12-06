"""Write an editable vector file over the gold reference, for annotating by hand in Illustrator / Inkscape /
Figma / Affinity: drafts/gold_v2_editable.svg (image pixel coordinates, 1266 x 1242).

Layers (keep these names; import_annotation.py reads them back):
  Reference photo  - the image, locked
  Rims             - the two raised rims and the channel edges (guides)
  Trace guide      - automatic line trace of the carving, faint (snap to it, or hide it)
  Leaves           - one closed outline per leaf (green)
  Veins            - each midrib and vein as one open line (yellow)
  Stems            - one centreline per stem (brown); stroke width = stem thickness
  Berries          - one circle per berry (red)
Run with the scratch venv: <venv>/bin/python art/trophies/make_editable_svg.py"""
import base64, math, numpy as np, cv2
from skimage.filters import sato, apply_hysteresis_threshold
from skimage.morphology import skeletonize, remove_small_objects
D = "art/trophies/drafts/"
W, H = 1266, 1242
img = cv2.imread(D + "reference_gold_v2.png")
b64 = base64.b64encode(open(D + "reference_gold_v2.png", "rb").read()).decode()
E = np.load(D + "v2_ellipses.npz"); eo, ei = E["eo"], E["ei"]
def ell(t, cls, label):
    # an ellipse a fraction t of the way from the hole edge (0) to the outer edge (1)
    cx, cy = eo[0] * t + ei[0] * (1 - t), eo[1] * t + ei[1] * (1 - t)
    rx = (eo[2] * t + ei[2] * (1 - t)) / 2; ry = (eo[3] * t + ei[3] * (1 - t)) / 2; a = eo[4] * t + ei[4] * (1 - t)
    return f'<ellipse class="{cls}" cx="{cx:.1f}" cy="{cy:.1f}" rx="{rx:.1f}" ry="{ry:.1f}" transform="rotate({a:.2f} {cx:.1f} {cy:.1f})"><title>{label}</title></ellipse>'
# ---- the automatic line trace, in image coordinates, inside the carved channel ----
tband = np.load(D + "v2_tband.npy")
alpha = cv2.imread(D + "reference_gold_v2.png", cv2.IMREAD_UNCHANGED)[..., 3]
chan = (tband > 0.13) & (tband < 0.9) & (alpha > 128); chan[795:] = False
g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255
r = sato(g, sigmas=[1.2, 2.0, 3.0], black_ridges=True); r[~chan] = 0
m = apply_hysteresis_threshold(r, np.percentile(r[chan], 75), np.percentile(r[chan], 90))
sk = skeletonize(remove_small_objects(m, 30))
cs, _ = cv2.findContours(sk.astype(np.uint8), cv2.RETR_LIST, cv2.CHAIN_APPROX_NONE)
guide = []
for c in cs:
    if len(c) < 24: continue
    a = cv2.approxPolyDP(c, 0.9, False).reshape(-1, 2)
    # a skeleton contour runs out and back along the line: keep the first half
    a = a[: max(2, len(a) // 2 + 1)]
    guide.append("M" + " L".join(f"{x},{y}" for x, y in a))
L = lambda label, body, extra="": f'<g id="{label.replace(" ", "_")}" inkscape:groupmode="layer" inkscape:label="{label}" {extra}>\n{body}\n</g>'
svg = f'''<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"
     xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd"
     width="{W}" height="{H}" viewBox="0 0 {W} {H}">
<style>
  .rim {{ fill: none; stroke: #b04cff; stroke-width: 1.5; stroke-dasharray: 6 4; }}
  .edge {{ fill: none; stroke: #b04cff; stroke-width: 1; opacity: 0.6; }}
  .guide {{ fill: none; stroke: #00e5ff; stroke-width: 0.8; opacity: 0.55; }}
  .leaf {{ fill: #3cc83c; fill-opacity: 0.25; stroke: #1f9e1f; stroke-width: 2; }}
  .vein {{ fill: none; stroke: #ffe23a; stroke-width: 1.2; }}
  .stem {{ fill: none; stroke: #b5651d; stroke-width: 5; stroke-linecap: round; }}
  .berry {{ fill: #ff3b3b; fill-opacity: 0.2; stroke: #e01e1e; stroke-width: 2; }}
</style>
{L("Reference photo", f'<image width="{W}" height="{H}" xlink:href="data:image/png;base64,{b64}"/>', 'sodipodi:insensitive="true"')}
{L("Rims", ell(1.0, "edge", "outer edge") + ell(0.95, "rim", "outer rim") + ell(0.905, "edge", "channel, outer side") + ell(0.125, "edge", "channel, inner side") + ell(0.1, "rim", "inner rim") + ell(0.0, "edge", "hole edge"), 'sodipodi:insensitive="true"')}
{L("Trace guide", "".join(f'<path class="guide" d="{d}"/>' for d in guide), 'sodipodi:insensitive="true"')}
{L("Leaves", '<!-- one closed path per leaf, e.g.: --><path class="leaf" d="M 40 1120 C 70 1090 130 1090 170 1120 C 130 1150 70 1150 40 1120 Z"><title>example leaf (delete me)</title></path>')}
{L("Veins", '<path class="vein" d="M 40 1120 L 170 1120"><title>example midrib (delete me)</title></path>')}
{L("Stems", '<path class="stem" d="M 40 1180 C 90 1165 130 1195 180 1180"><title>example stem (delete me)</title></path>')}
{L("Berries", '<circle class="berry" cx="215" cy="1120" r="12"><title>example berry (delete me)</title></circle>')}
</svg>
'''
open(D + "gold_v2_editable.svg", "w").write(svg)
print("guide lines", len(guide))
