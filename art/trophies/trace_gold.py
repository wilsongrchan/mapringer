"""Trace the gold ring's carving straight from the reference photo (no redrawing by eye).

1. find the ring (outer and inner edge ellipses) in drafts/reference.png
2. unroll the band into a flat strip (angle along x, radius along y)
3. separate the raised carving (lit leaves, stems, berries) from the shadowed background
4. vectorize the shapes -> drafts/gold_trace.svg (ring view) and gold_trace.npz (for the 3D build)

Needs opencv-python-headless + scikit-image (a scratch venv, not the project's):
    <venv>/bin/python art/trophies/trace_gold.py
"""
import math, sys
import numpy as np, cv2

D = "art/trophies/drafts/"
img = cv2.imread(D + "reference.png")
X0, Y0, X1, Y1 = 760, 180, 1150, 600                  # the gold ring's area in the photo
crop = img[Y0:Y1, X0:X1].copy()
SCALE = 3
big = cv2.resize(crop, None, fx=SCALE, fy=SCALE, interpolation=cv2.INTER_LANCZOS4)
hsv = cv2.cvtColor(big, cv2.COLOR_BGR2HSV)
# gold: saturated orange-yellow; the wall is pale and the pedestal dark red-brown
gold = ((hsv[..., 0] >= 10) & (hsv[..., 0] <= 30) & (hsv[..., 1] > 110) & (hsv[..., 2] > 90)).astype(np.uint8) * 255
gold = cv2.morphologyEx(gold, cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8))
n, lab, stats, _ = cv2.connectedComponentsWithStats(gold)
ring = (lab == 1 + np.argmax(stats[1:, cv2.CC_STAT_AREA])).astype(np.uint8) * 255
cnts, hier = cv2.findContours(ring, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
outer = max(cnts, key=cv2.contourArea)
holes = [c for c, h in zip(cnts, hier[0]) if h[3] >= 0]
inner = max(holes, key=cv2.contourArea)
# the pedestal hides the bottom: fit only the points above it
def fit(c):
    pts = c.reshape(-1, 2); keep = pts[pts[:, 1] < big.shape[0] - 150 * SCALE / 3 * 1.0]
    return cv2.fitEllipse(keep)
eo, ei = fit(outer), fit(inner)
print("outer", eo); print("inner", ei)
dbg = big.copy()
cv2.ellipse(dbg, eo, (255, 0, 0), 2); cv2.ellipse(dbg, ei, (0, 0, 255), 2)
cv2.imwrite(D + "trace_1_ellipses.png", dbg)
np.savez(D + "trace_ellipses.npz", eo=np.array([*eo[0], *eo[1], eo[2]]), ei=np.array([*ei[0], *ei[1], ei[2]]))

# ---- 2. unroll the band: x = angle (clockwise from the top), y = from the hole edge (0) to the outer edge (1) ----
def ell_r(e, phi):
    (cx, cy), (w, h), ang = e; a, b = w / 2, h / 2; t = phi - math.radians(ang)
    return 1 / math.sqrt((math.cos(t) / a) ** 2 + (math.sin(t) / b) ** 2)
SW, SH = 3600, 360
cx, cy = (eo[0][0] + ei[0][0]) / 2, (eo[0][1] + ei[0][1]) / 2
mapx = np.zeros((SH, SW), np.float32); mapy = np.zeros((SH, SW), np.float32)
for i in range(SW):
    phi = -math.pi / 2 + TAU_ * i / SW if (TAU_ := 2 * math.pi) else 0   # image y points down: -pi/2 is the top
    ro, ri_ = ell_r(eo, phi), ell_r(ei, phi)
    for j in range(SH):
        t = 1 - j / (SH - 1)                       # row 0 = outer edge, last row = hole edge
        r = ri_ + (ro - ri_) * t
        mapx[j, i] = cx + r * math.cos(phi); mapy[j, i] = cy + r * math.sin(phi)
strip = cv2.remap(big, mapx, mapy, cv2.INTER_CUBIC)
cv2.imwrite(D + "trace_2_strip.png", strip)

# ---- 3. raised carving vs shadowed background ----
# the carved channel sits between the two rims (rows found from the strip's brightness profile)
C0, C1 = int(SH * 0.11), int(SH * 0.82)
# the pedestal hides about 155-200 degrees: fill it with the pattern just beside it, mirrored
a0, a1 = int(SW * 152 / 360), int(SW * 203 / 360)
w = a1 - a0
src = strip[:, a0 - w:a0][:, ::-1]
strip_f = strip.copy(); strip_f[:, a0:a1] = src
cv2.imwrite(D + "trace_3a_filled.png", strip_f)
L = cv2.cvtColor(strip_f, cv2.COLOR_BGR2LAB)[..., 0].astype(np.float32)
clahe = cv2.createCLAHE(clipLimit=3.0, tileGridSize=(24, 4))
Ln = clahe.apply(L.astype(np.uint8)).astype(np.float32)
hp = Ln - cv2.GaussianBlur(Ln, (0, 0), 18)
raised = ((hp > -4) & (cv2.GaussianBlur(Ln, (0, 0), 3) > cv2.GaussianBlur(Ln, (0, 0), 30) - 10)).astype(np.uint8) * 255
raised = cv2.morphologyEx(raised, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
raised[:C0] = 0; raised[C1:] = 0
grooves = (hp < -10).astype(np.uint8) * 255
grooves[:C0] = 0; grooves[C1:] = 0
cv2.imwrite(D + "trace_3b_raised.png", raised)
cv2.imwrite(D + "trace_3c_grooves.png", grooves)
np.save(D + "trace_hp.npy", hp)

# ---- 4. image trace: three tones -> smooth vector shapes, wrapped back onto the ring ----
Lb = cv2.bilateralFilter(Ln.astype(np.uint8), 9, 45, 9).astype(np.float32)
Lb = cv2.GaussianBlur(Lb, (0, 0), 1.2)
band = Lb[C0:C1]
t_dark, t_light = np.percentile(band, 30), np.percentile(band, 62)
def clean(mask, min_area):
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
    n, lab, st, _ = cv2.connectedComponentsWithStats(mask)
    keep = np.isin(lab, 1 + np.nonzero(st[1:, cv2.CC_STAT_AREA] >= min_area)[0])
    return (keep * 255).astype(np.uint8)
light = np.zeros_like(Lb, np.uint8); light[C0:C1] = (band > t_light) * 255
dark = np.zeros_like(Lb, np.uint8); dark[C0:C1] = (band < t_dark) * 255
light, dark = clean(light, 60), clean(dark, 40)
def chaikin(pts, it=2):
    for _ in range(it):
        q = []
        for a, b in zip(pts, np.roll(pts, -1, 0)): q += [0.75 * a + 0.25 * b, 0.25 * a + 0.75 * b]
        pts = np.array(q)
    return pts
def shapes(mask):
    cs, hi = cv2.findContours(mask, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    out = []
    for c in cs:
        if len(c) < 8: continue
        a = cv2.approxPolyDP(c, 1.1, True).reshape(-1, 2).astype(float)
        if len(a) >= 3: out.append(chaikin(a))
    return out
L_sh, D_sh = shapes(light), shapes(dark)
np.savez(D + "gold_trace.npz", light=np.array(L_sh, dtype=object), dark=np.array(D_sh, dtype=object), SW=SW, SH=SH, C0=C0, C1=C1, allow_pickle=True)
np.save(D + "gold_trace_light_mask.npy", light); np.save(D + "gold_trace_dark_mask.npy", dark)

def path(polys, fx):
    d = []
    for p in polys:
        q = [fx(x, y) for x, y in p]
        d.append("M" + "L".join(f"{a:.1f},{b:.1f}" for a, b in q) + "Z")
    return " ".join(d)
# strip view
Sx = 1.0
strip_svg = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 {C0} {SW} {C1 - C0}" width="{SW // 2}" height="{(C1 - C0) // 2}">',
             f'<rect x="0" y="{C0}" width="{SW}" height="{C1 - C0}" fill="#b98a3e"/>',
             f'<path d="{path(L_sh, lambda x, y: (x, y))}" fill="#f1cf86" fill-rule="evenodd"/>',
             f'<path d="{path(D_sh, lambda x, y: (x, y))}" fill="#5e3a10" fill-rule="evenodd"/>', "</svg>"]
open(D + "gold_trace_strip.svg", "w").write("\n".join(strip_svg))
# ring view (the face between the rims, as the 3D ring will carry it)
RR = 0.8; R0, RI = RR, RR * 0.69; S = 470 / RR; Cc = 520
f0, f1 = 0.93, 0.08            # strip rows C0..C1 map onto this part of the band width (rims outside)
def ring_xy(x, y):
    th = -math.pi / 2 + TAU_ * x / SW
    v = (y - C0) / (C1 - C0)                 # 0 = outer side of the channel, 1 = inner side
    rho = RI + (R0 - RI) * (f0 + (f1 - f0) * v)
    return Cc + S * rho * math.cos(th), Cc + S * rho * math.sin(th)
ring_svg = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {2 * Cc} {2 * Cc}" width="{2 * Cc}" height="{2 * Cc}">',
            '<rect width="100%" height="100%" fill="#56657a"/>',
            f'<circle cx="{Cc}" cy="{Cc}" r="{S * (R0 + RI) / 2:.1f}" fill="none" stroke="#c99a48" stroke-width="{S * (R0 - RI):.1f}"/>',
            f'<circle cx="{Cc}" cy="{Cc}" r="{S * (R0 - 0.006):.1f}" fill="none" stroke="#f3d38f" stroke-width="{S * 0.01:.1f}"/>',
            f'<circle cx="{Cc}" cy="{Cc}" r="{S * (RI + 0.006):.1f}" fill="none" stroke="#f3d38f" stroke-width="{S * 0.01:.1f}"/>',
            f'<path d="{path(L_sh, ring_xy)}" fill="#f1cf86" fill-rule="evenodd"/>',
            f'<path d="{path(D_sh, ring_xy)}" fill="#5e3a10" fill-rule="evenodd"/>', "</svg>"]
open(D + "gold_trace_ring.svg", "w").write("\n".join(ring_svg))
print("light shapes", len(L_sh), "dark shapes", len(D_sh))

# ---- 5. height map for the 3D build: domed raised carving, floor lower, gaps deepest, the photo's own detail ----
dist = cv2.distanceTransform(light, cv2.DIST_L2, 5)
dome = np.clip(dist / 9.0, 0, 1) ** 0.6                       # leaves and stems rounded across
lightf = cv2.GaussianBlur(light.astype(np.float32) / 255, (0, 0), 1.0)
darkf = cv2.GaussianBlur(dark.astype(np.float32) / 255, (0, 0), 1.5)
detail = np.clip(hp / 25.0, -1, 1)                           # veins and modelling from the photo
Hm = 0.28 + 0.22 * lightf + 0.42 * dome + 0.08 * detail * lightf
Hm = Hm * (1 - 0.85 * darkf)
Hm = cv2.GaussianBlur(Hm, (0, 0), 0.9)
Hm = Hm[C0:C1]
# blend the strip's two ends so there's no seam at the top
k = 40
for i in range(k):
    a = (i + 0.5) / k
    l, r = Hm[:, i].copy(), Hm[:, -k + i].copy()
    Hm[:, i] = a * l + (1 - a) * Hm[:, -1 - (k - 1 - i)] if False else a * l + (1 - a) * r
Hm = (Hm - Hm.min()) / (Hm.max() - Hm.min())
np.save(D + "gold_height.npy", Hm.astype(np.float32))
cv2.imwrite(D + "trace_5_height.png", (Hm * 255).astype(np.uint8))
print("height map", Hm.shape)

# ---- 6. geometry only (not shading): outlines from crevices, shapes separated, heights sculpted cleanly ----
from skimage.morphology import skeletonize, remove_small_objects, remove_small_holes
G_ = cv2.GaussianBlur(Ln, (0, 0), 1.0)
bh = cv2.morphologyEx(G_, cv2.MORPH_BLACKHAT, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (11, 11)))
crev = bh > np.percentile(bh[C0:C1], 80)
crev[:C0] = False; crev[C1:] = False
crev = remove_small_objects(crev, 30)
lines = skeletonize(crev)
# the floor: low texture, and darker than the carving around it (the lighting changes, the texture doesn't)
std = np.sqrt(np.maximum(cv2.GaussianBlur(hp * hp, (0, 0), 6), 0))
base = cv2.GaussianBlur(G_, (0, 0), 6); around = cv2.GaussianBlur(G_, (0, 0), 25)
floor = (std < np.percentile(std[C0:C1], 35)) & (base < around + 4)
floor = cv2.morphologyEx(floor.astype(np.uint8), cv2.MORPH_OPEN, np.ones((5, 5), np.uint8)).astype(bool)
floor |= cv2.dilate(dark, np.ones((3, 3), np.uint8)) > 0
floor[:C0] = True; floor[C1:] = True
solid = remove_small_holes(~floor, 160)          # a leaf's shadowed half is still leaf
solid[:C0] = False; solid[C1:] = False
obj = solid & ~cv2.dilate(lines.astype(np.uint8), np.ones((2, 2), np.uint8)).astype(bool)
obj = remove_small_objects(obj, 25)
n, lab = cv2.connectedComponents(obj.astype(np.uint8), connectivity=4)
dist = cv2.distanceTransform(obj.astype(np.uint8), cv2.DIST_L2, 5)
mx = np.zeros(n); np.maximum.at(mx, lab.ravel(), dist.ravel())
dome = np.where(lab > 0, dist / np.maximum(mx[lab], 1e-3), 0)
veins = lines & cv2.erode(solid.astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool)
H6 = np.where(obj, 0.42 + 0.58 * np.clip(dome, 0, 1) ** 0.55, 0.0)
H6 -= 0.18 * cv2.GaussianBlur(veins.astype(np.float32), (0, 0), 0.8) * (H6 > 0)
H6 = cv2.GaussianBlur(H6.astype(np.float32), (0, 0), 1.1)[C0:C1]
for i in range(40):
    a = (i + 0.5) / 40; H6[:, i] = a * H6[:, i] + (1 - a) * H6[:, -40 + i]
H6 = np.clip(H6, 0, None); H6 /= H6.max()
np.save(D + "gold_height.npy", H6.astype(np.float32))
viz = np.zeros((*obj.shape, 3), np.uint8); viz[obj] = (90, 190, 240); viz[lines] = (20, 20, 20); viz[floor] = (70, 60, 50)
cv2.imwrite(D + "trace_6_shapes.png", viz[C0 - 10:C1 + 10]); cv2.imwrite(D + "trace_6_height.png", (H6 * 255).astype(np.uint8))
print("shapes", n - 1)

# ---- 7. read the relief: valley (down) / slope (transition) / hill (up) / crest (peak) / dent (leaf veins) ----
G1 = cv2.GaussianBlur(Ln, (0, 0), 1.0)
inband = np.zeros(G1.shape, bool); inband[C0:C1] = True
# valleys: the broad recessed floor (smooth and dark relative to its surroundings), found at a coarse scale so a
# leaf's shadowed half doesn't count; plus the crevices that bound each shape (deep thin dark lines next to it)
broad = cv2.morphologyEx((cv2.GaussianBlur(G1, (0, 0), 4) < cv2.GaussianBlur(G1, (0, 0), 22) - 6).astype(np.uint8), cv2.MORPH_OPEN,
                         cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))).astype(bool)
