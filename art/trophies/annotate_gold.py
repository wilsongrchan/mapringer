"""Colour-coded annotation of the reference's gold carving, over the original photo (to check each element is
understood before tracing): leaves green, stems/vines brown, berries red, veins yellow, floor blue.
Run after trace_gold.py (same scratch venv)."""
import math, numpy as np, cv2
from skimage.filters import sato
from skimage.segmentation import watershed
from skimage.measure import regionprops
from skimage.morphology import skeletonize, remove_small_objects
D = "art/trophies/drafts/"
strip = cv2.imread(D + "trace_3a_filled.png")
C = np.load(D + "trace_7_classes.npz"); C0, C1 = int(C["C0"]), int(C["C1"])
band = strip[C0:C1]
L = cv2.cvtColor(band, cv2.COLOR_BGR2LAB)[..., 0]
L = cv2.createCLAHE(clipLimit=3.0, tileGridSize=(24, 4)).apply(L).astype(np.float32) / 255
# barriers: the strong outlines / crevices only (a coarser ridge scale, so fine veins don't split leaves)
outline = sato(L, sigmas=[2.5, 3.5, 4.5], black_ridges=True)
fine = sato(L, sigmas=[1.0, 1.5], black_ridges=True)
seeds = cv2.erode((outline < np.percentile(outline, 55)).astype(np.uint8), np.ones((5, 5), np.uint8))
n, markers = cv2.connectedComponents(seeds)
lab = watershed(outline, markers)
# per-region features
hp = L - cv2.GaussianBlur(L, (0, 0), 18)
tex = np.sqrt(cv2.GaussianBlur(hp * hp, (0, 0), 3))
loc = cv2.GaussianBlur(L, (0, 0), 25)
kind = {}
for r in regionprops(lab):
    m = lab == r.label
    rel = float((L[m] - loc[m]).mean()); t = float(tex[m].mean())
    major, minor = r.major_axis_length, max(r.minor_axis_length, 1)
    if r.area < 1400 and minor > 0.6 * major and rel > -0.02:
        k = "berry"
    elif minor < 16 and major > 3.2 * minor:
        k = "stem"
    elif rel < -0.06 and t < np.percentile(tex, 55):
        k = "floor"
    elif r.area > 1200:
        k = "leaf"
    else:
        k = "floor" if rel < -0.02 else "stem"
    kind[r.label] = k
COL = {"leaf": (60, 200, 60), "stem": (40, 90, 170), "berry": (40, 40, 230), "floor": (200, 120, 40)}
over = band.copy(); paint = band.copy()
for lbl, k in kind.items(): paint[lab == lbl] = COL[k]
over = cv2.addWeighted(band, 0.45, paint, 0.55, 0)
# veins: fine dark lines inside leaves
leafmask = np.isin(lab, [l for l, k in kind.items() if k == "leaf"])
vein = skeletonize((fine > np.percentile(fine, 88)) & cv2.erode(leafmask.astype(np.uint8), np.ones((5, 5), np.uint8)).astype(bool))
vein = remove_small_objects(vein, 10)
over[cv2.dilate(vein.astype(np.uint8), np.ones((2, 2), np.uint8)).astype(bool)] = (0, 230, 255)
# region boundaries as thin dark lines, so each element reads as one shape
edges = cv2.morphologyEx(lab.astype(np.float32), cv2.MORPH_GRADIENT, np.ones((3, 3), np.uint8)) > 0
over[edges] = (20, 20, 20)
cv2.imwrite(D + "annotate_strip.png", over)
np.savez_compressed(D + "annotate_regions.npz", lab=lab, kinds=np.array([kind.get(i, "floor") for i in range(lab.max() + 1)]), vein=vein, C0=C0, C1=C1)
print({k: sum(1 for v in kind.values() if v == k) for k in COL})
