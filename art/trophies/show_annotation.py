"""Draw drafts/gold_annotation.json over the reference photo (colour-coded) -> drafts/gold_annotation_overlay.png.
Run: <venv>/bin/python art/trophies/show_annotation.py [x0 y0 x1 y1 scale out.png]"""
import json, sys, numpy as np, cv2
D = "art/trophies/drafts/"
A = json.load(open(D + "gold_annotation.json"))
img = cv2.imread(D + "reference_gold_v2.png")
over = img.copy()
P = lambda pts: np.array(pts, np.float32).reshape(-1, 1, 2)
fill = over.copy()
for L in A["leaves"]: cv2.fillPoly(fill, [P(L["pts"]).astype(np.int32)], (70, 200, 70))
over = cv2.addWeighted(fill, 0.3, over, 0.7, 0)
for L in A["leaves"]: cv2.polylines(over, [P(L["pts"]).astype(np.int32)], True, (30, 160, 30), 2, cv2.LINE_AA)
for V in A["veins"]: cv2.polylines(over, [P(V["pts"]).astype(np.int32)], False, (40, 230, 240), 1, cv2.LINE_AA)
for S in A["stems"]: cv2.polylines(over, [P(S["pts"]).astype(np.int32)], False, (30, 100, 190), max(1, int(S["w"] / 2)), cv2.LINE_AA)
for B in A["berries"]: cv2.circle(over, (int(B["x"]), int(B["y"])), int(B["r"]), (50, 50, 235), 2, cv2.LINE_AA)
cv2.imwrite(D + "gold_annotation_overlay.png", over)
if len(sys.argv) > 6:
    x0, y0, x1, y1 = (int(v) for v in sys.argv[1:5]); k = float(sys.argv[5])
    cv2.imwrite(sys.argv[6], cv2.resize(over[y0:y1, x0:x1], None, fx=k, fy=k, interpolation=cv2.INTER_CUBIC))
xs = [x for L in A["leaves"] for x, y in L["pts"]]; ys = [y for L in A["leaves"] for x, y in L["pts"]]
print("leaves span x %.0f-%.0f y %.0f-%.0f" % (min(xs), max(xs), min(ys), max(ys)))
