"""MapRinger ring trophies in Blender: four tiers on carved walnut pedestals.
Run from the repo root:
  /Applications/Blender.app/Contents/MacOS/Blender -b -P art/trophies/build.py -- art/trophies/icons.svg art/trophies/renders/<name>.png [samples] [width] [height] [clay] [ring index to frame]"""
import bpy, os, bmesh, math, re, sys
from mathutils import Vector, Matrix

argv = sys.argv[sys.argv.index("--") + 1:]
ICONS, OUT = argv[0], argv[1]
SAMPLES = int(argv[2]) if len(argv) > 2 else 96
W, H = (int(argv[3]), int(argv[4])) if len(argv) > 4 else (1600, 1066)
CLAY = len(argv) > 5 and argv[5] == "clay"
GLB = len(argv) > 5 and argv[5] == "glb"  # export each ring as a .glb into the folder given as <out>
SPRITES = len(argv) > 5 and argv[5] == "sprites"
LITE = len(argv) > 5 and argv[5] == "lite"  # the game's 3D viewer: light, Draco-compressed .glb (rings, and one coin)  # the game's trophy images: <out>/<coin>-<tier>.png, transparent
FOCUS = int(argv[6]) if len(argv) > 6 else None
TAU = 2 * math.pi

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

# ---------------- materials ----------------
def principled(name, color, metallic=0.0, rough=0.3, coat=0.0, transmission=0.0, ior=1.45):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Metallic"].default_value = metallic
    b.inputs["Roughness"].default_value = rough
    b.inputs["Coat Weight"].default_value = coat
    b.inputs["Transmission Weight"].default_value = transmission
    b.inputs["IOR"].default_value = ior
    return m

def srgb(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)

MET = {
    "bronze": principled("bronze", srgb("#c98552"), 1, 0.28),
    "silver": principled("silver", srgb("#f4f0ea"), 1, 0.07),   # warm bright white, not cool grey steel
    "gold": principled("gold", srgb("#f2bf52"), 1, 0.2),
    "plat": principled("plat", srgb("#e8e6e2"), 1, 0.14),
    "rose": principled("rose", srgb(os.environ.get("ROSE", "#f4bcae")), 1, 0.18),       # the special rings: a light, pink rose gold (owner, 2026-12-06: the orange one was too like bronze); ROSE=#hex to try another
}
_FROST = {}
def frosted(m):
    """A satin-frosted twin of a metal (the raised design on a proof coin)."""
    if m.name not in _FROST:
        f = m.copy(); f.name = m.name + "-frost"
        f.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.55
        _FROST[m.name] = f
    return _FROST[m.name]
GEM = principled("gem", (1, 1, 1), 0, 0.0, transmission=1.0, ior=2.42)
CRYSTAL = principled("crystal", (1, 1, 1), 0, 0.0, transmission=1.0, ior=2.42)   # the diamond tier: clear, diamond-bright crystal

def wood():
    m = bpy.data.materials.new("walnut"); m.use_nodes = True
    nt = m.node_tree; N = nt.nodes; L = nt.links
    b = N["Principled BSDF"]
    tc = N.new("ShaderNodeTexCoord"); mp = N.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (0.6, 3.0, 9.0)
    wv = N.new("ShaderNodeTexWave"); wv.wave_type = "RINGS"; wv.rings_direction = "X"
    wv.inputs["Scale"].default_value = 1.6; wv.inputs["Distortion"].default_value = 14; wv.inputs["Detail"].default_value = 6; wv.inputs["Detail Roughness"].default_value = 0.65
    nz = N.new("ShaderNodeTexNoise"); nz.inputs["Scale"].default_value = 12; nz.inputs["Detail"].default_value = 8
    mix = N.new("ShaderNodeMix"); mix.data_type = "FLOAT"; mix.inputs["Factor"].default_value = 0.35
    cr = N.new("ShaderNodeValToRGB")
    cr.color_ramp.elements[0].color = (*srgb("#4a2616"), 1); cr.color_ramp.elements[1].color = (*srgb("#7b4a2e"), 1)
    e = cr.color_ramp.elements.new(0.55); e.color = (*srgb("#5e3220"), 1)
    bump = N.new("ShaderNodeBump"); bump.inputs["Strength"].default_value = 0.08
    L.new(tc.outputs["Object"], mp.inputs["Vector"]); L.new(mp.outputs["Vector"], wv.inputs["Vector"]); L.new(mp.outputs["Vector"], nz.inputs["Vector"])
    L.new(wv.outputs["Fac"], mix.inputs["A"]); L.new(nz.outputs["Fac"], mix.inputs["B"])
    L.new(mix.outputs["Result"], cr.inputs["Fac"]); L.new(cr.outputs["Color"], b.inputs["Base Color"])
    L.new(mix.outputs["Result"], bump.inputs["Height"]); L.new(bump.outputs["Normal"], b.inputs["Normal"])
    b.inputs["Roughness"].default_value = 0.55; b.inputs["Coat Weight"].default_value = 0.35; b.inputs["Coat Roughness"].default_value = 0.2
    return m
WOOD = wood()

def marble():
    m = bpy.data.materials.new("marble"); m.use_nodes = True
    nt = m.node_tree; N = nt.nodes; L = nt.links; b = N["Principled BSDF"]
    tc = N.new("ShaderNodeTexCoord")
    wv = N.new("ShaderNodeTexWave"); wv.wave_type = "BANDS"
    wv.inputs["Scale"].default_value = 0.35; wv.inputs["Distortion"].default_value = 22; wv.inputs["Detail"].default_value = 10; wv.inputs["Detail Roughness"].default_value = 0.62
    cr = N.new("ShaderNodeValToRGB"); r = cr.color_ramp
    r.elements[0].position = 0.0; r.elements[0].color = (*srgb("#f3ede6"), 1)
    r.elements[1].position = 1.0; r.elements[1].color = (*srgb("#f3ede6"), 1)
    for pos, col in ((0.44, "#efe7de"), (0.49, "#9c8b7c"), (0.5, "#6f6055"), (0.51, "#9c8b7c"), (0.56, "#efe7de")): e = r.elements.new(pos); e.color = (*srgb(col), 1)
    L.new(tc.outputs["Object"], wv.inputs["Vector"]); L.new(wv.outputs["Fac"], cr.inputs["Fac"]); L.new(cr.outputs["Color"], b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = 0.07
    return m
MARBLE = marble()
WALL = principled("wall", srgb("#eadfd4"), 0, 0.85)

COLL = [None]
def link(obj, mat):
    obj.data.materials.clear(); obj.data.materials.append(mat); (COLL[0] or bpy.context.collection).objects.link(obj); return obj

# ---------------- geometry helpers ----------------
def mesh_obj(name, verts, faces, mat, smooth=True):
    me = bpy.data.meshes.new(name); me.from_pydata(verts, [], faces); me.update()
    if smooth: me.shade_smooth()
    return link(bpy.data.objects.new(name, me), mat)

def curve_obj(name, polylines, mat, radius, closed=False, res=4):
    cu = bpy.data.curves.new(name, "CURVE"); cu.dimensions = "3D"
    cu.bevel_depth = radius; cu.bevel_resolution = res; cu.use_fill_caps = True
    for pl in polylines:
        sp = cu.splines.new("POLY"); sp.points.add(len(pl) - 1)
        for i, p in enumerate(pl): sp.points[i].co = (*p, 1)
        sp.use_cyclic_u = closed
    return link(bpy.data.objects.new(name, cu), mat)

def sweep_band(name, centre, R, ri, depth, c, mat, steps=256, dents=None, back=False):
    """Rounded-rectangle section swept around the Y axis (ring in the XZ plane). back=True presses the dents
    into the back face too."""
    prof = []
    def arc(cx, cy, a0, a1, n=5):
        for k in range(n + 1):
            a = a0 + (a1 - a0) * k / n; prof.append((cx + c * math.cos(a), cy + c * math.sin(a)))
    h = depth / 2
    def dent(u):
        n, amp, u0, u1 = dents; v = (u - u0) / (u1 - u0)
        return amp * 0.5 * (1 - math.cos(TAU * n * v)) if 0 <= v <= 1 else 0.0
    arc(R - c, -h + c, -math.pi / 2, 0); arc(R - c, h - c, 0, math.pi / 2)
    if dents and back:  # the same grooves on the back face, running from the outer edge in
        for k in range(239, 0, -1):
            u = k / 240; prof.append((ri + c + (R - ri - 2 * c) * u, h - dent(u)))
    arc(ri + c, h - c, math.pi / 2, math.pi); arc(ri + c, -h + c, math.pi, 1.5 * math.pi)
    if dents:  # shallow concentric grooves pressed into the front face, between u0 and u1 of its width
        n, amp, u0, u1 = dents
        for k in range(1, 240):
            u = k / 240; rho = ri + c + (R - ri - 2 * c) * u
            v = (u - u0) / (u1 - u0)
            d = amp * 0.5 * (1 - math.cos(TAU * n * v)) if 0 <= v <= 1 else 0.0
            prof.append((rho, -h + d))
    verts, faces = [], []; n = len(prof)
    for i in range(steps):
        t = TAU * i / steps
        for rho, y in prof: verts.append((centre[0] + rho * math.cos(t), centre[1] + y, centre[2] + rho * math.sin(t)))
    for i in range(steps):
        for j in range(n):
            a, b = i * n + j, i * n + (j + 1) % n; c2, d = ((i + 1) % steps) * n + (j + 1) % n, ((i + 1) % steps) * n + j
            faces.append((a, b, c2, d))
    return mesh_obj(name, verts, faces, mat)

def sphere_mesh(name, r, seg=10, ring=6):
    bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=ring, radius=r)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free(); me.shade_smooth(); return me

def scatter(name, me, mat, mats):
    """One joined object from copies of `me` at the given 4x4 matrices."""
    bm = bmesh.new()
    for M in mats:
        tmp = bmesh.new(); tmp.from_mesh(me); bmesh.ops.transform(tmp, matrix=M, verts=tmp.verts)
        t2 = bpy.data.meshes.new("t"); tmp.to_mesh(t2); tmp.free(); bm.from_mesh(t2); bpy.data.meshes.remove(t2)
    out = bpy.data.meshes.new(name); bm.to_mesh(out); bm.free(); out.shade_smooth()
    return link(bpy.data.objects.new(name, out), mat)

def ring_point(centre, rho, theta, y): return (centre[0] + rho * math.cos(theta), centre[1] + y, centre[2] + rho * math.sin(theta))

def box(name, cx, cy, z0, w, d, h, mat, top_w=None, top_d=None, bevel=0.012):
    tw, td = top_w or w, top_d or d
    v = [(cx - w / 2, cy - d / 2, z0), (cx + w / 2, cy - d / 2, z0), (cx + w / 2, cy + d / 2, z0), (cx - w / 2, cy + d / 2, z0),
         (cx - tw / 2, cy - td / 2, z0 + h), (cx + tw / 2, cy - td / 2, z0 + h), (cx + tw / 2, cy + td / 2, z0 + h), (cx - tw / 2, cy + td / 2, z0 + h)]
    f = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    o = mesh_obj(name, v, f, mat, smooth=False)
    m = o.modifiers.new("bevel", "BEVEL"); m.width = bevel; m.segments = 3; m.harden_normals = True
    o.data.set_sharp_from_angle(angle=math.radians(40))
    return o