smooth = std < np.percentile(std[C0:C1], 55)
valley = broad & smooth
bh7 = cv2.morphologyEx(G1, cv2.MORPH_BLACKHAT, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (13, 13)))
darkline = bh7 > np.percentile(bh7[C0:C1], 84)
near_valley = cv2.dilate(valley.astype(np.uint8), np.ones((9, 9), np.uint8)).astype(bool)
crevice = darkline & near_valley
valley = (valley | crevice) & inband
valley = remove_small_objects(valley, 40)
# crests: thin bright ridges (where light catches the top of a stem, midrib or berry)
th7 = cv2.morphologyEx(G1, cv2.MORPH_TOPHAT, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9)))
crest = skeletonize(remove_small_objects((th7 > np.percentile(th7[C0:C1], 90)) & inband & ~valley, 12))
# up = everything that isn't valley; slope = the part of it next to a valley, hill = the rest
up = inband & ~valley
dv = cv2.distanceTransform(up.astype(np.uint8), cv2.DIST_L2, 5)
slope = up & (dv <= 4.5)
hill = up & (dv > 4.5)
# dents: thin dark lines inside a shape, away from the valleys (the leaf veins)
dent = skeletonize(darkline & hill & ~near_valley)
dent = remove_small_objects(dent, 6)
cls = np.zeros((*G1.shape, 3), np.uint8)
cls[valley] = (90, 55, 30); cls[slope] = (60, 150, 230); cls[hill] = (120, 220, 255); cls[crest] = (255, 255, 255); cls[dent] = (40, 40, 220)
cv2.imwrite(D + "trace_7_classes.png", cls[C0 - 6:C1 + 6])
np.savez_compressed(D + "trace_7_classes.npz", valley=valley, slope=slope, hill=hill, crest=crest, dent=dent, C0=C0, C1=C1)
print("valley %.0f%% slope %.0f%% hill %.0f%%" % tuple(100 * m[C0:C1].mean() for m in (valley, slope, hill)))

