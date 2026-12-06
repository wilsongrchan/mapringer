"""Gridded close-up of the v2 gold reference (image pixel coordinates) for hand annotation.
Run: <venv>/bin/python art/trophies/quad_v2.py <x0> <y0> <x1> <y1> <out.png> [scale]"""
import sys, cv2
img = cv2.imread("art/trophies/drafts/reference_gold_v2.png")
x0, y0, x1, y1 = (int(v) for v in sys.argv[1:5]); K = float(sys.argv[6]) if len(sys.argv) > 6 else 1.5
t = cv2.resize(img[y0:y1, x0:x1], None, fx=K, fy=K, interpolation=cv2.INTER_CUBIC)
def lab(s, p): cv2.putText(t, s, p, cv2.FONT_HERSHEY_SIMPLEX, 0.45, (0, 0, 0), 3); cv2.putText(t, s, p, cv2.FONT_HERSHEY_SIMPLEX, 0.45, (255, 255, 255), 1)
for g in range((x0 // 25 + 1) * 25, x1, 25):
    X = int((g - x0) * K); cv2.line(t, (X, 0), (X, t.shape[0]), (255, 255, 255), 2 if g % 100 == 0 else 1)
    if g % 50 == 0: lab(str(g), (X + 3, 14))
for g in range((y0 // 25 + 1) * 25, y1, 25):
    Y = int((g - y0) * K); cv2.line(t, (0, Y), (t.shape[1], Y), (255, 255, 255), 2 if g % 100 == 0 else 1)
    if g % 50 == 0: lab(str(g), (3, Y - 3))
cv2.imwrite(sys.argv[5], t)