# ---------------- icons (from the game's SVG icon symbols) ----------------
def parse_icon(name):
    src = open(ICONS).read()
    m = re.search(rf'<symbol id="ic-{name}"[^>]*>(.*?)</symbol>', src, re.S); body = m.group(1)
    lines = []
    def circle(cx, cy, rx, ry, n=48): return [(cx + rx * math.cos(TAU * i / n), cy + ry * math.sin(TAU * i / n)) for i in range(n + 1)]
    gst = [{"fill": "", "stroke-width": "5"}]   # fill and stroke-width set on enclosing <g> elements are inherited
    for close, tag, attrs in re.findall(r"<(/?)(g|rect|circle|ellipse|path)\b([^>]*)>", body):
        if tag == "g":
            if close: gst.pop() if len(gst) > 1 else None
            else:
                ga = dict(re.findall(r'([\w-]+)="([^"]*)"', attrs))
                gst.append({k: ga.get(k, gst[-1][k]) for k in gst[-1]})
            continue
        if close: continue
        a = dict(re.findall(r'([\w-]+)="([^"]*)"', attrs))
        filled = a.get("fill", gst[-1]["fill"]) == "currentColor"
        sw = float(a.get("stroke-width", gst[-1]["stroke-width"]))   # how wide the double line is
        add = lambda pl: lines.append((pl, filled, sw))
        if tag == "circle": add(circle(float(a["cx"]), float(a["cy"]), float(a["r"]), float(a["r"])))
        elif tag == "ellipse": add(circle(float(a["cx"]), float(a["cy"]), float(a["rx"]), float(a["ry"])))
        elif tag == "rect":
            x, y, w, h = (float(a[k]) for k in ("x", "y", "width", "height"))
            r = min(float(a.get("rx", a.get("ry", 0)) or 0), w / 2, h / 2)
            if r <= 0: add([(x, y), (x + w, y), (x + w, y + h), (x, y + h), (x, y)])
            else:                       # rounded corners
                pl = []
                for cx, cy, a0 in ((x + w - r, y + r, -90), (x + w - r, y + h - r, 0), (x + r, y + h - r, 90), (x + r, y + r, 180)):
                    for k in range(9):
                        an = math.radians(a0 + 90 * k / 8); pl.append((cx + r * math.cos(an), cy + r * math.sin(an)))
                add(pl + [pl[0]])
        else:
            toks = re.findall(r"[MLHVCZ]|-?\d*\.?\d+", a["d"]); i = 0; cur = None; pl = []; cmd = None; start = None
            while i < len(toks):
                t = toks[i]
                if t in "MLHVCZ": cmd = t; i += 1
                if cmd == "Z":
                    if pl and start: pl.append(start)
                    continue
                if cmd == "M":
                    if len(pl) > 1: add(pl)
                    cur = (float(toks[i]), float(toks[i + 1])); i += 2; pl = [cur]; start = cur; cmd = "L"
                elif cmd == "L": cur = (float(toks[i]), float(toks[i + 1])); i += 2; pl.append(cur)
                elif cmd == "H": cur = (float(toks[i]), cur[1]); i += 1; pl.append(cur)
                elif cmd == "V": cur = (cur[0], float(toks[i])); i += 1; pl.append(cur)
                elif cmd == "C":
                    p1 = (float(toks[i]), float(toks[i + 1])); p2 = (float(toks[i + 2]), float(toks[i + 3])); p3 = (float(toks[i + 4]), float(toks[i + 5])); i += 6
                    for k in range(1, 13):
                        u = k / 12; pl.append(tuple((1 - u) ** 3 * cur[j] + 3 * (1 - u) ** 2 * u * p1[j] + 3 * (1 - u) * u * u * p2[j] + u ** 3 * p3[j] for j in range(2)))
                    cur = p3
            if len(pl) > 1: add(pl)
    return lines

_WORDMARK = None
def wordmark_field(x, z, width):
    """0..1 coverage of the MapRinger wordmark (wordmark_mask.png, rendered from index.html's lockup) at coin
    points (x, z), the wordmark centred and `width` wide."""
    import numpy as np
    global _WORDMARK
    if _WORDMARK is None:
        im = bpy.data.images.load(os.path.join(os.path.dirname(os.path.abspath(__file__)), "wordmark_mask.png"))
        w, h = im.size; px = np.array(im.pixels[:], dtype=np.float32).reshape(h, w, 4)[::-1, :, 0]   # top row first
        ys, xs = np.nonzero(px > 0.5); px = px[ys.min():ys.max() + 1, xs.min():xs.max() + 1]          # crop to the ink
        _WORDMARK = px
    m = _WORDMARK; mh, mw = m.shape; height = width * mh / mw
    u = (x / width + 0.5) * (mw - 1); v = (0.5 - z / height) * (mh - 1)
    ok = (u >= 0) & (u <= mw - 1) & (v >= 0) & (v <= mh - 1)
    u0 = np.clip(np.floor(u).astype(int), 0, mw - 2); v0 = np.clip(np.floor(v).astype(int), 0, mh - 2)
    fu, fv = np.clip(u - u0, 0, 1), np.clip(v - v0, 0, 1)
    val = (m[v0, u0] * (1 - fu) * (1 - fv) + m[v0, u0 + 1] * fu * (1 - fv) + m[v0 + 1, u0] * (1 - fu) * fv + m[v0 + 1, u0 + 1] * fu * fv)
    return np.where(ok, np.clip((val - 0.2) / 0.6, 0, 1), 0.0)

