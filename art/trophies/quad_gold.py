"""Gridded quarter views of the reference's gold ring (3x upscaled crop coordinates), for hand annotation.
Run: <venv>/bin/python art/trophies/quad_gold.py <x0> <y0> <x1> <y1> <out.png>"""
import sys, cv2
D = "art/trophies/drafts/"
img = cv2.imread(D + "reference.png")
crop = img[180:600, 760:1150]
big = cv2.resize(crop, None, fx=3, fy=3, interpolation=cv2.INTER_LANCZOS4)
x0, y0, x1, y1 = (int(v) for v in sys.argv[1:5])
t = big[y0:y1, x0:x1].copy()
K = 1.6
t = cv2.resize(t, None, fx=K, fy=K, interpolation=cv2.INTER_CUBIC)
for gx in range((x0 // 25 + 1) * 25, x1, 25):
    X = int((gx - x0) * K); cv2.line(t, (X, 0), (X, t.shape[0]), (255, 255, 255) if gx % 100 == 0 else (225, 225, 225), 2 if gx % 100 == 0 else 1)
    if gx % 50 == 0: cv2.putText(t, str(gx), (X + 3, 16), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (0, 0, 0), 3); cv2.putText(t, str(gx), (X + 3, 16), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (255, 255, 255), 1)
for gy in range((y0 // 25 + 1) * 25, y1, 25):
    Y = int((gy - y0) * K); cv2.line(t, (0, Y), (t.shape[1], Y), (255, 255, 255) if gy % 100 == 0 else (225, 225, 225), 2 if gy % 100 == 0 else 1)
    if gy % 50 == 0: cv2.putText(t, str(gy), (3, Y - 3), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (0, 0, 0), 3); cv2.putText(t, str(gy), (3, Y - 3), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (255, 255, 255), 1)
cv2.imwrite(sys.argv[5], t)
