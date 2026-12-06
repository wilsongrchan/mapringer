"""Draw the hand annotation (drafts/gold_v2_annot.json) as clean colour-coded line art: over a strip tile,
and wrapped back over the original photo. Leaves green (outline + midrib + veins, each one line), stems brown,
berries red. Leaf shape filled in from leaf anatomy: rounded base, widest ~40% along, pointed tip, veins angled forward.
Run: <venv>/bin/python art/trophies/annot_v2_render.py [x0 x1 tile_out.png]"""
import json, math, sys, numpy as np, cv2
D = "art/trophies/drafts/"
A = json.load(open(D + "gold_v2_annot.json"))
def leaf_geom(L, n=40):
    (bx, by), (tx, ty) = L["base"], L["tip"]; w, bend = L["w"], L.get("bend", 0)
    dx, dy = tx - bx, ty - by; ln = math.hypot(dx, dy); nx, ny = -dy / ln, dx / ln
    mx, my = (bx + tx) / 2 + nx * bend * 2, (by + ty) / 2 + ny * bend * 2
    mid = [((1 - u) ** 2 * bx + 2 * (1 - u) * u * mx + u * u * tx, (1 - u) ** 2 * by + 2 * (1 - u) * u * my + u * u * ty) for u in np.linspace(0, 1, n)]
    left, right = [], []
    for i, (x, y) in enumerate(mid):
        u = i / (n - 1)
        prof = (math.sin(math.pi * min(1, u / 0.8) * 0.5) if u < 0.4 else 1) if False else (u / 0.4) ** 0.55 if u < 0.4 else (1 - (u - 0.4) / 0.6) ** 0.9
        prof = max(prof, 0) * (1 if u > 0.02 else 0.3)
        x0, y0 = mid[max(0, i - 1)]; x1, y1 = mid[min(n - 1, i + 1)]; ddx, ddy = x1 - x0, y1 - y0; l = math.hypot(ddx, ddy) or 1
        px, py = -ddy / l, ddx / l
        left.append((x + px * w * prof, y + py * w * prof)); right.append((x - px * w * prof, y - py * w * prof))
    outline = left + right[::-1]
    veins = []
    for k in range(1, 8):
        u = 0.1 + 0.11 * k
        if u > 0.85: break
        i = int(u * (n - 1)); x, y = mid[i]; x1, y1 = mid[min(n - 1, i + 2)]; ddx, ddy = x1 - x, y1 - y; l = math.hypot(ddx, ddy) or 1
        ux, uy = ddx / l, ddy / l; px, py = -uy, ux
        prof = (u / 0.4) ** 0.55 if u < 0.4 else (1 - (u - 0.4) / 0.6) ** 0.9
        r = w * prof * 0.85
        for s in (1, -1): veins.append([(x, y), (x + ux * r * 0.7 + s * px * r, y + uy * r * 0.7 + s * py * r)])
    return outline, mid, veins
def draw(canvas, tf, scale=1.0):
    th = max(1, int(round(2 * scale)))
    for L in A["leaves"]:
        o, m, vs = leaf_geom(L)
        P = lambda pts: np.array([tf(x, y) for x, y in pts], np.int32).reshape(-1, 1, 2)
        fill = canvas.copy(); cv2.fillPoly(fill, [P(o)], (70, 200, 70)); cv2.addWeighted(fill, 0.28, canvas, 0.72, 0, canvas)
        cv2.polylines(canvas, [P(o)], True, (40, 170, 40), th, cv2.LINE_AA)
        cv2.polylines(canvas, [P(m)], False, (40, 230, 230), max(1, th - 1), cv2.LINE_AA)
        for v in vs: cv2.polylines(canvas, [P(v)], False, (40, 230, 230), 1, cv2.LINE_AA)
    for S in A["stems"]:
        pts = np.array(S["pts"], float)
        P = np.array([tf(x, y) for x, y in pts], np.int32).reshape(-1, 1, 2)
        cv2.polylines(canvas, [P], False, (30, 90, 190), max(1, int(round(S["w"] * scale))), cv2.LINE_AA)
    for x, y, r in A["berries"]:
        cx, cy = tf(x, y); cv2.circle(canvas, (int(cx), int(cy)), int(r * scale * 0.95), (50, 50, 235), th, cv2.LINE_AA)
strip = cv2.imread(D + "v2_strip.png")
if len(sys.argv) > 3:
    x0, x1 = int(sys.argv[1]), int(sys.argv[2]); K = 3.0
    t = cv2.resize(strip[:, x0:x1], None, fx=K, fy=K, interpolation=cv2.INTER_CUBIC)
    draw(t, lambda x, y: ((x - x0) * K, y * K), K)
    cv2.imwrite(sys.argv[3], t)
# over the original photo: strip (x, y) -> image (mapx, mapy)
M = np.load(D + "v2_strip_maps.npz"); mapx, mapy = M["mapx"], M["mapy"]
def to_img(x, y):
    xi = min(max(x, 0), mapx.shape[1] - 1.001); yi = min(max(y, 0), mapx.shape[0] - 1.001)
    i0, j0 = int(xi), int(yi); fx, fy = xi - i0, yi - j0
    def bil(a): return (a[j0, i0] * (1 - fx) * (1 - fy) + a[j0, i0 + 1] * fx * (1 - fy) + a[j0 + 1, i0] * (1 - fx) * fy + a[j0 + 1, i0 + 1] * fx * fy)
    return bil(mapx), bil(mapy)
img = cv2.imread(D + "reference_gold_v2.png")
draw(img, to_img, 1.0)
cv2.imwrite(D + "gold_v2_annotated.png", img)