def medallion(name, centre, tilt, r, metal, icon, style="gold"):
    """A struck coin: rounded raised rim, gently domed field, and the icon engraved as line art (double lines, hatching)."""
    import numpy as np
    rf = r * 0.9                        # the field inside the rim
    try: lines = parse_icon(icon + "-coin")       # a coin-only version of the icon, when there is one
    except AttributeError: lines = parse_icon(icon)
    ext = max(math.hypot(x - 100, y - 100) for pl, _, _ in lines for x, y in pl)
    s_ = rf * 0.54 / ext                # the achievement's icon, in the reserved centre inside the motif ring
    shapes = []
    for pl, filled, sw in lines:
        pts = np.array([((x - 100) * s_, -(y - 100) * s_) for x, y in pl])
        shapes.append((pts, filled, np.linalg.norm(pts[0] - pts[-1]) < 1e-6 and len(pts) > 3, sw))
    # engraved line art, one layer, no stacked relief: every stroke drawn as a double line (its two edges),
    # filled shapes as a hairline outline with dense hatching, the open areas inside closed outlines with
    # light hatching, so the texture comes from lines, not from height
    area = lambda q: 0.5 * abs(np.dot(q[:-1, 0], q[1:, 1]) - np.dot(q[1:, 0], q[:-1, 1]))
    perim = lambda q: np.linalg.norm(np.diff(q, axis=0), axis=1).sum()
    strokes = [(q, sw) for q, f, c_, sw in shapes if not (f and c_)]   # drawn with a pen: double-lined
    fills = [q for q, f, c_, _ in shapes if f and c_]               # filled: outline + hatching
    opens = [q for q, f, c_, _ in shapes if c_ and not f]           # closed outlines: light hatching inside (even-odd)
    nr, ns = (300, 760) if LITE else (560, 1300)   # dense in the centre, fine enough for hairlines
    rz = rf * 0.6                                  # the icon's polished centre disc
    n_in = int(nr * 0.7)
    rr_ = np.concatenate([[0.0], np.linspace(rz / n_in, rz, n_in), np.linspace(rz, r, nr - n_in + 1)[1:]])
    nr = len(rr_) - 1
    th = np.linspace(0, TAU, ns, endpoint=False)
    X = np.concatenate([[0.0], (rr_[1:, None] * np.cos(th)[None, :]).ravel()])
    Z = np.concatenate([[0.0], (rr_[1:, None] * np.sin(th)[None, :]).ravel()])
    P = np.stack([X, Z], 1); Rr = np.hypot(X, Z)
    def seg_dist(P, A, B):
        d = np.full(len(P), 1e9)
        for a_, b_ in zip(A, B):
            ab = b_ - a_; L = ab @ ab
            t = np.clip(((P - a_) @ ab) / L, 0, 1) if L > 0 else np.zeros(len(P))
            d = np.minimum(d, np.hypot(*(P - (a_ + t[:, None] * ab)).T))
        return d
    def inside(P, poly):
        x, y = P[:, 0], P[:, 1]; res = np.zeros(len(P), bool)
        for (x1, y1), (x2, y2) in zip(poly[:-1], poly[1:]):
            c_ = ((y1 > y) != (y2 > y)) & (x < (x2 - x1) * (y - y1) / ((y2 - y1) + 1e-12) + x1); res ^= c_
        return res
    sm = lambda e0, e1, v: np.clip((v - e0) / (e1 - e0), 0, 1) ** 2 * (3 - 2 * np.clip((v - e0) / (e1 - e0), 0, 1))
    W = lambda sw: 0.52 * sw * s_       # half a stroke's width (stroke-width 5 = the original 2.6): its two edges sit here
    hair = 0.00105 if LITE else 0.0008  # half a hairline's width
    edge = 0.0004                       # a hairline's wall
    line_h = 0.0034                     # every line the same low height
    near = Rr < rz
    Pn = P[near]
    line = lambda dist, half: 1 - sm(half, half + edge, dist)   # a crisp hairline band around dist = 0
    art = np.zeros(len(Pn))
    # strokes: their two edges, the union of overlapping strokes outlined once (each stroke its own width)
    ds = np.full(len(Pn), 1e9)                                  # distance outside the strokes' union
    for q, sw in strokes: ds = np.minimum(ds, seg_dist(Pn, q[:-1], q[1:]) - W(sw))
    art = np.maximum(art, line(np.abs(ds), hair))
    clear = sm(hair * 2, hair * 3.5, ds)                        # hatching keeps a gap from the strokes
    def hatch(angle, spacing, half):
        u = Pn[:, 0] * math.cos(angle) + Pn[:, 1] * math.sin(angle)
        return line(np.abs((u / spacing) % 1.0 - 0.5) * spacing, half)
    light_sp, dense_sp = (0.0034, 0.0021) if LITE else (0.003, 0.0017)
    # light hatching inside closed outlines (even-odd, so a hole or a globe inside a cover stays polished)
    par = np.zeros(len(Pn), int)
    for q in opens: par += inside(Pn, q)
    infill = np.zeros(len(Pn), int)
    fill_edge = np.full(len(Pn), 1e9)
    for q in fills:
        inr = 2 * area(q) / max(perim(q), 1e-9)
        ins = inside(Pn, q); de = seg_dist(Pn, q[:-1], q[1:])
        if inr < dense_sp * 2.6:                                  # too small to hatch: one low flat dot
            art = np.maximum(art, np.where(ins, 1.0, line(de, hair)))
            continue
        infill += ins; fill_edge = np.minimum(fill_edge, de)
    art = np.maximum(art, line(fill_edge, hair))                  # the filled shapes' hairline outlines
    fclear = sm(hair * 2.2, hair * 3.5, fill_edge)
    lt = hatch(math.pi / 4, light_sp, hair * 0.8) * ((par % 2) == 1) * (infill == 0) * clear * fclear
    dn1 = hatch(-math.pi / 4, dense_sp, hair * 0.8) * (infill >= 1)
    dn2 = hatch(math.pi / 4, dense_sp, hair * 0.8) * (infill >= 2)  # nested fills cross-hatched: darker
    art = np.maximum(art, np.maximum(lt, np.maximum(dn1, dn2) * fclear * (clear if strokes else 1.0)))
    relief = np.zeros(len(P)); relief[near] = line_h * art
    dome = 0.004 * (1 - np.clip(Rr / rf, 0, 1) ** 2)
    u = np.clip((Rr - rf) / (r - rf), 0, 1)
    rim = np.where(Rr > rf * 0.985, 0.0075 * np.sin(np.pi * np.clip((Rr - rf * 0.985) / (r - rf * 0.985), 0, 1)) ** 0.5, 0)
    # concentric turned ripples over every bare part of the field, centre to rim, like the bronze ring's face;
    # the icon sits on a mirror-polished disc, so its fine lines read clearly
    g1 = rf * 0.885; period = 0.0042; gamp = 0.0013   # turned grooves: deep enough to read at a glance
    turned = -gamp * 0.5 * (1 - np.cos(TAU * Rr / period)) * sm(rz, rz + 0.006, Rr)   # the icon's disc stays mirror-polished
    turned *= np.clip((g1 - Rr) / 0.002, 0, 1)
    front = 0.01 + dome + relief + rim + turned   # height towards the viewer
    # mesh: front surface, back surface, joined at the edge
    M = Matrix.Translation(centre) @ Matrix.Rotation(-tilt, 4, "X")
    nv = len(P); verts = []
    for i in range(nv): verts.append(tuple(M @ Vector((X[i], -front[i], Z[i]))))
    # the back: the MapRinger wordmark (the landing artwork's lockup), raised and frosted, on the same ripples
    logo = wordmark_field(-X, Z, rf * 1.5)          # -X: it reads the right way round seen from behind
    back_turned = np.where((Rr < g1) & (logo < 1e-3), -gamp * 0.5 * (1 - np.cos(TAU * Rr / period)), 0.0) * np.clip((g1 - Rr) / 0.002, 0, 1)
    back = 0.008 + dome + rim + back_turned + 0.0075 * logo
    for i in range(nv): verts.append(tuple(M @ Vector((X[i], back[i], Z[i]))))
    faces = []
    idx = lambda ring, k: 0 if ring == 0 else 1 + (ring - 1) * ns + (k % ns)
    for off, flip in ((0, False), (nv, True)):
        for k in range(ns):
            f = (off + idx(0, 0), off + idx(1, k), off + idx(1, k + 1)); faces.append(f[::-1] if flip else f)
        for ring in range(1, nr):
            for k in range(ns):
                f = (off + idx(ring, k), off + idx(ring + 1, k), off + idx(ring + 1, k + 1), off + idx(ring, k + 1)); faces.append(f[::-1] if flip else f)
    for k in range(ns):
        a_, b_ = idx(nr, k), idx(nr, k + 1); faces.append((a_, nv + a_, nv + b_, b_))
    # the device frosted, the field mirror-polished; the diamond tier's coin is platinum with the device in
    # frosted crystal (a clear coin showed the back's wordmark through it, mirrored)
    o = mesh_obj(name, verts, faces, MET["plat"] if metal is CRYSTAL else metal)
    o.data.materials.append(frosted(metal))
    raised = np.concatenate([relief > line_h * 0.5, logo > 0.5])
    for f in o.data.polygons:
        if raised[list(f.vertices)].mean() > 0.5: f.material_index = 1
    field_y = lambda rad: -(0.01 + 0.004 * (1 - min(1, rad / rf) ** 2))
    def at(rad, phi, lift=0.0): return M @ Vector((rad * math.cos(phi), field_y(rad) - lift, rad * math.sin(phi)))
    # denticles inside the rim, and a hairline ring inside them
    grain = sphere_mesh("dent", 1.0, 8, 6); dm = []
    for k in range(110):
        phi = TAU * k / 110; tt = Vector((-math.sin(phi), 0, math.cos(phi)))
        dm.append(frame(at(rf * 0.955, phi), tt, (0, -1, 0)) @ Matrix.Diagonal((0.0026, 0.0055, 0.0024, 1)))
    scatter(name + "-denticles", grain, metal, dm)
    curve_obj(name + "-hairline", [[tuple(at(rf * 0.905, TAU * i / 160)) for i in range(161)]], metal, 0.0009)
    rt = rf * 0.86                      # the decorative border ring, set well out from the device
    def at_xy(x, z, lift=0.0): return M @ Vector((x, field_y(math.hypot(x, z)) - lift, z))
    def coin_plate(outline, cx_, cz_, depth=0.0016):
        cu = bpy.data.curves.new(name + "-pl", "CURVE"); cu.dimensions = "2D"
        sp = cu.splines.new("POLY"); sp.points.add(len(outline) - 1)
        for i, (x, z) in enumerate(outline): sp.points[i].co = (x, z, 0, 1)
        sp.use_cyclic_u = True; cu.extrude = depth / 2; cu.bevel_depth = 0.0005; cu.fill_mode = "BOTH"
        o = link(bpy.data.objects.new(name + "-pl", cu), metal)
        o.matrix_world = Matrix(((1, 0, 0), (0, 0, -1), (0, 1, 0))).to_4x4() if False else Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
        o.matrix_world.translation = at_xy(cx_, cz_, depth / 2)
    def star4(cx_, cz_, size, p=0.6, depth=0.0016):
        pts = []
        for i in range(48):
            a_ = TAU * i / 48; ca, sa = math.cos(a_), math.sin(a_); rr = 1 / (abs(ca) ** p + abs(sa) ** p) ** (1 / p)
            pts.append((size * rr * ca, size * rr * sa))
        coin_plate(pts, cx_, cz_)
    small_leaf = leaf_mesh(0.024, 0.0105, nu=14, nv=6, cup=0.0016, bend=0.0, veins=False)
    def quatrefoil(cx_, cz_, size):
        q = []
        for i in range(4):
            a_ = TAU * i / 4 + math.pi / 4; d = Vector((math.cos(a_), 0, math.sin(a_)))
            q.append(frame(at_xy(cx_, cz_, 0.0008), d, (0, -1, 0)) @ Matrix.Scale(size / 0.024, 4))
        scatter(name + "-quat", small_leaf, metal, q)
        scatter(name + "-quatc", sphere_mesh("qc", 0.0022), metal, [Matrix.Translation(at_xy(cx_, cz_, 0.0016))])
    def wire(pts2d, rad=0.0011, lift=0.0006):
        curve_obj(name + "-w", [[tuple(at_xy(x, z, lift)) for x, z in pts2d]], metal, rad)
    rd = rf * 0.69                      # the inner frame round the reserved centre
    rd2 = rf * 0.825                    # the outer frame, a finer running border
    def tang(phi, sg=1): return Vector((-math.sin(phi), 0, math.cos(phi))) * sg
    def radial(phi): return Vector((math.cos(phi), 0, math.sin(phi)))
    def flame_outline(L, W, curl=0.3):
        """A little flame pointing along +u: a round base, a tapering tip with a slight curl."""
        right, left = [], []
        for k in range(25):
            s0 = k / 24; u = -W + (L + W) * s0
            w = W * math.sqrt(max(0.0, 1 - ((0.25 - s0) / 0.25) ** 2)) if s0 < 0.25 else W * ((1 - s0) / 0.75) ** 1.3
            b = curl * W * math.sin(math.pi * s0) * s0
            right.append((u, b + w)); left.append((u, b - w))
        return right + left[::-1][1:-1]
    def flame_plate(phi, rr, L, W, lean=0.0, depth=0.0026, curl=0.3):
        a_ = phi + lean; ca, sa = math.cos(a_), math.sin(a_)
        coin_plate([(u * ca - v * sa, u * sa + v * ca) for u, v in flame_outline(L, W, curl)], rr * math.cos(phi), rr * math.sin(phi), depth)
    if style == "flames":    # a ring of little flames licking outwards, and a chain of tiny leaning flames
        for k in range(18):
            phi = math.pi / 2 + TAU * k / 18
            big = k % 2 == 0
            flame_plate(phi, rd - 0.006, 0.019 if big else 0.014, 0.0068 if big else 0.0052, 0.0, 0.0032, 0.4 if big else -0.4)
        for k in range(32):
            flame_plate(TAU * k / 32, rd2 - 0.003, 0.0105, 0.0038, 0.7, 0.0022, 0.3)
    elif style == "wheat":   # a wheat wreath: two full ears rising up both sides, meeting at the top
        grain = sphere_mesh("wheat", 1.0, 12, 8); gm = []
        G = (0.0072, 0.0033, 0.0028)
        for sg in (1, -1):
            curve_obj(name + "-stalk", [[tuple(at(rd, -math.pi / 2 + sg * math.radians(6 + 160 * u / 40), 0.0008)) for u in range(41)]], metal, 0.0014)
            for j in range(17):
                phi = -math.pi / 2 + sg * math.radians(14 + 9.0 * j)
                for side in (1, -1):    # grains in chevron pairs, leaning towards the top
                    d = (tang(phi, sg) * math.cos(0.6) + radial(phi) * math.sin(0.6) * side).normalized()
                    gm.append(frame(at(rd, phi, 0.0016) + Vector(d) * 0.0052, d, (0, -1, 0)) @ Matrix.Diagonal((*G, 1)))
            tip = -math.pi / 2 + sg * math.radians(14 + 9.0 * 17)
            gm.append(frame(at(rd, tip, 0.0016) + tang(tip, sg) * 0.005, tang(tip, sg), (0, -1, 0)) @ Matrix.Diagonal((*G, 1)))
        scatter(name + "-wheat", grain, metal, gm)
        quatrefoil(0, -rd, 0.010)                      # a small knot where the stalks cross at the foot
        # outer frame: a running chain of wheat grains, all leaning the same way round
        km = []
        for k in range(64):
            phi = TAU * k / 64; d = (tang(phi) * math.cos(0.5) + radial(phi) * math.sin(0.5)).normalized()
            km.append(frame(at(rd2, phi, 0.0012), d, (0, -1, 0)) @ Matrix.Diagonal((0.0042, 0.0018, 0.0016, 1)))
        scatter(name + "-grains", grain, metal, km)
    elif style == "stars":   # a string of stars: a fine cord all the way round, threaded with stars
        curve_obj(name + "-cord", [[tuple(at(rd, TAU * i / 240, 0.0006)) for i in range(241)]], metal, 0.0011)
        for k in range(16):
            phi = math.pi / 2 + TAU * k / 16
            star4(rd * math.cos(phi), rd * math.sin(phi), 0.0115 if k % 2 == 0 else 0.0078, 0.6, 0.0026)
        # outer frame: a beaded cord, a tiny star every fourth bead
        bl = []
        for k in range(72):
            phi = math.pi / 2 + TAU * k / 72
            if k % 6 == 0: star4(rd2 * math.cos(phi), rd2 * math.sin(phi), 0.0052, 0.6, 0.0018)
            else: bl.append(Matrix.Translation(at(rd2, phi, 0.0008)))
        scatter(name + "-beads2", sphere_mesh("sb2", 0.0015), metal, bl)
    elif style == "gems":    # a string of diamonds: rhombi pointing outwards on a beaded cord
        curve_obj(name + "-cord", [[tuple(at(rd, TAU * i / 240, 0.0006)) for i in range(241)]], metal, 0.001)
        for k in range(16):
            phi = math.pi / 2 + TAU * k / 16; L = 0.0125 if k % 2 == 0 else 0.0085; W = L * 0.55
            cx_, cz_ = rd * math.cos(phi), rd * math.sin(phi); ca, sa = math.cos(phi), math.sin(phi)
            coin_plate([(u * ca - v * sa, u * sa + v * ca) for u, v in ((L, 0), (0, W), (-L, 0), (0, -W))], cx_, cz_, 0.003)
        scatter(name + "-beads", sphere_mesh("db", 0.0019), metal,
                [Matrix.Translation(at(rd, math.pi / 2 + TAU * (k + 0.5) / 16, 0.001)) for k in range(16)])
        # outer frame: fine beads alternating with small diamonds
        bl = []
        for k in range(48):
            phi = math.pi / 2 + TAU * k / 48
            if k % 2 == 0:
                L, W = 0.0048, 0.0028; ca, sa = math.cos(phi), math.sin(phi)
                coin_plate([(u * ca - v * sa, u * sa + v * ca) for u, v in ((L, 0), (0, W), (-L, 0), (0, -W))], rd2 * ca, rd2 * sa, 0.002)
            else: bl.append(Matrix.Translation(at(rd2, phi, 0.0008)))
        scatter(name + "-beads2", sphere_mesh("db2", 0.0014), metal, bl)
    else:                    # "laurel": a laurel vine, leaves in pairs with berries, up both sides to the top
        lf = small_leaf; lm = []; bm = []
        for sg in (1, -1):
            for j in range(13):
                phi = -math.pi / 2 + sg * math.radians(12 + 12 * j)
                for side in (1, -1):
                    d = (tang(phi, sg) * math.cos(0.55) + radial(phi) * math.sin(0.55) * side).normalized()
                    lm.append(frame(at(rd + side * 0.0022, phi, 0.001), d, (0, -1, 0)) @ Matrix.Scale(1.05, 4))
                if j % 2 == 1:                          # a berry tucked between the leaf pairs
                    bm.append(Matrix.Translation(at(rd + (0.0105 if j % 4 == 1 else -0.0105), phi + sg * math.radians(5), 0.0018)))
            curve_obj(name + "-vine", [[tuple(at(rd, -math.pi / 2 + sg * math.radians(6 + 160 * u / 40), 0.0008)) for u in range(41)]], metal, 0.0014)
        scatter(name + "-laurel", lf, metal, lm)
        scatter(name + "-berries", sphere_mesh("gb", 0.0026), metal, bm)
        quatrefoil(0, -rd, 0.010)
        # outer frame: a running chain of small leaves, all leaning the same way round
        cm = [frame(at(rd2, TAU * k / 56, 0.001), (tang(TAU * k / 56) * math.cos(0.35) + radial(TAU * k / 56) * math.sin(0.35)).normalized(), (0, -1, 0)) @ Matrix.Scale(0.62, 4) for k in range(56)]
        scatter(name + "-leafchain", lf, metal, cm)

