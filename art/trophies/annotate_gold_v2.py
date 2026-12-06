"""Colour-coded annotation of the new gold reference (drafts/reference_gold_v2.png), over the photo:
leaves green (each one its own shade), berries red, rims purple, recessed floor blue.
Run with the scratch venv (opencv + scikit-image)."""
import math, numpy as np, cv2
from skimage.filters import sato
from skimage.segmentation import watershed
from skimage.measure import regionprops
D = "art/trophies/drafts/"
rgba = cv2.imread(D + "reference_gold_v2.png", cv2.IMREAD_UNCHANGED)
img, alpha = rgba[..., :3].copy(), rgba[..., 3]
H, W = alpha.shape
hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
# the ring: opaque, gold, above the pedestal
gold = (alpha > 128) & (hsv[..., 0] >= 12) & (hsv[..., 0] <= 30) & (hsv[..., 1] > 90)
gold[805:] = False
gold = cv2.morphologyEx(gold.astype(np.uint8) * 255, cv2.MORPH_CLOSE, np.ones((7, 7), np.uint8))
cnts, hier = cv2.findContours(gold, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
outer = max(cnts, key=cv2.contourArea)
inner = max([c for c, h in zip(cnts, hier[0]) if h[3] >= 0], key=cv2.contourArea)
def fit(c):
    p = c.reshape(-1, 2); p = p[p[:, 1] < 790]; return cv2.fitEllipse(p)
eo, ei = fit(outer), fit(inner)
print("outer", [round(v, 1) for v in (*eo[0], *eo[1], eo[2])]); print("inner", [round(v, 1) for v in (*ei[0], *ei[1], ei[2])])
np.savez(D + "v2_ellipses.npz", eo=np.array([*eo[0], *eo[1], eo[2]]), ei=np.array([*ei[0], *ei[1], ei[2]]))
# normalised radius: 0 at the hole edge, 1 at the outer edge
yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
def ell_rad(e, xx, yy):
    (cx, cy), (w, h), a = e; t = math.radians(a)
    dx, dy = xx - cx, yy - cy; u = dx * math.cos(t) + dy * math.sin(t); v = -dx * math.sin(t) + dy * math.cos(t)
    return np.sqrt((u / (w / 2)) ** 2 + (v / (h / 2)) ** 2)
ro, ri = ell_rad(eo, xx, yy), ell_rad(ei, xx, yy)
# position across the band (0 hole edge .. 1 outer edge), per pixel along its ray
cx, cy = eo[0]
ang = np.arctan2(yy - cy, xx - cx); dist = np.hypot(xx - cx, yy - cy)
rad_o = dist / np.maximum(ro, 1e-6); rad_i = dist / np.maximum(ri, 1e-6)
tband = (dist - rad_i) / np.maximum(rad_o - rad_i, 1e-6)
band = (tband > 0) & (tband < 1) & (alpha > 128) & (yy < 800)
np.save(D + "v2_tband.npy", tband.astype(np.float32))
cv2.imwrite(D + "v2_band_check.png", np.where(band[..., None], img, img // 4))

# ---- rims: bright raised rings near both edges (from the brightness profile across the band) ----
gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32)
bins = np.linspace(0, 1, 61); prof = []
for a, b in zip(bins[:-1], bins[1:]):
    m = band & (tband >= a) & (tband < b); prof.append(gray[m].mean() if m.any() else 0)
print("profile:", " ".join(f"{v:.0f}" for v in prof))
T_IN0, T_IN1, T_OUT0, T_OUT1 = 0.0, 0.125, 0.905, 1.0
chan = band & (tband > T_IN1) & (tband < T_OUT0)
# ---- berries: round shiny domes ----
g8 = cv2.GaussianBlur(gray, (0, 0), 1.5).astype(np.uint8)
cir = cv2.HoughCircles(g8, cv2.HOUGH_GRADIENT, dp=1, minDist=16, param1=70, param2=11, minRadius=8, maxRadius=15)
berries = []
for x, y, r in (cir[0] if cir is not None else []):
    xi, yi = int(x), int(y)
    if not chan[yi, xi]: continue
    # a berry is a bright dome: brighter rim-lit top than its surroundings, and fairly uniform in hue
    disk = np.zeros_like(g8); cv2.circle(disk, (xi, yi), int(r), 1, -1); ring_ = np.zeros_like(g8); cv2.circle(ring_, (xi, yi), int(r * 1.6), 1, -1); ring_ -= disk
    inside, around = gray[disk > 0], gray[ring_ > 0]
    if inside.mean() - around.mean() < 2 or inside.std() > 45: continue
    berries.append((float(x), float(y), float(r)))
print("berries", len(berries))
over = img.copy()
for x, y, r in berries: cv2.circle(over, (int(x), int(y)), int(r), (40, 40, 240), 2)
cv2.imwrite(D + "v2_berries_check.png", over)
np.save(D + "v2_berries.npy", np.array(berries))

# ---- leaves: split along the dark outlines (a coarse ridge scale so fine veins don't cut leaves) ----
gn = gray / 255.0
outl = sato(gn, sigmas=[2.0, 3.0, 4.0], black_ridges=True)
outl[~chan] = outl.max()
seeds = cv2.erode(((outl < np.percentile(outl[chan], 50)) & chan).astype(np.uint8), np.ones((7, 7), np.uint8))
n, markers = cv2.connectedComponents(seeds)
lab = watershed(outl, markers, mask=chan)
rng = np.random.default_rng(3)
colors = rng.integers(60, 255, (lab.max() + 1, 3)).astype(np.uint8); colors[0] = 0
paint = colors[lab]
over2 = img.copy(); m = lab > 0
over2[m] = (0.4 * img[m] + 0.6 * paint[m]).astype(np.uint8)
edges = cv2.morphologyEx(lab.astype(np.float32), cv2.MORPH_GRADIENT, np.ones((3, 3), np.uint8)) > 0
over2[edges & m] = (20, 20, 20)
cv2.imwrite(D + "v2_regions_check.png", over2)
np.save(D + "v2_regions.npy", lab)
print("regions", lab.max())
