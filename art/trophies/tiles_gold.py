"""Gridded close-up tiles of the unrolled gold band, for annotating each element by hand.
Run: <venv>/bin/python art/trophies/tiles_gold.py <x0> <x1> <out.png>  (strip columns; rows are channel rows)"""
import sys, numpy as np, cv2
D = "art/trophies/drafts/"
strip = cv2.imread(D + "trace_3a_filled.png")
C = np.load(D + "trace_7_classes.npz"); C0, C1 = int(C["C0"]), int(C["C1"])
x0, x1, out = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]
tile = strip[C0:C1, x0:x1].copy()
K = 3
big = cv2.resize(tile, None, fx=K, fy=K, interpolation=cv2.INTER_CUBIC)
for gx in range((x0 // 25) * 25, x1 + 1, 25):
    if gx < x0: continue
    X = (gx - x0) * K
    cv2.line(big, (X, 0), (X, big.shape[0]), (255, 255, 255) if gx % 100 == 0 else (200, 200, 200), 1 if gx % 100 else 2)
    if gx % 50 == 0: cv2.putText(big, str(gx), (X + 3, 18), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 2)
for gy in range(0, C1 - C0 + 1, 25):
    Y = gy * K
    cv2.line(big, (0, Y), (big.shape[1], Y), (200, 200, 200), 1 if gy % 50 else 2)
    if gy % 50 == 0: cv2.putText(big, str(gy), (3, Y - 4 if gy else 34), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 2)
cv2.imwrite(out, big)