# ---------------- leaves ----------------
def leaf_mesh(L=0.16, Wd=0.06, nu=28, nv=12, cup=0.012, bend=0.02, veins=False):
    verts, faces = [], []
    for i in range(nu + 1):
        u = i / nu; w = Wd / 2 * math.sin(math.pi * u) ** 0.75 * (1 - 0.25 * u)
        for j in range(nv + 1):
            v = -1 + 2 * j / nv
            z = cup * (1 - v * v) * math.sin(math.pi * u) + bend * u * u
            if veins:
                z += 0.0028 * math.exp(-(v / 0.09) ** 2) * math.sin(math.pi * u) ** 0.5  # raised midrib
                ph = u * 7.5 - abs(v) * 1.8
                if abs(v) > 0.12: z -= 0.0017 * math.exp(-((ph - round(ph)) / 0.13) ** 2) * math.sin(math.pi * u)
            else:
                z -= 0.004 * math.exp(-(v / 0.18) ** 2) * math.sin(math.pi * u)
            verts.append((u * L, v * w, z))
    for i in range(nu):
        for j in range(nv):
            a_ = i * (nv + 1) + j; faces.append((a_, a_ + nv + 1, a_ + nv + 2, a_ + 1))
    me = bpy.data.meshes.new("leaf"); me.from_pydata(verts, [], faces); me.update()
    bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.solidify(bm, geom=bm.faces[:], thickness=0.005); bm.to_mesh(me); bm.free(); me.shade_smooth()
    return me

def frame(pos, d, n):
    d = Vector(d).normalized(); n = Vector(n).normalized(); y = n.cross(d)
    M = Matrix((d, y, n)).transposed().to_4x4(); M.translation = pos; return M

# ---------------- coins ----------------
# each achievement has one coin design (its icon and its frame); every tier strikes the same coin in its own metal
COIN_FRAME = {"rings": "wheat", "passport": "laurel", "explorer": "stars", "bullseye": "gems", "streak": "flames", "perfect": "laurel",
              "border": "stars", "island": "wheat", "hemis": "stars", "ghost": "gems", "edge": "gems"}
COIN_ICON = os.environ.get("COIN", "passport")      # which achievement's coin the rings carry in this build

# ---------------- the four rings ----------------
RR = 0.8  # ring outer radius

def torus(name, c, rho, tube, y, mat, steps=240):
    return curve_obj(name, [[ring_point(c, rho, TAU * i / steps, y) for i in range(steps + 1)]], mat, tube)

def ring_bronze(c):
    """A plain wide band with a row of millgrain (fine, tightly packed oval grains) along each edge."""
    M = MET["bronze"]
    ri = RR * 0.76
    sweep_band("bronze-band", c, RR, ri, 0.11, 0.028, M, dents=(6, 0.003, 0.22, 0.78), back=True)
    millgrain(c, ri, M, "bronze")

def millgrain(c, ri, M, name):
    """The bronze band's dressing, front and back: a row of millgrain by each edge, a fine groove beside it."""
    grain = sphere_mesh("grain", 1.0, 10, 8); mats = []
    for face in (-1, 1):                        # front and back are dressed the same
        for rho, n in ((RR - 0.027, 290), (ri + 0.027, 240)):
            for k in range(n):
                t = TAU * k / n
                tt = Vector((-math.sin(t), 0, math.cos(t)))
                mats.append(frame(Vector(ring_point(c, rho, t, 0.056 * face)), tt, (0, face, 0)) @ Matrix.Diagonal((0.0072, 0.014, 0.0078, 1)))
        # a fine groove beside each row, like a jeweller's millgrain border
        for rho in (RR - 0.046, ri + 0.046):
            torus(name + "-groove", c, rho, 0.003, 0.054 * face, M)
    scatter(name + "-millgrain", grain, M, mats)

def ring_special(c):
    """The special (one-off) rings: the bronze band in rose gold, but the faces' concentric grooves become
    an intertwined guilloche (braids of two wavy grooves, passing over and under each other), and the outer
    wall has the gold ring's wiggly engraving."""
    import numpy as np
    M = MET["rose"]; ri = RR * 0.76; depth, cc = 0.11, 0.028; h = depth / 2; R = RR
    nf, nw, nt = (110, 22, 900) if LITE else (240, 48, 1800)
    prof = []                                   # (rho, y, kind, a): kind 1 front face, 2 back face (a = u), 3 outer wall (a = y)
    def arc(cx, cy, a0, a1, n=6):
        for k in range(n + 1):
            a = a0 + (a1 - a0) * k / n; prof.append((cx + cc * math.cos(a), cy + cc * math.sin(a), 0, 0.0))
    arc(R - cc, -h + cc, -math.pi / 2, 0)
    for k in range(1, nw): y = -h + cc + (2 * h - 2 * cc) * k / nw; prof.append((R, y, 3, y))
    arc(R - cc, h - cc, 0, math.pi / 2)
    for k in range(nf - 1, 0, -1): u = k / nf; prof.append((ri + cc + (R - ri - 2 * cc) * u, h, 2, u))
    arc(ri + cc, h - cc, math.pi / 2, math.pi); arc(ri + cc, -h + cc, math.pi, 1.5 * math.pi)
    for k in range(1, nf): u = k / nf; prof.append((ri + cc + (R - ri - 2 * cc) * u, -h, 1, u))
    rho0 = np.array([p_[0] for p_ in prof]); y0 = np.array([p_[1] for p_ in prof])
    kind = np.array([p_[2] for p_ in prof]); a = np.array([p_[3] for p_ in prof])
    t = np.linspace(0, TAU, nt, endpoint=False)[:, None]
    # the faces: braids of two strands, between the millgrain borders
    u0, u1 = 0.22, 0.78; v = (a - u0) / (u1 - u0); face = (kind == 1) | (kind == 2)
    NB, K = 4, 40                               # braids across the face, crossings round the ring (per strand pair)
    A = 0.42 / NB; GWv = 0.13 / NB; GD = 0.0024
    Wz = (u1 - u0) * (R - ri - 2 * cc)
    cut = np.zeros((nt, len(prof)))
    for k in range(NB):
        vk = (k + 0.5) / NB; ph_k = k * math.pi / 2
        dd = []
        for ph in (0.0, math.pi):
            cen = vk + A * np.sin(K * t + ph + ph_k)
            sl = A * K * np.cos(K * t + ph + ph_k) * Wz / rho0[None, :]
            dd.append(np.abs(v[None, :] - cen) / np.sqrt(1 + sl * sl))
        over0 = np.cos(K * t + ph_k) > 0       # which strand passes over at each crossing, alternating
        g = [GD * np.clip(1 - (d / GWv) ** 2, 0, None) for d in dd]
        gap = lambda d: np.clip((d - GWv * 1.3) / (GWv * 1.2), 0, 1)   # the strand underneath breaks off
        cut = np.maximum(cut, np.where(over0, np.maximum(g[0], g[1] * gap(dd[0])), np.maximum(g[1], g[0] * gap(dd[1]))))
    for e in (0.0, 1.0):                        # a fine line framing the braids
        cut = np.maximum(cut, GD * 0.8 * np.clip(1 - (np.abs(v[None, :] - e) / (GWv * 0.6)) ** 2, 0, None))
    cut *= face[None, :] * ((v >= -0.05) & (v <= 1.05))[None, :]
    # the outer wall: the gold ring's two interlaced waves between a fine line by each edge
    hs = h - cc; KW = 64; AW = 0.55 * hs; GWw = 0.0032; GDw = 0.0018
    wcut = np.zeros((nt, len(prof)))
    for ph in (0.0, math.pi):
        cen = AW * np.sin(KW * t + ph); sl = AW * KW * np.cos(KW * t + ph) / R
        dd = np.abs(y0[None, :] - cen) / np.sqrt(1 + sl * sl)
        wcut = np.maximum(wcut, GDw * np.clip(1 - (dd / GWw) ** 2, 0, None))
    for e in (0.9 * hs, -0.9 * hs):
        wcut = np.maximum(wcut, GDw * 0.7 * np.clip(1 - (np.abs(y0[None, :] - e) / 0.0018) ** 2, 0, None))
    wcut *= (kind == 3)[None, :]
    rho = rho0[None, :] - wcut + 0 * t
    y = y0[None, :] + np.where(kind == 1, 1, np.where(kind == 2, -1, 0))[None, :] * cut   # pressed into the face
    ct, st = np.cos(t), np.sin(t)
    V = np.stack([c[0] + rho * ct, c[1] + y + 0 * ct, c[2] + rho * st], -1).reshape(-1, 3)
    n = len(prof); ii = np.arange(nt)[:, None]; jj = np.arange(n)[None, :]
    A_ = ii * n + jj; B_ = ii * n + (jj + 1) % n; C_ = ((ii + 1) % nt) * n + (jj + 1) % n; D_ = ((ii + 1) % nt) * n + jj
    F = np.stack([A_, B_, C_, D_], -1).reshape(-1, 4)
    mesh_obj("special-band", [tuple(p_) for p_ in V.tolist()], [tuple(f) for f in F.tolist()], M)
    millgrain(c, ri, M, "special")

