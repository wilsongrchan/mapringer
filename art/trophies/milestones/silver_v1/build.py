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
    "silver": principled("silver", srgb("#e4e7ea"), 1, 0.12),
    "gold": principled("gold", srgb("#f2bf52"), 1, 0.2),
    "plat": principled("plat", srgb("#e8e6e2"), 1, 0.14),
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

def sweep_band(name, centre, R, ri, depth, c, mat, steps=256, dents=None):
    """Rounded-rectangle section swept around the Y axis (ring in the XZ plane)."""
    prof = []
    def arc(cx, cy, a0, a1, n=5):
        for k in range(n + 1):
            a = a0 + (a1 - a0) * k / n; prof.append((cx + c * math.cos(a), cy + c * math.sin(a)))
    h = depth / 2
    arc(R - c, -h + c, -math.pi / 2, 0); arc(R - c, h - c, 0, math.pi / 2)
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
    for tag, attrs in re.findall(r"<(rect|circle|ellipse|path)\b([^>]*)>", body):
        a = dict(re.findall(r'([\w-]+)="([^"]*)"', attrs))
        filled = a.get("fill", "") == "currentColor"
        if tag == "circle": lines.append((circle(float(a["cx"]), float(a["cy"]), float(a["r"]), float(a["r"])), filled))
        elif tag == "ellipse": lines.append((circle(float(a["cx"]), float(a["cy"]), float(a["rx"]), float(a["ry"])), filled))
        elif tag == "rect":
            x, y, w, h = (float(a[k]) for k in ("x", "y", "width", "height")); lines.append(([(x, y), (x + w, y), (x + w, y + h), (x, y + h), (x, y)], filled))
        else:
            toks = re.findall(r"[MLHVCZ]|-?\d*\.?\d+", a["d"]); i = 0; cur = None; pl = []; cmd = None; start = None
            while i < len(toks):
                t = toks[i]
                if t in "MLHVCZ": cmd = t; i += 1
                if cmd == "Z":
                    if pl and start: pl.append(start)
                    continue
                if cmd == "M":
                    if len(pl) > 1: lines.append((pl, filled))
                    cur = (float(toks[i]), float(toks[i + 1])); i += 2; pl = [cur]; start = cur; cmd = "L"
                elif cmd == "L": cur = (float(toks[i]), float(toks[i + 1])); i += 2; pl.append(cur)
                elif cmd == "H": cur = (float(toks[i]), cur[1]); i += 1; pl.append(cur)
                elif cmd == "V": cur = (cur[0], float(toks[i])); i += 1; pl.append(cur)
                elif cmd == "C":
                    p1 = (float(toks[i]), float(toks[i + 1])); p2 = (float(toks[i + 2]), float(toks[i + 3])); p3 = (float(toks[i + 4]), float(toks[i + 5])); i += 6
                    for k in range(1, 13):
                        u = k / 12; pl.append(tuple((1 - u) ** 3 * cur[j] + 3 * (1 - u) ** 2 * u * p1[j] + 3 * (1 - u) * u * u * p2[j] + u ** 3 * p3[j] for j in range(2)))
                    cur = p3
            if len(pl) > 1: lines.append((pl, filled))
    return lines

