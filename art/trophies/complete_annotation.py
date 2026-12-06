"""Complete the hand annotation round the ring: the owner's annotated spray is the template; find every other
place on the unrolled band that matches it (and mirrored copies, where the leaves grow the other way), and
place a copy of the annotation there. Writes drafts/gold_annotation_full.json (same format as the import) and
adds the copies to the editable SVG on their own layers for checking / editing.
Run with the scratch venv: <venv>/bin/python art/trophies/complete_annotation.py"""
import json, math, numpy as np, cv2
D = "art/trophies/drafts/"
A = json.load(open(D + "gold_annotation.json"))
strip = cv2.imread(D + "v2_strip.png", cv2.IMREAD_GRAYSCALE).astype(np.float32)
SH, SW = strip.shape
M = np.load(D + "v2_strip_maps.npz"); mapx, mapy = M["mapx"], M["mapy"]
def s_of(a, t): return a * SW, t * (SH - 1)
# the annotation in strip coordinates
def to_strip(rec): return [s_of(a, t) for a, t in rec["band"]]
items = []
for k in ("leaves", "veins", "stems"):
    for r in A[k]: items.append((k, to_strip(r), r.get("w")))
for b in A["berries"]: items.append(("berries", [s_of(b["a"], b["t"])], b["r"]))
xs = [x for _, pts, _ in items for x, y in pts]
x0, x1 = int(min(xs)) - 4, int(max(xs)) + 4
print("template columns", x0, x1)
tpl = strip[:, x0:x1]
# local contrast normalise so lighting differences round the ring matter less
def norm(im): b = cv2.GaussianBlur(im, (0, 0), 12); s = np.sqrt(cv2.GaussianBlur((im - b) ** 2, (0, 0), 12)) + 1; return (im - b) / s
ns = norm(strip); nt = norm(tpl); tw = x1 - x0
wrap = np.concatenate([ns, ns[:, :tw]], 1)
res_n = cv2.matchTemplate(wrap.astype(np.float32), nt.astype(np.float32), cv2.TM_CCOEFF_NORMED)[0]
res_f = cv2.matchTemplate(wrap.astype(np.float32), nt[:, ::-1].astype(np.float32).copy(), cv2.TM_CCOEFF_NORMED)[0]
res_n, res_f = res_n[:SW], res_f[:SW]
# greedy non-overlapping placements covering the ring (the owner's own spray is kept as is)
taken = np.zeros(SW, bool)
def take(c, w):
    for i in range(c - int(w * 0.85), c + int(w * 0.85)): taken[i % SW] = True
take(x0 + tw // 2 - tw // 2, tw) if False else None
for i in range(x0, x1): taken[i % SW] = True
cands = sorted([(res_n[i], i, False) for i in range(SW)] + [(res_f[i], i, True) for i in range(SW)], reverse=True)
places = []
for score, i, flip in cands:
    if score < 0.12: break
    cols = [(i + j) % SW for j in range(int(tw * 0.15), int(tw * 0.85))]
    if taken[cols].any(): continue
    places.append((i, flip, float(score)))
    for j in range(tw): taken[(i + j) % SW] = True
print("placements", [(i, f, round(s, 2)) for i, f, s in sorted(places)])
print("uncovered columns", int((~taken).sum()))
def to_img(x, y):
    x = x % SW; xi = min(max(x, 0), SW - 1.001); yi = min(max(y, 0), SH - 1.001)
    i0, j0 = int(xi), int(yi); fx, fy = xi - i0, yi - j0
    def bil(a): return a[j0, i0] * (1 - fx) * (1 - fy) + a[j0, i0 + 1] * fx * (1 - fy) + a[j0 + 1, i0] * (1 - fx) * fy + a[j0 + 1, i0 + 1] * fx * fy
    return float(bil(mapx)), float(bil(mapy))
def band_of(x, y): return ((x % SW) / SW, y / (SH - 1))
full = {"leaves": [], "veins": [], "stems": [], "berries": []}
copies = {"leaves": [], "veins": [], "stems": [], "berries": []}
for k, pts, w in items:   # the owner's own annotation, unchanged
    if k == "berries": full[k].append({"x": to_img(*pts[0])[0], "y": to_img(*pts[0])[1], "r": w, "a": band_of(*pts[0])[0], "t": band_of(*pts[0])[1]})
    else: full[k].append({"pts": [list(to_img(x, y)) for x, y in pts], "band": [list(band_of(x, y)) for x, y in pts], **({"w": w} if w else {})})
for i, flip, score in places:
    for k, pts, w in items:
        q = [((i + (x1 - 1 - (x - x0)) if flip else i + (x - x0)), y) for x, y in pts]
        if k == "berries":
            X, Y = to_img(*q[0]); rec = {"x": X, "y": Y, "r": w, "a": band_of(*q[0])[0], "t": band_of(*q[0])[1]}
        else:
            rec = {"pts": [list(to_img(x, y)) for x, y in q], "band": [list(band_of(x, y)) for x, y in q], **({"w": w} if w else {})}
        full[k].append(rec); copies[k].append(rec)
json.dump(full, open(D + "gold_annotation_full.json", "w"))
# add the copies to the editable SVG on their own layers
svg = open(D + "gold_v2_editable.svg").read()
def pd(rec): return "M" + " L".join(f"{x:.1f},{y:.1f}" for x, y in rec["pts"])
layers = (f'<g id="Leaves_auto" data-name="Leaves (auto, check me)">' + "".join(f'<path d="{pd(r)} Z" style="fill:#3cc83c;fill-opacity:0.18;stroke:#1f9e1f;stroke-width:2"/>' for r in copies["leaves"]) + "</g>"
          + f'<g id="Veins_auto" data-name="Veins (auto, check me)">' + "".join(f'<path d="{pd(r)}" style="fill:none;stroke:#ffe23a;stroke-width:1.2"/>' for r in copies["veins"]) + "</g>"
          + f'<g id="Stems_auto" data-name="Stems (auto, check me)">' + "".join(f'<path d="{pd(r)}" style="fill:none;stroke:#b5651d;stroke-width:{r.get("w") or 5}"/>' for r in copies["stems"]) + "</g>"
          + f'<g id="Berries_auto" data-name="Berries (auto, check me)">' + "".join(f'<circle cx="{r["x"]:.1f}" cy="{r["y"]:.1f}" r="{r["r"]:.1f}" style="fill:#ff3b3b;fill-opacity:0.18;stroke:#e01e1e;stroke-width:2"/>' for r in copies["berries"]) + "</g>")
import re
svg = re.sub(r'<g id="(Leaves|Veins|Stems|Berries)_auto".*?</g>', "", svg, flags=re.S)
svg = svg.replace("</svg>", layers + "\n</svg>")
open(D + "gold_v2_editable_completed.svg", "w").write(svg)