def ring_silver(c):
    """Square/rectangular poles twisted together round the ring, built from the live tuner's numbers
    (silver_tuner.html -> art/trophies/silver_params.json); the same maths as the tuner, so what you tune is what
    gets modelled. Layouts: a tight 2x2 block, or N poles set round the bar's axis (each spun by poleSpin)."""
    import json
    P = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "silver_params.json")))
    w_, h_, rr = P["width"], P["height"], P["corner"]
    rr = max(0.0002, min(rr, w_ / 2 - 1e-5, h_ / 2 - 1e-5))
    pc = 7                                            # points per rounded corner
    prof = []
    for x0, y0, a0 in ((w_ / 2 - rr, h_ / 2 - rr, 0), (-w_ / 2 + rr, h_ / 2 - rr, 90), (-w_ / 2 + rr, -h_ / 2 + rr, 180), (w_ / 2 - rr, -h_ / 2 + rr, 270)):
        for j in range(pc):
            a = math.radians(a0 + 90 * j / (pc - 1)); prof.append((x0 + rr * math.cos(a), y0 + rr * math.sin(a)))
    if P["layout"] == "block":
        ox, oy = w_ / 2 + P["gap"] / 2, h_ / 2 + P["gap"] / 2
        places = [(ox, oy, 0), (-ox, oy, 0), (-ox, -oy, 0), (ox, -oy, 0)]
    else:
        places = [(P["radial"] * math.cos(TAU * i / P["N"]), P["radial"] * math.sin(TAU * i / P["N"]),
                   TAU * i / P["N"] + math.radians(P["poleSpin"])) for i in range(P["N"])]
    S = len(places); square = abs(w_ - h_) < 1e-6
    step = (4 if square else 2) if P["layout"] == "block" else S
    turns = round(P["turns"] * step) / step
    sstep = 4 if square else 2
    selft = round(P["selfTurns"] * sstep) / sstep
    allp = [(cx + x * math.cos(a) - y * math.sin(a), cy + x * math.sin(a) + y * math.cos(a)) for cx, cy, a in places for x, y in prof]
    hmax = max(max(x * math.cos(math.radians(i)) + y * math.sin(math.radians(i)) for x, y in allp) for i in range(360))
    Rm = P["outer"] - hmax
    nt, nf = int(P["samples"]) * (1 if LITE else 2), len(prof)   # twice the tuner's samples for renders
    verts, faces = [], []
    for cx, cy, a in places:
        for i in range(nt):
            t = TAU * i / nt; q = turns * t; sa = a + selft * t
            er = Vector((math.cos(t), 0, math.sin(t))); ey = Vector((0, 1, 0)); base = Vector(c) + er * Rm
            cq, sq_, cs, ss = math.cos(q), math.sin(q), math.cos(sa), math.sin(sa)
            for x, y in prof:
                X0, Y0 = cx + x * cs - y * ss, cy + x * ss + y * cs
                verts.append(tuple(base + er * (X0 * cq - Y0 * sq_) + ey * (X0 * sq_ + Y0 * cq)))
    quarter = round(turns * 4) if P["layout"] == "block" else 0
    pshift = quarter if P["layout"] == "block" else round(turns * S)
    vshift = quarter * pc + round(selft * 4) * pc
    vid = lambda p_, i, j: ((p_ % S) * nt + i) * nf + (j % nf)
    for p_ in range(S):
        for i in range(nt):
            for j in range(nf):
                if i < nt - 1: c_, d_ = vid(p_, i + 1, j + 1), vid(p_, i + 1, j)
                else: c_, d_ = vid(p_ + pshift, 0, j + 1 + vshift), vid(p_ + pshift, 0, j + vshift)
                faces.append((vid(p_, i, j), vid(p_, i, j + 1), c_, d_))
    o = mesh_obj("silver-twist", verts, faces, MET["silver"])
    o.data.set_sharp_from_angle(angle=math.radians(35))

def rope_rim(name, c, rho, y, mat, r=0.0065, amp=0.0075, k=150):
    pls = []
    for ph in (0, math.pi):
        pls.append([ring_point(c, rho + amp * math.cos(k * TAU * i / 2400 + ph), TAU * i / 2400, y + amp * math.sin(k * TAU * i / 2400 + ph)) for i in range(2401)])
    curve_obj(name, pls, mat, r, res=2)

