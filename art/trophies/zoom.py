"""Close-up of one part of a saved render scene.
Run: Blender -b -P art/trophies/zoom.py -- <scene.blend> <out.png> <x> <z> <distance> [size]"""
import bpy, sys
from mathutils import Vector
a = sys.argv[sys.argv.index("--") + 1:]
bpy.ops.wm.open_mainfile(filepath=a[0])
sc = bpy.context.scene; co = sc.camera
x, z, dist = float(a[2]), float(a[3]), float(a[4]); size = int(a[5]) if len(a) > 5 else 700
tgt = Vector((x, 0, z)); co.location = (x + dist * 0.18, -dist, z + dist * 0.12)
co.rotation_euler = (tgt - co.location).to_track_quat("-Z", "Y").to_euler()
co.data.lens = 50; co.data.dof.use_dof = False
sc.render.resolution_x = sc.render.resolution_y = size; sc.cycles.samples = 48
sc.render.filepath = a[1]; bpy.ops.render.render(write_still=True)