def medallion(name, centre, tilt, r, metal, icon, style="gold"):
    """A struck coin: rounded raised rim, gently domed field, and the icon as soft layered relief (not tubes)."""
    import numpy as np
    rf = r * 0.9                        # the field inside the rim
    lines = parse_icon(icon)
    ext = max(max(abs(x - 100), abs(y - 100)) for pl, _ in lines for x, y in pl)
    s_ = rf * 0.6 / ext                 # the central device, inside the laurel wreath
    segsA, segsB, closed = [], [], []
    for pl, filled in lines:
        pts = np.array([((x - 100) * s_, -(y - 100) * s_) for x, y in pl])
        segsA.append(pts[:-1]); segsB.append(pts[1:])
        if np.linalg.norm(pts[0] - pts[-1]) < 1e-6 and len(pts) > 3: closed.append((pts, filled))
    A = np.concatenate(segsA); Bv = np.concatenate(segsB)
    nr, ns = 300, 900                   # fine enough for crisp walls on the device
    rr_ = np.concatenate([[0.0], np.linspace(r / nr, r, nr)])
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
    w = 2.6 * s_                        # half the icon's stroke width (a touch bolder than the flat icon)
    near = Rr < rf * 0.72
    relief = np.zeros(len(P))
    # struck like a proof coin: flat-topped raised shapes with crisp, nearly vertical walls
    edge = 0.0012                       # wall width: just enough to catch a highlight
    level = np.zeros(len(P))
    for poly, filled in closed:
        ins = inside(P[near], poly); de = seg_dist(P[near], poly[:-1], poly[1:])
        level[near] += np.where(ins, sm(0, edge, de), 0) * (1.6 if filled else 1.0)
    relief += 0.0085 * np.minimum(level, 2.2)
    # strokes as crisp raised bands, flat on top
    d = np.full(len(P), 1e9); d[near] = seg_dist(P[near], A, Bv)
    relief += 0.009 * (1 - sm(w - edge, w + edge * 0.4, d))
    dome = 0.004 * (1 - np.clip(Rr / rf, 0, 1) ** 2)
    u = np.clip((Rr - rf) / (r - rf), 0, 1)
    rim = np.where(Rr > rf * 0.985, 0.0075 * np.sin(np.pi * np.clip((Rr - rf * 0.985) / (r - rf * 0.985), 0, 1)) ** 0.5, 0)
    front = 0.01 + dome + relief + rim        # height towards the viewer
    # mesh: front surface, back surface, joined at the edge
    M = Matrix.Translation(centre) @ Matrix.Rotation(-tilt, 4, "X")
    nv = len(P); verts = []
    for i in range(nv): verts.append(tuple(M @ Vector((X[i], -front[i], Z[i]))))
    for i in range(nv): verts.append(tuple(M @ Vector((X[i], 0.008 - 0.003 * (1 - (Rr[i] / r) ** 2), Z[i]))))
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
    o = mesh_obj(name, verts, faces, metal)
    o.data.materials.append(frosted(metal))           # the device frosted, the field mirror-polished
    raised = relief > 0.002
    for f in o.data.polygons:
        vs_ = [v for v in f.vertices if v < nv]
        if vs_ and len(vs_) == len(f.vertices) and raised[vs_].mean() > 0.5: f.material_index = 1
    field_y = lambda rad: -(0.01 + 0.004 * (1 - min(1, rad / rf) ** 2))
    def at(rad, phi, lift=0.0): return M @ Vector((rad * math.cos(phi), field_y(rad) - lift, rad * math.sin(phi)))
    # denticles inside the rim, and a hairline ring inside them
    grain = sphere_mesh("dent", 1.0, 8, 6); dm = []
    for k in range(110):
        phi = TAU * k / 110; tt = Vector((-math.sin(phi), 0, math.cos(phi)))
        dm.append(frame(at(rf * 0.955, phi), tt, (0, -1, 0)) @ Matrix.Diagonal((0.0026, 0.0055, 0.0024, 1)))
    scatter(name + "-denticles", grain, metal, dm)
    curve_obj(name + "-hairline", [[tuple(at(rf * 0.905, TAU * i / 160)) for i in range(161)]], metal, 0.0009)
    rt = rf * 0.78
    def at_xy(x, z, lift=0.0): return M @ Vector((x, field_y(math.hypot(x, z)) - lift, z))
    def coin_plate(outline, cx_, cz_, depth=0.0016):
        cu = bpy.data.curves.new(name + "-pl", "CURVE"); cu.dimensions = "2D"
        sp = cu.splines.new("POLY"); sp.points.add(len(outline) - 1)
        for i, (x, z) in enumerate(outline): sp.points[i].co = (x, z, 0, 1)
        sp.use_cyclic_u = True; cu.extrude = depth / 2; cu.bevel_depth = 0.0005; cu.fill_mode = "BOTH"
        o = link(bpy.data.objects.new(name + "-pl", cu), metal)
        o.matrix_world = Matrix(((1, 0, 0), (0, 0, -1), (0, 1, 0))).to_4x4() if False else Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
        o.matrix_world.translation = at_xy(cx_, cz_, depth / 2)
    def star4(cx_, cz_, size, p=0.6):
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
    if style == "bronze":    # beaded border, four rosettes joined by fine arcs
        bead = sphere_mesh("cb", 0.0019)
        scatter(name + "-beads", bead, metal, [Matrix.Translation(at(rt + 0.008, TAU * k / 72, 0.0008)) for k in range(72)])
        for k in range(4):
            ph = TAU * k / 4; quatrefoil(rt * 0.86 * math.cos(ph), rt * 0.86 * math.sin(ph), 0.013)
            arc = [(rt * 0.86 * math.cos(ph + math.radians(14 + 62 * u / 20)), rt * 0.86 * math.sin(ph + math.radians(14 + 62 * u / 20))) for u in range(21)]
            wire(arc, 0.0008)
    elif style == "silver":  # carved S-scrolls up both sides, four-point stars top and bottom
        for sg in (1, -1):
            pts = [(sg * (rt * 0.82 + 0.006 * math.sin(math.pi * u / 30)), -rt * 0.62 + rt * 1.1 * u / 30) for u in range(31)]
            pts = [(sg * rt * 0.82 * math.cos(math.radians(-55 + 110 * u / 30)), rt * 0.82 * math.sin(math.radians(-55 + 110 * u / 30))) for u in range(31)]
            wire(pts, 0.0013)
            for end, rot in ((pts[0], -1), (pts[-1], 1)):
                c0 = (end[0] - sg * 0.012, end[1] + rot * 0.004)
                wire(spiral2(c0[0], c0[1], 0.012, 0.002, math.atan2(end[1] - c0[1], end[0] - c0[0]), -rot * sg * 1.3, 30), 0.0012)
            mid = (sg * rt * 0.82, 0.0)
            wire(spiral2(mid[0] - sg * 0.014, 0.0, 0.014, 0.003, 0.0 if sg > 0 else math.pi, sg * 1.1, 26), 0.0011)
        star4(0, rt * 0.86, 0.012); star4(0, -rt * 0.86, 0.012)
    elif style == "diamond": # a gothic pointed arch over the icon, stars beside it, a flower below
        for k, rr_ in enumerate((rt * 0.95, rt * 0.82)):
            pts = []
            for u in range(41):
                t_ = u / 40
                side = -1 if t_ < 0.5 else 1; q_ = abs(t_ - 0.5) * 2
                ang = math.radians(90 - 60 * (1 - q_))
                x = side * (rr_ * 0.62 - rr_ * 0.62 * (1 - math.cos(math.radians(60) * q_)) * 0 ) * q_
                pts.append(x)
            arch = []
            for u in range(41):
                t_ = u / 40; a_ = math.radians(150 - 120 * t_)
                cx0 = rr_ * 0.38 if t_ < 0.5 else -rr_ * 0.38
                arch.append((cx0 + rr_ * 0.8 * math.cos(a_ if t_ < 0.5 else a_), -rr_ * 0.55 + rr_ * 0.8 * math.sin(a_)))
            left = [(-rr_ * 0.62 + rr_ * 1.0 * (1 - math.cos(math.radians(70) * u / 20)) * 0.62, -rr_ * 0.6 + rr_ * 1.25 * math.sin(math.radians(70) * u / 20)) for u in range(21)]
            right = [(-x, z) for x, z in left]
            wire([( -rr_ * 0.62, -rr_ * 0.75)] + left, 0.0011); wire([(rr_ * 0.62, -rr_ * 0.75)] + right, 0.0011)
        for sg in (1, -1): star4(sg * rt * 0.62, rt * 0.55, 0.011)
        quatrefoil(0, -rt * 0.88, 0.013)
    else:                    # gold: leafy sprigs rising up both sides, a flower where they meet
        lf = small_leaf; lm = []
        for sg in (1, -1):
            for j in range(12):
                phi = -math.pi / 2 + sg * math.radians(12 + 10.5 * j)
                tt = Vector((-math.sin(phi), 0, math.cos(phi))) * sg; rr = Vector((math.cos(phi), 0, math.sin(phi)))
                for side in (1, -1):
                    d = (tt * math.cos(0.5) + rr * math.sin(0.5) * side).normalized()
                    lm.append(frame(at(rt + side * 0.002, phi, 0.0008), d, (0, -1, 0)))
            curve_obj(name + "-sprig", [[tuple(at(rt, -math.pi / 2 + sg * math.radians(6 + 128 * u / 30), 0.0006)) for u in range(31)]], metal, 0.0011)
        scatter(name + "-laurel", lf, metal, lm)
        quatrefoil(0, -rt * 0.86, 0.011)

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