def ring_gold(c):
    """A slim, softly rounded band with delicate hand engraving cut into it: a winding vine, veined leaves,
    berries and tendrils as fine V-grooves, each leaf very slightly raised inside its engraved outline."""
    import numpy as np
    G = MET["gold"]
    R0, ri, h = RR, RR * 0.74, 0.055          # outer, inner radius, half depth
    rmid, half = (R0 + ri) / 2, (R0 - ri) / 2
    reps = 9; U = TAU * rmid / reps; hw = half * 0.74
    nu, nv = 340, (96 if LITE else 170)       # samples per repeat (along) and across the band
    us = np.linspace(0, U, nu, endpoint=False); vs = np.linspace(-half, half, nv)
    UU, VV = np.meshgrid(us, vs, indexing="ij"); P = np.stack([UU.ravel(), VV.ravel()], 1)
    DEPTH = 0.0075
    H = np.full(len(P), -1.0)                 # motif height above the cut-back ground (-1 = ground)
    def apply(pts_fn, poly_pts, margin, fn):
        """Run fn on the grid points near a motif (and its copies one repeat either side)."""
        pts = np.array(poly_pts)
        for off in (-U, 0, U):
            q = pts + np.array([off, 0]); x0, y0 = q.min(0) - margin; x1, y1 = q.max(0) + margin
            if x1 < 0 or x0 > U: continue
            idx = np.nonzero((P[:, 0] >= x0) & (P[:, 0] <= x1) & (P[:, 1] >= y0) & (P[:, 1] <= y1))[0]
            if len(idx): fn(idx, P[idx], q)
    def segd(Q, q):
        d = np.full(len(Q), 1e9)
        for a_, b_ in zip(q[:-1], q[1:]):
            ab = b_ - a_; L = ab @ ab
            t = np.clip(((Q - a_) @ ab) / L, 0, 1) if L > 0 else np.zeros(len(Q))
            d = np.minimum(d, np.hypot(*(Q - (a_ + t[:, None] * ab)).T))
        return d
    def ins(Q, q):
        x, y = Q[:, 0], Q[:, 1]; r_ = np.zeros(len(Q), bool)
        for (x1, y1), (x2, y2) in zip(q[:-1], q[1:]):
            r_ ^= ((y1 > y) != (y2 > y)) & (x < (x2 - x1) * (y - y1) / ((y2 - y1) + 1e-12) + x1)
        return r_
    rng = np.random.default_rng(11)
    def leaf(cl, wd, layer):
        o = curved_leaf(cl, wd); o.append(o[0])
        def fn(idx, Q, q):
            # q is the outline shifted; shift the centreline the same way
            off = q[0, 0] - o[0][0]; c2 = np.array(cl) + np.array([off, 0])
            inside_ = ins(Q, q); de = segd(Q, q); dm = segd(Q, c2)
            prof = np.sqrt(np.clip(de / (wd * 0.55), 0, 1))                 # rounded across the leaf
            crease = 0.0016 * np.clip(1 - dm / 0.0013, 0, 1)                # a deep midrib groove
            hgt = DEPTH * (0.5 + 0.5 * prof) + 0.0008 * layer - crease
            H[idx] = np.where(inside_, np.maximum(H[idx], hgt), H[idx])
        apply(None, o, 0.002, fn)
    def stem(pl, w):
        def fn(idx, Q, q):
            dd = segd(Q, q); hgt = DEPTH * 0.7 * np.sqrt(np.clip(1 - (dd / w) ** 2, 0, 1)) + DEPTH * 0.3 * (dd < w)
            H[idx] = np.where(dd < w, np.maximum(H[idx], hgt), H[idx])
        apply(None, pl, w + 0.001, fn)
    def berry(x, y, r):
        def fn(idx, Q, q):
            dd = np.hypot(Q[:, 0] - q[0, 0], Q[:, 1] - q[0, 1])
            hgt = DEPTH * (0.55 + 0.6 * np.sqrt(np.clip(1 - (dd / r) ** 2, 0, 1)))
            H[idx] = np.where(dd < r, np.maximum(H[idx], hgt), H[idx])
        apply(None, [(x, y)], r + 0.001, fn)
    # two thick vines twisting across each other; long pointed leaves with a midrib groove and fine side
    # veins lean round the ring and cover the channel; berries on little stalks; small tendril curls
    amp = 0.38 * hw
    vy = lambda u, ph: amp * math.sin(TAU * u / U + ph)
    for ph in (0.0, math.pi):
        stem([(U * i / 120, vy(U * i / 120, ph)) for i in range(121)], 0.0042)
    veinlines = []
    def leaf_at(u0, v0, ang, L, layer, bend_sign):
        bend = 0.008 * bend_sign
        cl = [(u0 + L * j / 24 * math.cos(ang) - bend * math.sin(math.pi * j / 24) * math.sin(ang),
               v0 + L * j / 24 * math.sin(ang) + bend * math.sin(math.pi * j / 24) * math.cos(ang)) for j in range(25)]
        leaf(cl, L * 0.16, layer)
        for j in range(3, 22, 2):                       # side veins, angled towards the tip
            x, y = cl[j]; x1, y1 = cl[min(24, j + 1)]; dx, dy = x1 - x, y1 - y; ln = math.hypot(dx, dy) or 1; dx, dy = dx / ln, dy / ln
            wv = L * 0.16 * math.sin(math.pi * j / 24) ** 0.75 * 0.85
            for sv in (1, -1):
                veinlines.append([(x, y), (x + 0.6 * wv * dx - wv * sv * dy, y + 0.6 * wv * dy + wv * sv * dx)])
    per = 7
    for vi, ph in enumerate((0.0, math.pi)):
        for k in range(per):
            uf = (k + 0.5 * vi + 0.1) / per; u0 = U * uf; v0 = vy(u0, ph)
            slope = math.atan2(amp * TAU / U * math.cos(TAU * uf + ph), 1.0)
            side = 1 if (k + vi) % 2 == 0 else -1
            jit = 0.1 * math.sin(k * 2.1 + vi * 1.3)
            pa = slope + side * (0.7 + jit)                 # a short stalk, then the leaf
            px, py = u0 + 0.008 * math.cos(pa), v0 + 0.008 * math.sin(pa)
            stem([(u0, v0), (px, py)], 0.0018)
            leaf_at(px, py, slope + side * (0.5 + jit), 0.112 - 0.012 * (k % 2), (k + vi) % 3, -side)
            if k % 2 == 0:                                  # berries on stalks
                bx, by = u0 - 0.012, v0 - side * 0.016
                stem([(u0 - 0.004, v0), (bx, by)], 0.0012); berry(bx, by, 0.0052)
            if k % 3 == 1:                                  # a little tendril curl
                t0 = (u0 + 0.004, v0)
                tp = [(t0[0] + 0.016 * j / 10, t0[1] - side * 0.016 * j / 10) for j in range(11)]
                tp += spiral2(tp[-1][0] + 0.005, tp[-1][1], 0.005, 0.0015, math.pi, side * 0.9, 12)[1:]
                stem(tp, 0.0011)
    vc = np.zeros(len(P))
    for vl in veinlines:
        def fn(idx, Q, q):
            dd = segd(Q, q); vc[idx] = np.maximum(vc[idx], 0.0009 * np.clip(1 - dd / 0.0007, 0, 1))
        apply(None, vl, 0.002, fn)
    H = np.where(H > DEPTH * 0.6, H - vc, H)
    motif = np.where(H > 0, H, 0.0)
    stipple = 0.0005 * rng.random(len(P)) * (H <= 0)
    Hmap = (-DEPTH + motif - stipple).reshape(nu, nv)
    # the carving traced from the reference photo (trace_gold.py), when it's there, replaces the drawn pattern
    import os
    TR = "art/trophies/drafts/gold_height.npy"
    if os.path.exists(TR):
        Ht = np.load(TR)
        if LITE: Ht = Ht[:, ::3]                  # the game's 3D viewer: a third of the samples round the ring
        rows, SWt = Ht.shape; DEPTH_T = 0.009
        xs_ = np.linspace(-1, 1, nv); vrow = np.clip((0.76 - xs_) / 1.52, 0, 1) * (rows - 1)
        r0 = np.floor(vrow).astype(int); r1 = np.minimum(r0 + 1, rows - 1); fr = vrow - r0
        cols = (SWt // 4 - np.arange(SWt)) % SWt          # the strip starts at the top and runs clockwise
        Hs = Ht[:, cols]
        Hmap = (-DEPTH_T + DEPTH_T * (Hs[r0, :] * (1 - fr)[:, None] + Hs[r1, :] * fr[:, None])).T
        nu, reps = SWt, 1
        Hmap = add_berries(Hmap, DEPTH_T, TAU * rmid / nu, (R0 - ri) / (nv - 1), np.linspace(-1, 1, nv))
    # the plain polished borders along both edges stay at full height
    # ---- the band: superellipse section, carved on the front and the back alike ----
    nt = nu * reps
    # sample across the band more densely towards both edges, so the side walls can carry engraving
    nv2 = nv + 90; sx = np.linspace(-1, 1, nv2); x = np.sin(np.pi / 2 * sx)
    col = (x + 1) / 2 * (nv - 1); c0 = np.clip(np.floor(col).astype(int), 0, nv - 2); cf = col - c0
    Hmap = np.vstack([Hmap[k % nu] for k in range(nu)])
    Hmap = Hmap[:, c0] * (1 - cf) + Hmap[:, c0 + 1] * cf
    nv = nv2
    prof = (1 - np.abs(x) ** 5) ** (1 / 5)
    # the outer wall: a wiggly guilloche engraving, two interlaced waves between a fine line along each edge
    wall = np.clip((x - 0.93) / 0.035, 0, 1)
    KW, AW, GW, GD = 64, 0.4, 0.07, 0.0018      # waves round the ring, wave height, groove half-width, depth (wall units of h)
    def wall_cut(t, yy):
        wy = yy / h; out = 0.0
        for ph in (0.0, math.pi):
            c_ = AW * math.sin(KW * t + ph); sl = AW * KW * math.cos(KW * t + ph) * h / R0
            dd = abs(wy - c_) / math.sqrt(1 + sl * sl)
            out = max(out, GD * max(0.0, 1 - (dd / GW) ** 2))
        for e in (0.7, -0.7):                       # fine edge lines framing the waves
            out = max(out, GD * 0.7 * max(0.0, 1 - (abs(wy - e) / 0.04) ** 2))
        return out
    fade = np.clip((0.76 - np.abs(x)) / 0.05, 0, 1)   # the carving stays in the channel
    rimb = 0.0045 * np.exp(-((np.abs(x) - 0.84) / 0.055) ** 2)   # raised rims along both edges
    floor = 0.0075 * (1 - fade)  # (outside the channel the surface sits at the rim level)
    verts, faces = [], []
    for i in range(nt):
        t = TAU * i / nt; ct, st = math.cos(t), math.sin(t); hrow = Hmap[i % nu]
        for j in range(nv):
            rho = ri + (R0 - ri) * (x[j] + 1) / 2; yf = -h * prof[j] - hrow[j] * fade[j] - rimb[j]
            if wall[j] > 0: rho -= wall[j] * wall_cut(t, yf)
            verts.append((c[0] + rho * ct, c[1] + yf, c[2] + rho * st))
        for j in range(1, nv - 1):
            rho = ri + (R0 - ri) * (x[j] + 1) / 2
            yb = h * prof[j] + hrow[j] * fade[j] + rimb[j]
            if wall[j] > 0: rho -= wall[j] * wall_cut(t, yb)
            verts.append((c[0] + rho * ct, c[1] + yb, c[2] + rho * st))
    per = nv + (nv - 2)
    def F(i, j): return (i % nt) * per + j                  # front j = 0..nv-1
    def Bk(i, j): return (i % nt) * per + (0 if j == 0 else nv - 1 if j == nv - 1 else nv + j - 1)
    for i in range(nt):
        for j in range(nv - 1):
            faces.append((F(i, j), F(i + 1, j), F(i + 1, j + 1), F(i, j + 1)))
            faces.append((Bk(i, j + 1), Bk(i + 1, j + 1), Bk(i + 1, j), Bk(i, j)))
    mesh_obj("gold-band", verts, faces, G)

def add_berries(Hmap, depth, du, dv, xs, seed=7):
    """More berries for the gold carving: small domed berries in twos and threes, set only on bare channel floor
    (never on a leaf or stem), each cluster tucked against the carving beside it."""
    import numpy as np
    rng = np.random.default_rng(seed)
    nu, nv = Hmap.shape
    chan = np.abs(xs) < 0.62                                  # stay clear of the rims
    floor = (Hmap < -depth * 0.72) & chan[None, :]
    occupied = ~floor
    r = 0.0052                                                # berry radius (as on the reference)
    ru, rv = int(math.ceil(r * 1.35 / du)), int(math.ceil(r * 1.35 / dv))
    oy, ox = np.mgrid[-ru:ru + 1, -rv:rv + 1]
    disk = (oy * du) ** 2 + (ox * dv) ** 2 <= (r * 1.35) ** 2
    def free(i, j):
        if j - rv < 0 or j + rv >= nv: return False
        rows = np.arange(i - ru, i + ru + 1) % nu
        return not occupied[rows][:, j - rv:j + rv + 1][disk].any()
    def near_carving(i, j):                                   # a berry hangs off something, not floating in space
        k = int(r * 2.6 / du); kv = int(r * 2.6 / dv)
        rows = np.arange(i - k, i + k + 1) % nu
        return (~floor[rows][:, max(0, j - kv):j + kv + 1] & chan[None, max(0, j - kv):j + kv + 1]).any()
    berries = []
    cand = np.argwhere(floor)
    rng.shuffle(cand)
    for i, j in cand:
        if len(berries) >= 140: break
        if not free(i, j) or not near_carving(i, j): continue
        cluster = [(i, j)]
        for _ in range(int(rng.integers(1, 3))):              # one or two more, touching
            a = rng.uniform(0, TAU); bi, bj = cluster[-1]
            ni = int(round(bi + 2.05 * r * math.cos(a) / du)) % nu; nj = int(round(bj + 2.05 * r * math.sin(a) / dv))
            if free(ni, nj) and all((ni, nj) != q for q in cluster): cluster.append((ni, nj))
        for bi, bj in cluster:
            rows = np.arange(bi - ru, bi + ru + 1) % nu
            sub = occupied[rows]; sub[:, bj - rv:bj + rv + 1] |= disk; occupied[rows] = sub
            berries.append((bi, bj))
    H = Hmap.copy()
    for bi, bj in berries:
        rows = np.arange(bi - ru, bi + ru + 1) % nu
        dd = np.sqrt((oy * du) ** 2 + (ox * dv) ** 2) / r
        dome = -depth + depth * (0.5 + 0.5 * np.sqrt(np.clip(1 - dd ** 2, 0, 1)))
        blk = H[rows][:, bj - rv:bj + rv + 1]
        H[rows, bj - rv:bj + rv + 1] = np.where(dd < 1, np.maximum(blk, dome), blk)
    print(f"gold: added {len(berries)} berries")
    return H

def bezier2(p0, p1, p2, p3, n=16):
    return [tuple((1 - u) ** 3 * a + 3 * (1 - u) ** 2 * u * b + 3 * (1 - u) * u * u * c_ + u ** 3 * d for a, b, c_, d in zip(p0, p1, p2, p3)) for u in (i / n for i in range(n + 1))]

def spiral2(cx, cy, r0, r1, a0, turns, n=36):
    return [(cx + (r0 + (r1 - r0) * i / n) * math.cos(a0 + TAU * turns * i / n), cy + (r0 + (r1 - r0) * i / n) * math.sin(a0 + TAU * turns * i / n)) for i in range(n + 1)]

def curved_leaf(centre, width, n=None, blunt=False):
    """A leaf outline along a curved centreline (list of 2D points), widest in the middle."""
    n = len(centre) - 1; left, right = [], []
    for i, (x, y) in enumerate(centre):
        u = i / n; w = width * math.sin(math.pi * u) ** 0.7
        if blunt and u < 0.5: w = max(w, width * 0.55)
        x0, y0 = centre[max(0, i - 1)]; x1, y1 = centre[min(n, i + 1)]
        dx, dy = x1 - x0, y1 - y0; l = math.hypot(dx, dy) or 1
        nx, ny = -dy / l, dx / l
        left.append((x + nx * w, y + ny * w)); right.append((x - nx * w, y - ny * w))
    return left + right[::-1][1:-1]

def ring_diamond(c):
    # a platinum frame (the rims, the back filigree, the beads, the ornaments' centres) holding clear
    # crystal (the front filigree, the four-pointed ornaments and their leaves): all crystal read as glass
    P = CRYSTAL; PT = MET["plat"]
    for rho, rad in ((RR * 0.985, 0.026), (RR * 0.745, 0.026), (RR * 0.95, 0.011), (RR * 0.78, 0.011)):
        torus("plat-rim", c, rho, rad, 0, PT)
    units = 24; rmid = RR * 0.865; Wu = TAU * rmid / units; h = RR * 0.085
    def at(x, y, k, dy=0.0):  # x along the band (world units), y radial offset from the middle
        return ring_point(c, rmid + y, TAU * k / units + x / rmid, dy)
    unit = []
    # a heart of two C-scrolls meeting at a point near the inner rim
    left = bezier2((Wu / 2, -0.056), (Wu * 0.14, -0.04), (Wu * 0.04, 0.062), (Wu * 0.26, 0.062))
    cx_, cy_ = Wu * 0.27, 0.024
    a0 = math.atan2(0.062 - cy_, Wu * 0.26 - cx_)
    left += spiral2(cx_, cy_, math.hypot(0.062 - cy_, Wu * 0.26 - cx_), 0.006, a0, -1.15)
    unit.append(left); unit.append([(Wu - x, y) for x, y in left])
    # small curls by both rims where hearts meet, and a tendril in each heart
    for sg in (1, -1):
        unit.append(spiral2(0.0, sg * h * 0.58, 0.02, 0.004, -sg * math.pi / 2, sg * 1.1))
    unit.append(bezier2((Wu / 2, -0.056), (Wu / 2, -0.02), (Wu * 0.44, 0.0), (Wu / 2, 0.02), 10))
    unit.append([(Wu * 2 * i / 40, -0.9 * h + 1.75 * h * (1 - abs(2 * i / 40 - 1) ** 1.45)) for i in range(41)])
    wires = [[at(x, y, k) for x, y in pl] for k in range(units) for pl in unit]
    # scallops with little points along the outer rim, loops along the inner rim
    for k in range(units):
        wires.append([at(Wu * i / 16, RR * 0.12 + 0.03 * math.sin(math.pi * i / 16), k) for i in range(17)])
        wires.append([at(Wu * (0.25 + 0.5 * i / 12), -RR * 0.12 - 0.018 * math.sin(math.pi * i / 12), k) for i in range(13)])
    curve_obj("plat-filigree", wires, P, 0.0092, res=3)
    curve_obj("plat-filigree-back", [[(x, y + 0.032, z) for x, y, z in w] for w in wires], PT, 0.0078, res=2)
    bead = sphere_mesh("pbead", 0.011)
    bm_ = [Matrix.Translation(at(x, y, k, -0.004)) for k in range(units) for x, y in ((Wu / 2, -0.058), (0, 0))]
    bm_ += [Matrix.Translation(at(0, RR * 0.12 + 0.032, k)) for k in range(units)]
    scatter("plat-beads", bead, PT, bm_)
    gem = bpy.data.meshes.new("gemmesh")
    g = bmesh.new(); bmesh.ops.create_cone(g, cap_ends=True, segments=16, radius1=0.02, radius2=0.0, depth=0.02)
    bmesh.ops.translate(g, verts=g.verts, vec=(0, 0, -0.01))
    top = bmesh.new(); bmesh.ops.create_cone(top, cap_ends=True, segments=16, radius1=0.012, radius2=0.02, depth=0.008)
    bmesh.ops.translate(top, verts=top.verts, vec=(0, 0, 0.004)); t2 = bpy.data.meshes.new("t"); top.to_mesh(t2); g.from_mesh(t2); top.free()
    bmesh.ops.rotate(g, verts=g.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(-math.pi / 2, 3, "X")); g.to_mesh(gem); g.free()
    scatter("plat-gems", gem, GEM, [Matrix.Translation(at(x, 0.026, k, -0.012)) @ Matrix.Scale(0.8, 4) for k in range(units) for x in (Wu * 0.27, Wu * 0.73)])

    def plate(name, cen, rr, tt, outline, depth=0.034, sc=1.0, mat=None):
        cu = bpy.data.curves.new(name, "CURVE"); cu.dimensions = "2D"
        sp = cu.splines.new("POLY"); sp.points.add(len(outline) - 1)
        for i, (x, y) in enumerate(outline): sp.points[i].co = (x * sc, y * sc, 0, 1)
        sp.use_cyclic_u = True; cu.extrude = depth / 2; cu.bevel_depth = 0.009; cu.bevel_resolution = 3; cu.fill_mode = "BOTH"
        o = link(bpy.data.objects.new(name, cu), mat or P)
        o.matrix_world = Matrix((rr, tt, Vector((0, -1, 0)))).transposed().to_4x4(); o.matrix_world.translation = cen
    # small four-pointed ornaments with a rhombus centre and a stone (the top one taller, with curled leaves)
    def star(rad_out, rad_in, tang, p=0.82, n=72):
        pts = []
        for i in range(n):
            a_ = TAU * i / n; ca, sa = math.cos(a_), math.sin(a_)
            r = 1 / (abs(ca) ** p + abs(sa) ** p) ** (1 / p)
            pts.append(((rad_out if ca > 0 else rad_in) * r * ca, tang * r * sa))
        return pts
    rhomb = [(0.03, 0), (0, 0.018), (-0.03, 0), (0, -0.018)]
    for th, top in ((math.pi / 2, True), (0, False), (math.pi, False), (-math.pi / 2, False)):
        rr = Vector((math.cos(th), 0, math.sin(th))); tt = Vector((-math.sin(th), 0, math.cos(th)))
        cen = Vector(ring_point(c, rmid, th, 0))
        out_len = 0.15 if top else 0.115
        plate("fl-star", cen, rr, tt, star(out_len, 0.085, 0.062), depth=0.032)
        plate("fl-rhomb", cen + Vector((0, -0.016, 0)), rr, tt, rhomb, depth=0.018, mat=PT)
        if top:
            for sg in (1, -1):
                curl = [(0.05 + 0.035 * math.cos(math.radians(-60 + 240 * i / 20)), sg * (0.06 + 0.035 * math.sin(math.radians(-60 + 240 * i / 20)))) for i in range(21)]
                plate("fl-leaf", cen + Vector((0, -0.01, 0)), rr, tt, curved_leaf(curl, 0.016, blunt=True)[::sg], depth=0.02)
        scatter("fl-gem", gem, GEM, [Matrix.Translation(tuple(cen + Vector((0, -0.03, 0)))) @ Matrix.Scale(1.0, 4)])

# ---------------- pedestals ----------------
def trapezoid_frame(cx, z0, z1, w0, w1, y0, y1, inset):
    """A raised moulding around the body's front panel (follows the taper)."""
    fy = lambda z: y0 + (y1 - y0) * (z - z0) / (z1 - z0) - 0.004
    fw = lambda z: w0 + (w1 - w0) * (z - z0) / (z1 - z0)
    za, zb = z0 + inset, z1 - inset
    pts = [(cx - fw(za) / 2 + inset, fy(za), za), (cx + fw(za) / 2 - inset, fy(za), za), (cx + fw(zb) / 2 - inset, fy(zb), zb), (cx - fw(zb) / 2 + inset, fy(zb), zb)]
    return [pts + [pts[0]]]

def pedestal(cx, tier, metal, icon):
    box("plinth", cx, 0, 0, 1.62, 0.7, 0.1, WOOD)
    box("step", cx, 0, 0.1, 1.5, 0.64, 0.06, WOOD)
    z0, hb = 0.16, 0.6
    box("body", cx, 0, z0, 1.36, 0.58, hb, WOOD, top_w=1.12, top_d=0.48)
    box("band", cx, 0, z0 + hb, 1.2, 0.54, 0.045, WOOD)
    box("cap", cx, 0, z0 + hb + 0.045, 1.14, 0.5, 0.09, WOOD)
    ztop = z0 + hb + 0.135
    saddle = box("saddle", cx, 0, ztop, 0.62, 0.34, 0.16, WOOD, bevel=0.01)
    zc = ztop + RR - 0.08
    cut = bpy.data.objects.new("cut", bpy.data.meshes.new("cut")); bpy.context.collection.objects.link(cut)
    bm = bmesh.new(); bmesh.ops.create_cone(bm, cap_ends=True, segments=128, radius1=RR - 0.02, radius2=RR - 0.02, depth=0.6)
    bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 2, 3, "X"))
    bmesh.ops.translate(bm, verts=bm.verts, vec=(cx, 0, zc)); bm.to_mesh(cut.data); bm.free()
    cut.hide_render = True; cut.hide_viewport = True
    bo = saddle.modifiers.new("cradle", "BOOLEAN"); bo.object = cut; bo.operation = "DIFFERENCE"; saddle.modifiers.move(len(saddle.modifiers) - 1, 0)
    curve_obj("frame", trapezoid_frame(cx, z0, z0 + hb, 1.36, 1.12, -0.29, -0.24, 0.07), WOOD, 0.014)
    face_y = lambda z: -(0.29 - 0.05 * (z - z0) / hb)
    face_w = lambda z: 1.36 - 0.24 * (z - z0) / hb
    tilt = math.atan2(0.05, hb); zm = z0 + hb * 0.5
    medallion(f"med-{tier}", Vector((cx, face_y(zm) - 0.012, zm)), tilt, 0.13, metal, icon)
    if tier == "bronze":
        bead = sphere_mesh("pbead", 0.012); mats = []
        for z in (z0 + hb + 0.0225,):
            w = 1.16; n = 40; mats += [Matrix.Translation((cx - w / 2 + w * i / n, -0.27 - 0.003, z)) for i in range(n + 1)]
        for z in (z0 + 0.035,):
            w = face_w(z) - 0.06; n = 44; mats += [Matrix.Translation((cx - w / 2 + w * i / n, face_y(z) - 0.004, z)) for i in range(n + 1)]
        scatter("ped-beads", bead, metal, mats)
        curve_obj("ped-line", [[(cx - 0.4, face_y(zm) - 0.004, zm), (cx - 0.17, face_y(zm) - 0.004, zm)], [(cx + 0.17, face_y(zm) - 0.004, zm), (cx + 0.4, face_y(zm) - 0.004, zm)]], metal, 0.007)
    elif tier == "silver":
        pls = []
        for sg in (-1, 1):
            base = cx + sg * 0.33
            pl = [(base + sg * 0.13 * (1 - i / 40) * math.cos(TAU * 1.3 * i / 40), 0, zm + 0.1 * (1 - i / 40) * math.sin(TAU * 1.3 * i / 40)) for i in range(41)]
            pls.append([(x, face_y(z) - 0.006, z) for x, _, z in pl])
            pls.append([(cx + sg * (0.15 + 0.3 * i / 20), face_y(zm - 0.14) - 0.006, zm - 0.14 + 0.07 * math.sin(math.pi * i / 20)) for i in range(21)])
        curve_obj("ped-scroll", pls, WOOD, 0.015)
    elif tier == "gold":
        lf = leaf_mesh(0.12, 0.045, cup=0.006, bend=0.0); mats = []
        for sg in (-1, 1):
            for i in range(5):
                u = i / 4; x = cx + sg * (0.19 + 0.28 * u); z = zm - 0.03 + 0.08 * math.sin(math.pi * u * 0.9)
                for up in (1, -1): mats.append(frame(Vector((x, face_y(z) - 0.008, z)), Vector((sg * 0.5, 0, up * 0.85)), (0, -1, 0)))
        scatter("ped-leaves", lf, metal, mats)
        curve_obj("ped-stem", [[(cx + sg * (0.16 + 0.33 * i / 20), face_y(zm) - 0.007, zm - 0.03 + 0.08 * math.sin(math.pi * i / 20 * 0.9)) for i in range(21)] for sg in (-1, 1)], metal, 0.006)
    else:
        arcs = []
        for r in (0.34, 0.27):
            arcs.append([(cx + r * math.cos(math.pi * i / 40), face_y(z0 + 0.08 + r * math.sin(math.pi * i / 40)) - 0.006, z0 + 0.08 + r * math.sin(math.pi * i / 40)) for i in range(41)])
        curve_obj("ped-arch", arcs, metal, 0.008)
        for sg in (-1, 1):
            sx, sz = cx + sg * 0.44, zm + 0.1; pts = []
            for i in range(41):
                a = TAU * i / 40; rad = 1 / (abs(math.cos(a)) ** 0.55 + abs(math.sin(a)) ** 0.55) ** (1 / 0.55)
                pts.append((sx + 0.055 * rad * math.cos(a), face_y(sz) - 0.006, sz + 0.055 * rad * math.sin(a)))
            curve_obj("ped-star", [pts], metal, 0.006)
    return zc

