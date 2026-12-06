"""Unroll the v2 gold reference's carved channel into a strip (x = clockwise angle from the top,
y = across the channel, 0 = outer side), and cut gridded tiles of it for hand annotation.
Run: <venv>/bin/python art/trophies/strip_v2.py [x0 x1 out.png]"""
import math, sys, numpy as np, cv2
D = "art/trophies/drafts/"
img = cv2.imread(D + "reference_gold_v2.png")
E = np.load(D + "v2_ellipses.npz"); eo, ei = E["eo"], E["ei"]
T_IN, T_OUT = 0.125, 0.905                      # the channel between the rims (fraction across the band)
SW, SH = 2200, 120
def ell_r(e, phi):
    cx, cy, w, h, a = e; t = phi - math.radians(a)
    return 1 / math.sqrt((math.cos(t) / (w / 2)) ** 2 + (math.sin(t) / (h / 2)) ** 2)
cx, cy = (eo[0] + ei[0]) / 2, (eo[1] + ei[1]) / 2
mapx = np.zeros((SH, SW), np.float32); mapy = np.zeros((SH, SW), np.float32)
for i in range(SW):
    phi = -math.pi / 2 + 2 * math.pi * i / SW
    ro, ri = ell_r(eo, phi), ell_r(ei, phi)
    for j in range(SH):
        t = T_OUT + (T_IN - T_OUT) * j / (SH - 1)
        r = ri + (ro - ri) * t
        mapx[j, i] = cx + r * math.cos(phi); mapy[j, i] = cy + r * math.sin(phi)
np.savez(D + "v2_strip_maps.npz", mapx=mapx, mapy=mapy)
strip = cv2.remap(img, mapx, mapy, cv2.INTER_CUBIC)
cv2.imwrite(D + "v2_strip.png", strip)
if len(sys.argv) > 3:
    x0, x1 = int(sys.argv[1]), int(sys.argv[2]); K = 3.0
    t = cv2.resize(strip[:, x0:x1], None, fx=K, fy=K, interpolation=cv2.INTER_CUBIC)
    def lab(s, p): cv2.putText(t, s, p, cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 0, 0), 3); cv2.putText(t, s, p, cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 1)
    ov = t.copy()
    for g in range((x0 // 25 + 1) * 25, x1, 25):
        X = int((g - x0) * K); cv2.line(ov, (X, 0), (X, t.shape[0]), (255, 255, 255), 1)
    for g in range(25, SH, 25):
        Y = int(g * K); cv2.line(ov, (0, Y), (t.shape[1], Y), (255, 255, 255), 1)
    t = cv2.addWeighted(t, 0.6, ov, 0.4, 0)
    for g in range((x0 // 25 + 1) * 25, x1, 25):
        if g % 50 == 0: lab(str(g), (int((g - x0) * K) + 3, 14))
    for g in range(25, SH, 25): lab(str(g), (3, int(g * K) - 3))
    cv2.imwrite(sys.argv[3], t)