# ---- 8. line-art trace: one clean line per outline, stem edge and vein ----
from skimage.filters import sato, apply_hysteresis_threshold
band8 = Ln[C0:C1].astype(np.float32) / 255
ridge = sato(band8, sigmas=[1.5, 2.5, 3.5], black_ridges=True)
lo, hi = np.percentile(ridge, 78), np.percentile(ridge, 92)
lm = apply_hysteresis_threshold(ridge, lo, hi)
lm = remove_small_objects(lm, 40)
sk = skeletonize(lm)
# trace the skeleton into polylines (walk between end points / junctions), drop short spurs
H8, W8 = sk.shape
nb = [(-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1)]
pts = set(zip(*np.nonzero(sk)))
def neigh(p): return [(p[0] + dy, p[1] + dx) for dy, dx in nb if (p[0] + dy, p[1] + dx) in pts]
deg = {p: len(neigh(p)) for p in pts}
nodes = {p for p, d in deg.items() if d != 2}
seen = set(); paths = []
for n0 in nodes:
    for nx in neigh(n0):
        if (n0, nx) in seen: continue
        path = [n0, nx]; seen.add((n0, nx)); seen.add((nx, n0)); prev, cur = n0, nx
        while cur not in nodes:
            nxt = [q for q in neigh(cur) if q != prev and (cur, q) not in seen]
            if not nxt: break
            q = nxt[0]; seen.add((cur, q)); seen.add((q, cur)); path.append(q); prev, cur = cur, q
        paths.append(path)