# ---------------- scene ----------------
TIERS = [("bronze", ring_bronze, MET["bronze"]), ("silver", ring_silver, MET["silver"]), ("gold", ring_gold, MET["gold"]), ("diamond", ring_diamond, CRYSTAL)]
# the special (one-off) rings: the bronze band in rose gold, braided faces and an engraved edge; built only when asked for (env SPECIAL=1, or
# SPRITE_TIERS naming it), placed after the four so the usual scene doesn't move
if os.environ.get("SPECIAL") == "1" or "special" in os.environ.get("SPRITE_TIERS", ""):
    TIERS.append(("special", ring_special, MET["rose"]))
SPACING = 2.05
FLOAT_Z = 1.25
for i, (tier, fn, metal) in enumerate(TIERS):
    cx = (i - 1.5) * SPACING
    zc = FLOAT_Z  # (no pedestals for now: the rings float)
    COLL[0] = bpy.data.collections.new(f"ring-{tier}"); scene.collection.children.link(COLL[0])
    # one coin design per achievement; the ring's tier only changes the metal
    medallion(f"med-{tier}", Vector((cx, 0, zc)), 0.0, 0.23, metal, COIN_ICON, COIN_FRAME[COIN_ICON])
    fn((cx, 0, zc))
COLL[0] = None

