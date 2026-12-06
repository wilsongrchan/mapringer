"""My annotation of the rest of the ring (image coordinates), read the way the owner read their spray: each leaf
is one broad shape across both halves (base, tip, half-width at the widest point, bend), outline / midrib / veins
filled in from leaf anatomy; berries are circles; stems are lines. Writes drafts/gold_annotation_mine.json and
an overlay. Run: <venv>/bin/python art/trophies/leaf_annot.py [x0 y0 x1 y1 scale out.png]"""
import json, math, sys, numpy as np, cv2
D = "art/trophies/drafts/"
R = json.load(open(D + "gold_leaves_mine.json"))
def leaf(base, tip, w, bend=0, n=48):
    (bx, by), (tx, ty) = base, tip; dx, dy = tx - bx, ty - by; ln = math.hypot(dx, dy); nx, ny = -dy / ln, dx / ln
    mx, my = (bx + tx) / 2 + nx * bend * 2, (by + ty) / 2 + ny * bend * 2
    mid = [((1 - u) ** 2 * bx + 2 * (1 - u) * u * mx + u * u * tx, (1 - u) ** 2 * by + 2 * (1 - u) * u * my + u * u * ty) for u in np.linspace(0, 1, n)]
    def prof(u): return (u / 0.38) ** 0.6 if u < 0.38 else max(0.0, 1 - (u - 0.38) / 0.62) ** 0.85
    left, right, tang = [], [], []
    for i, (x, y) in enumerate(mid):
        x0, y0 = mid[max(0, i - 1)]; x1, y1 = mid[min(n - 1, i + 1)]; ddx, ddy = x1 - x0, y1 - y0; l = math.hypot(ddx, ddy) or 1
        tang.append((ddx / l, ddy / l)); px, py = -ddy / l, ddx / l; p = prof(i / (n - 1)) * w
        left.append((x + px * p, y + py * p)); right.append((x - px * p, y - py * p))
    veins = [mid]
    for k in range(7):
        u = 0.14 + 0.1 * k
        if u > 0.82: break
        i = int(u * (n - 1)); x, y = mid[i]; ux, uy = tang[i]; px, py = -uy, ux; r = prof(u) * w * 0.85
        for s in (1, -1): veins.append([(x, y), (x + ux * r * 0.75 + s * px * r, y + uy * r * 0.75 + s * py * r)])
    return left + right[::-1], veins
out = {"leaves": [], "veins": [], "stems": [], "berries": []}
for L in R["leaves"]:
    o, vs = leaf(L["base"], L["tip"], L["w"], L.get("bend", 0))
    out["leaves"].append({"pts": [list(p) for p in o]}); out["veins"] += [{"pts": [list(p) for p in v]} for v in vs]
for S in R["stems"]: out["stems"].append({"pts": S["pts"], "w": S.get("w", 5)})
for x, y, r in R["berries"]: out["berries"].append({"x": x, "y": y, "r": r})
json.dump(out, open(D + "gold_annotation_mine.json", "w"))
img = cv2.imread(D + "reference_gold_v2.png"); ov = img.copy(); fill = img.copy()
OWN = json.load(open(D + "gold_annotation.json"))
P = lambda pts: np.array(pts, np.float32).reshape(-1, 1, 2).astype(np.int32)
for L in out["leaves"]: cv2.fillPoly(fill, [P(L["pts"])], (70, 200, 70))
for L in OWN["leaves"]: cv2.fillPoly(fill, [P(L["pts"])], (200, 160, 60))
ov = cv2.addWeighted(fill, 0.3, ov, 0.7, 0)
for src, col in ((out, (30, 160, 30)), (OWN, (200, 120, 20))):
    for L in src["leaves"]: cv2.polylines(ov, [P(L["pts"])], True, col, 2, cv2.LINE_AA)
    for V in src["veins"]: cv2.polylines(ov, [P(V["pts"])], False, (40, 230, 240), 1, cv2.LINE_AA)
    for S in src["stems"]: cv2.polylines(ov, [P(S["pts"])], False, (30, 100, 190), 3, cv2.LINE_AA)
    for B in src["berries"]: cv2.circle(ov, (int(B["x"]), int(B["y"])), int(B["r"]), (50, 50, 235), 2, cv2.LINE_AA)
cv2.imwrite(D + "gold_annotation_mine_overlay.png", ov)
if len(sys.argv) > 6:
    x0, y0, x1, y1 = (int(v) for v in sys.argv[1:5]); k = float(sys.argv[5])
    cv2.imwrite(sys.argv[6], cv2.resize(ov[y0:y1, x0:x1], None, fx=k, fy=k, interpolation=cv2.INTER_CUBIC))
print(len(out["leaves"]), "leaves", len(out["berries"]), "berries")