# loops with no nodes
rest = pts - {p for pa in paths for p in pa}
while rest:
    p0 = rest.pop(); path = [p0]; cur = p0; prev = None
    while True:
        nxt = [q for q in neigh(cur) if q != prev and q in rest]
        if not nxt: break
        prev, cur = cur, nxt[0]; rest.discard(cur); path.append(cur)
    paths.append(path)
def smooth_path(pa, k=3):
    a = np.array(pa, float)
    if len(a) < 2 * k + 1: return a
    ker = np.ones(2 * k + 1) / (2 * k + 1)
    return np.stack([np.convolve(np.pad(a[:, i], k, mode="edge"), ker, "valid") for i in range(2)], 1)
lines8 = [smooth_path(p)[:, ::-1] for p in paths if len(p) >= 14]   # (x, y)
print("lines", len(lines8))
def svg_lines(polys, fx, w):
    return "".join(f'<polyline points="{" ".join(f"{a:.1f},{b:.1f}" for a, b in (fx(x, y) for x, y in p))}" fill="none" stroke="#3a2306" stroke-width="{w}" stroke-linecap="round" stroke-linejoin="round"/>' for p in polys)
# strip: line art alone, and over the photo
Hh = C1 - C0
open(D + "gold_lines_strip.svg", "w").write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {SW} {Hh}" width="{SW // 2}" height="{Hh // 2}"><rect width="100%" height="100%" fill="#f3e3bd"/>' + svg_lines(lines8, lambda x, y: (x, y), 2.2) + "</svg>")
over = strip_f[C0:C1].copy()
for p in lines8: cv2.polylines(over, [p.astype(np.int32).reshape(-1, 1, 2)], False, (255, 60, 0), 1, cv2.LINE_AA)
cv2.imwrite(D + "trace_8_over_photo.png", over)
np.save(D + "gold_lines.npy", np.array(lines8, dtype=object), allow_pickle=True)
# the line art wrapped back onto the ring
def ring_xy8(x, y): return ring_xy(x, y + C0)
open(D + "gold_lines_ring.svg", "w").write(
    f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {2 * Cc} {2 * Cc}" width="{2 * Cc}" height="{2 * Cc}"><rect width="100%" height="100%" fill="#56657a"/>'
    f'<circle cx="{Cc}" cy="{Cc}" r="{S * (R0 + RI) / 2:.1f}" fill="none" stroke="#f3e3bd" stroke-width="{S * (R0 - RI):.1f}"/>'
    f'<circle cx="{Cc}" cy="{Cc}" r="{S * (R0 - 0.006):.1f}" fill="none" stroke="#3a2306" stroke-width="1.6"/>'
    f'<circle cx="{Cc}" cy="{Cc}" r="{S * (RI + 0.006):.1f}" fill="none" stroke="#3a2306" stroke-width="1.6"/>'
    + svg_lines(lines8, ring_xy8, 1.1) + "</svg>")