bpy.ops.mesh.primitive_plane_add(size=40, location=(0, 4, 0)); table = bpy.context.object; table.data.materials.append(MARBLE)
bpy.ops.mesh.primitive_plane_add(size=40, location=(0, 3.2, 0), rotation=(math.pi / 2, 0, 0)); wall = bpy.context.object; wall.data.materials.append(WALL)

# warm sun through blinds (slats out of frame, up and to the left)
sun = bpy.data.lights.new("sun", "SUN"); sun.energy = 13; sun.color = (1.0, 0.86, 0.7); sun.angle = math.radians(3.5)
so = bpy.data.objects.new("sun", sun); bpy.context.collection.objects.link(so)
so.rotation_euler = (math.radians(55), 0, math.radians(-38))
sdir = so.rotation_euler.to_matrix() @ Vector((0, 0, -1)); print("sun dir", sdir)
O = Vector((0.5, 3.2, 2.6)) - sdir * 5.0
for k in (range(-40, 41) if not CLAY else []):
    pass
u = sdir.cross(Vector((0, 0, 1))).normalized(); v = sdir.cross(u).normalized()
for k in (range(-40, 41) if not CLAY else []):
    c = O + v * (k * 0.42)
    bpy.ops.mesh.primitive_plane_add(size=1, location=c); sl = bpy.context.object
    M = Matrix((u, v, sdir)).transposed(); sl.rotation_euler = M.to_euler()
    sl.scale = (30, 0.3, 1); sl.visible_camera = False; sl.visible_glossy = False; sl.visible_diffuse = False
fill = bpy.data.lights.new("fill", "AREA"); fill.energy = 300; fill.size = 5; fill.color = (1, 0.93, 0.86)
fo = bpy.data.objects.new("fill", fill); bpy.context.collection.objects.link(fo); fo.location = (3.5, -6, 4.5)
fo.rotation_euler = (math.radians(55), 0, math.radians(30))
rim = bpy.data.lights.new("rim", "AREA"); rim.energy = 220; rim.size = 4; rim.color = (1, 0.9, 0.8)
ro = bpy.data.objects.new("rim", rim); bpy.context.collection.objects.link(ro); ro.location = (0, 2.4, 3.6); ro.rotation_euler = (math.radians(-60), 0, 0)
world = bpy.data.worlds.new("w"); scene.world = world; world.use_nodes = True
world.node_tree.nodes["Background"].inputs["Color"].default_value = (*srgb("#d9cbbd"), 1); world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.32

cam = bpy.data.cameras.new("cam"); cam.lens = 43; co = bpy.data.objects.new("cam", cam); bpy.context.collection.objects.link(co)
co.location = (0, -9.0, 1.7); cam.lens = 35; scene.camera = co
target = Vector((0, 0, FLOAT_Z))
if FOCUS is not None:
    fx = (FOCUS - 1.5) * SPACING; co.location = (fx, -3.5, FLOAT_Z + 0.25); target = Vector((fx, 0, FLOAT_Z)); cam.lens = 50
co.rotation_euler = (target - co.location).to_track_quat("-Z", "Y").to_euler()
cam.dof.use_dof = True; cam.dof.focus_distance = (target - co.location).length; cam.dof.aperture_fstop = 5.6

if CLAY:
    clay = principled("clay", (0.6, 0.6, 0.58), 0, 0.6)
    for o in scene.objects:
        if o.type in ("MESH", "CURVE", "FONT") and o.data.materials:
            for i in range(len(o.data.materials)): o.data.materials[i] = clay
    sun.energy = 4.0
if CLAY or GLB:
    # a grey-blue room, so light rings stand out
    bg = principled("backdrop", srgb("#5f6f82"), 0, 0.8)
    table.data.materials[0] = bg; wall.data.materials[0] = principled("backwall", srgb("#6d7c8f"), 0, 0.9)
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (*srgb("#7b8a9c"), 1)
scene.render.engine = "CYCLES"; scene.cycles.samples = SAMPLES; scene.cycles.use_denoising = True
prefs = bpy.context.preferences.addons["cycles"].preferences
try:
    prefs.compute_device_type = "METAL"; prefs.get_devices()
    for d in prefs.devices: d.use = True
    scene.cycles.device = "GPU"
except Exception as e: print("GPU unavailable:", e)
scene.render.resolution_x, scene.render.resolution_y = W, H; scene.render.resolution_percentage = 100
scene.view_settings.view_transform = "AgX"; scene.view_settings.look = "AgX - Medium High Contrast"
scene.render.filepath = OUT; scene.render.image_settings.file_format = "PNG"
if GLB:
    import os
    os.makedirs(OUT, exist_ok=True)
    dg = bpy.context.evaluated_depsgraph_get()
    for i, (tier, _, _) in enumerate(TIERS):
        col = bpy.data.collections[f"ring-{tier}"]; cx = (i - 1.5) * SPACING
        bpy.ops.object.select_all(action="DESELECT"); made = []
        for o in list(col.objects):
            if o.hide_render or o.type not in ("MESH", "CURVE", "FONT"): continue
            me = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
            n = bpy.data.objects.new(o.name + "-m", me); n.matrix_world = o.matrix_world.copy()
            n.location.x -= cx; n.location.z -= FLOAT_Z  # centred on the origin
            scene.collection.objects.link(n); n.select_set(True); made.append(n)
        bpy.context.view_layer.objects.active = made[0]
        bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, f"{tier}.glb"), use_selection=True, export_apply=True, export_yup=True)
        for n in made: bpy.data.objects.remove(n)
        print("exported", tier)
    raise SystemExit
if LITE:
    # the game's viewer (src/trophy-3d.ts): each ring without its coin, and this build's coin once (struck in
    # gold; the viewer gives it each tier's metal), centred, Draco-compressed
    import os
    os.makedirs(OUT, exist_ok=True)
    dg = bpy.context.evaluated_depsgraph_get()
    def export(objs, cx, path):
        bpy.ops.object.select_all(action="DESELECT"); made = []
        for o in objs:
            if o.hide_render or o.type not in ("MESH", "CURVE", "FONT"): continue
            me = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
            n = bpy.data.objects.new(o.name + "-m", me); n.matrix_world = o.matrix_world.copy()
            n.location.x -= cx; n.location.z -= FLOAT_Z
            scene.collection.objects.link(n); n.select_set(True); made.append(n)
        bpy.context.view_layer.objects.active = made[0]
        bpy.ops.export_scene.gltf(filepath=path, use_selection=True, export_apply=True, export_yup=True,
                                  export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=7,
                                  export_draco_position_quantization=14, export_draco_normal_quantization=8)
        for n in made: bpy.data.objects.remove(n)
        print("exported", path, os.path.getsize(path) // 1024, "KB")
    for i, (tier, _, _) in enumerate(TIERS):
        col = bpy.data.collections[f"ring-{tier}"]; cx = (i - 1.5) * SPACING
        ring_objs = [o for o in col.objects if not o.name.startswith("med-")]
        coin_objs = [o for o in col.objects if o.name.startswith("med-")]
        if os.environ.get("RINGS", "1") == "1": export(ring_objs, cx, os.path.join(OUT, f"ring-{tier}.glb"))
        if tier == "gold": export(coin_objs, cx, os.path.join(OUT, f"coin-{COIN_ICON}.glb"))
    raise SystemExit
if SPRITES:
    # one transparent image per tier (env SPRITE_TIERS limits which), the ring a little from above, no room
    import os
    os.makedirs(OUT, exist_ok=True)
    want = os.environ.get("SPRITE_TIERS", "bronze,silver,gold,diamond").split(",")
    scene.render.film_transparent = True
    for o in (table, wall): o.visible_camera = False; o.visible_shadow = False
    cam.dof.use_dof = False; cam.lens = 50
    for i, (tier, _, _) in enumerate(TIERS):
        if tier not in want: continue
        for j, (other, _, _) in enumerate(TIERS):
            bpy.data.collections[f"ring-{other}"].hide_render = j != i
        fx = (i - 1.5) * SPACING
        co.location = (fx, -3.25, FLOAT_Z + 0.42); tgt = Vector((fx, 0, FLOAT_Z))
        co.rotation_euler = (tgt - co.location).to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = os.path.join(OUT, f"{COIN_ICON}-{tier}.png")
        bpy.ops.render.render(write_still=True)
        print("sprite", scene.render.filepath)
    raise SystemExit
bpy.ops.wm.save_as_mainfile(filepath=OUT.replace(".png", ".blend"))
bpy.ops.render.render(write_still=True)
print("rendered", OUT)