# ---------------- the four rings ----------------
RR = 0.8  # ring outer radius

def torus(name, c, rho, tube, y, mat, steps=240):
    return curve_obj(name, [[ring_point(c, rho, TAU * i / steps, y) for i in range(steps + 1)]], mat, tube)

def ring_bronze(c):
    """A plain wide band with a row of millgrain (fine, tightly packed oval grains) along each edge."""
    M = MET["bronze"]
    ri = RR * 0.76
    sweep_band("bronze-band", c, RR, ri, 0.11, 0.028, M, dents=(6, 0.003, 0.22, 0.78))
    grain = sphere_mesh("grain", 1.0, 10, 8); mats = []
    for rho, n in ((RR - 0.027, 290), (ri + 0.027, 240)):
        for k in range(n):
            t = TAU * k / n
            tt = Vector((-math.sin(t), 0, math.cos(t)))
            mats.append(frame(Vector(ring_point(c, rho, t, -0.056)), tt, (0, -1, 0)) @ Matrix.Diagonal((0.0072, 0.014, 0.0078, 1)))
    scatter("bronze-millgrain", grain, M, mats)
    # a fine groove beside each row, like a jeweller's millgrain border
    for rho in (RR - 0.046, ri + 0.046):
        torus("bronze-groove", c, rho, 0.003, -0.054, M)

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
    nt, nf = int(P["samples"]) * 2, len(prof)       # twice the tuner's samples: renders are bigger than the screen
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
    nu, nv = 340, 170                         # samples per repeat (along) and across the band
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
        Ht = np.load(TR); rows, SWt = Ht.shape; DEPTH_T = 0.009
        xs_ = np.linspace(-1, 1, nv); vrow = np.clip((0.76 - xs_) / 1.52, 0, 1) * (rows - 1)
        r0 = np.floor(vrow).astype(int); r1 = np.minimum(r0 + 1, rows - 1); fr = vrow - r0
        cols = (SWt // 4 - np.arange(SWt)) % SWt          # the strip starts at the top and runs clockwise
        Hs = Ht[:, cols]
        Hmap = (-DEPTH_T + DEPTH_T * (Hs[r0, :] * (1 - fr)[:, None] + Hs[r1, :] * fr[:, None])).T
        nu, reps = SWt, 1
    # the plain polished borders along both edges stay at full height
    # ---- the band: superellipse section (front engraved), back plain ----
    nt = nu * reps; x = np.linspace(-1, 1, nv)
    prof = (1 - np.abs(x) ** 5) ** (1 / 5)
    fade = np.clip((0.76 - np.abs(x)) / 0.05, 0, 1)   # the carving stays in the channel
    rimb = 0.0045 * np.exp(-((np.abs(x) - 0.84) / 0.055) ** 2)   # raised rims along both edges
    floor = 0.0075 * (1 - fade)  # (outside the channel the surface sits at the rim level)
    verts, faces = [], []
    for i in range(nt):
        t = TAU * i / nt; ct, st = math.cos(t), math.sin(t); hrow = Hmap[i % nu]
        for j in range(nv):
            rho = ri + (R0 - ri) * (j / (nv - 1)); yf = -h * prof[j] - hrow[j] * fade[j] - rimb[j] + 0.0 * floor[j]
            verts.append((c[0] + rho * ct, c[1] + yf, c[2] + rho * st))
        for j in range(1, nv - 1):
            rho = ri + (R0 - ri) * (j / (nv - 1))
            verts.append((c[0] + rho * ct, c[1] + h * prof[j], c[2] + rho * st))
    per = nv + (nv - 2)
    def F(i, j): return (i % nt) * per + j                  # front j = 0..nv-1
    def Bk(i, j): return (i % nt) * per + (0 if j == 0 else nv - 1 if j == nv - 1 else nv + j - 1)
    for i in range(nt):
        for j in range(nv - 1):
            faces.append((F(i, j), F(i + 1, j), F(i + 1, j + 1), F(i, j + 1)))
            faces.append((Bk(i, j + 1), Bk(i + 1, j + 1), Bk(i + 1, j), Bk(i, j)))
    mesh_obj("gold-band", verts, faces, G)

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
    P = MET["plat"]
    for rho, rad in ((RR * 0.985, 0.026), (RR * 0.745, 0.026), (RR * 0.95, 0.011), (RR * 0.78, 0.011)):
        torus("plat-rim", c, rho, rad, 0, P)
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
    curve_obj("plat-filigree-back", [[(x, y + 0.032, z) for x, y, z in w] for w in wires], P, 0.0078, res=2)
    bead = sphere_mesh("pbead", 0.011)
    bm_ = [Matrix.Translation(at(x, y, k, -0.004)) for k in range(units) for x, y in ((Wu / 2, -0.058), (0, 0))]
    bm_ += [Matrix.Translation(at(0, RR * 0.12 + 0.032, k)) for k in range(units)]
    scatter("plat-beads", bead, P, bm_)
    gem = bpy.data.meshes.new("gemmesh")
    g = bmesh.new(); bmesh.ops.create_cone(g, cap_ends=True, segments=16, radius1=0.02, radius2=0.0, depth=0.02)
    bmesh.ops.translate(g, verts=g.verts, vec=(0, 0, -0.01))
    top = bmesh.new(); bmesh.ops.create_cone(top, cap_ends=True, segments=16, radius1=0.012, radius2=0.02, depth=0.008)
    bmesh.ops.translate(top, verts=top.verts, vec=(0, 0, 0.004)); t2 = bpy.data.meshes.new("t"); top.to_mesh(t2); g.from_mesh(t2); top.free()
    bmesh.ops.rotate(g, verts=g.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(-math.pi / 2, 3, "X")); g.to_mesh(gem); g.free()
    scatter("plat-gems", gem, GEM, [Matrix.Translation(at(x, 0.026, k, -0.012)) @ Matrix.Scale(0.8, 4) for k in range(units) for x in (Wu * 0.27, Wu * 0.73)])

    def plate(name, cen, rr, tt, outline, depth=0.034, sc=1.0):
        cu = bpy.data.curves.new(name, "CURVE"); cu.dimensions = "2D"
        sp = cu.splines.new("POLY"); sp.points.add(len(outline) - 1)
        for i, (x, y) in enumerate(outline): sp.points[i].co = (x * sc, y * sc, 0, 1)
        sp.use_cyclic_u = True; cu.extrude = depth / 2; cu.bevel_depth = 0.009; cu.bevel_resolution = 3; cu.fill_mode = "BOTH"
        o = link(bpy.data.objects.new(name, cu), P)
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
        plate("fl-rhomb", cen + Vector((0, -0.016, 0)), rr, tt, rhomb, depth=0.018)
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
TIERS = [("bronze", ring_bronze, MET["bronze"]), ("silver", ring_silver, MET["silver"]), ("gold", ring_gold, MET["gold"]), ("diamond", ring_diamond, MET["plat"])]
SPACING = 2.05
FLOAT_Z = 1.25
for i, (tier, fn, metal) in enumerate(TIERS):
    cx = (i - 1.5) * SPACING
    zc = FLOAT_Z  # (no pedestals for now: the rings float)
    COLL[0] = bpy.data.collections.new(f"ring-{tier}"); scene.collection.children.link(COLL[0])
    medallion(f"med-{tier}", Vector((cx, 0, zc)), 0.0, 0.23, metal, "passport", tier)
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
bpy.ops.wm.save_as_mainfile(filepath=OUT.replace(".png", ".blend"))
bpy.ops.render.render(write_still=True)
print("rendered", OUT)
