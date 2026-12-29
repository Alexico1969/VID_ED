"""Builds the F0rced Entry 3D stinger from the Molloy one (same camera, lights, length and cut).

    blender -b assets/source/logo-stinger.blend --python assets/source/forced-entry/build_stinger.py

Saves stinger.blend next to this file. Render it with:
    blender -b stinger.blend -o <folder>/f_#### -a
"""
import math
import re
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

HERE = Path(__file__).parent
S = 0.00178  # logo.svg units -> metres
ORIGIN = (497.0, 492.0)
scene = bpy.context.scene


def world(x, y):
    return Vector(((x - ORIGIN[0]) * S, -(y - ORIGIN[1]) * S, 0))


# --- Clear out the Molloy logo, keep camera, lights and backdrop -------------------------
for o in list(scene.objects):
    if o.type == "CURVE" or o.name == "LogoRig":
        bpy.data.objects.remove(o, do_unlink=True)
bpy.ops.outliner.orphans_purge(do_recursive=True)


def material(name, color, metallic, rough, glow=None, strength=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Metallic"].default_value = metallic
    b.inputs["Roughness"].default_value = rough
    b.inputs["Coat Weight"].default_value = 0.5
    if glow:
        b.inputs["Emission Color"].default_value = (*glow, 1)
        b.inputs["Emission Strength"].default_value = strength
    return m


ivory = material("Flame (ivory)", (0.86, 0.78, 0.62), 0.75, 0.26)
steel = material("Blade (steel)", (0.8, 0.78, 0.75), 0.8, 0.3)
dark = material("Hilt (dark steel)", (0.34, 0.32, 0.3), 0.85, 0.32)

svg = (HERE / "logo.svg").read_text()
paths = dict(re.findall(r'<path id="([^"]+)" d="([^"]+)"', svg))


def curve(name, d, depth, bevel, mat, parent, z=0.0):
    """An extruded, bevelled outline from an SVG path (absolute M, L, C, Z only)."""
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions = "2D"
    cu.fill_mode = "BOTH"
    cu.extrude = depth / 2 - bevel
    cu.bevel_depth = bevel
    cu.bevel_resolution = 3
    cu.offset = -bevel  # keep the outline the original size
    cu.resolution_u = 16
    pts = []
    for cmd, args in re.findall(r"([MLCZ])([^MLCZ]*)", d):
        n = [float(v) for v in re.findall(r"-?\d+\.?\d*", args)]
        xy = [world(n[i], n[i + 1]) for i in range(0, len(n), 2)]
        if cmd == "M":
            pts = [[xy[0], xy[0], xy[0]]]
        elif cmd == "L":
            pts.append([xy[0], xy[0], xy[0]])
        elif cmd == "C":
            pts[-1][2] = xy[0]
            pts.append([xy[1], xy[2], xy[2]])
        else:
            if (pts[-1][1] - pts[0][1]).length < 1e-4:
                pts[0][0] = pts.pop()[0]
            sp = cu.splines.new("BEZIER")
            sp.use_cyclic_u = True
            sp.bezier_points.add(len(pts) - 1)
            for bp, (h1, co, h2) in zip(sp.bezier_points, pts):
                bp.handle_left_type = bp.handle_right_type = "FREE"
                bp.co, bp.handle_left, bp.handle_right = co, h1, h2
    o = bpy.data.objects.new(name, cu)
    cu.materials.append(mat)
    scene.collection.objects.link(o)
    o.parent = parent
    o.location.z = z
    return o


def empty(name, parent=None):
    o = bpy.data.objects.new(name, None)
    scene.collection.objects.link(o)
    o.parent = parent
    return o


rush = empty("Rush")  # everything: the shake on the hit and the rush at the camera
flame = empty("FlameRig", rush)
curve("Flame", paths["flame"], 0.30, 0.014, ivory, flame)

P0, P1 = (143, 580), (871, 934)
LEN = math.dist(P0, P1)
axis = Vector((P1[0] - P0[0], -(P1[1] - P0[1]), 0)).normalized()


def blade(name, parent, flip, z):
    """A blade with a ridge down the middle: a diamond cross-section along its length."""
    side = Vector((-axis.y, axis.x, 0))
    verts, faces = [], []
    xs = [142, 660] + [660 + (LEN - 660) * i / 14 for i in range(1, 15)]
    base = world(*P0)
    for x in xs:
        u = max(0.0, (x - 660) / (LEN - 660))
        k = math.sqrt(max(0.0, 1 - u**1.6)) if u < 1 else 0.004
        c = base + axis * x * S
        w, h = 29 * S * k, 0.062 * max(k, 0.02)
        e = h * 0.22  # flat edge, so it catches a highlight
        for off, zz in ((-w, e), (0, h), (w, e), (w, -e), (0, -h), (-w, -e)):
            p = c + side * off + Vector((0, 0, zz))
            verts.append((-p.x if flip else p.x, p.y, p.z))
    n = 6
    for i in range(len(xs) - 1):
        for j in range(n):
            a, b = i * n + j, i * n + (j + 1) % n
            faces.append((a, b, b + n, a + n))
    faces += [tuple(range(n)), tuple(range(len(verts) - n, len(verts)))]
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.materials.append(steel)
    o = bpy.data.objects.new(name, me)
    scene.collection.objects.link(o)
    o.parent = parent
    o.location.z = z
    bpy.context.view_layer.objects.active = o
    o.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.object.mode_set(mode="OBJECT")
    o.select_set(False)


def key(o, path, frames, interp="BEZIER"):
    for f, v in frames:
        setattr(o, path, v)
        o.keyframe_insert(path, frame=f)


def fcurves(o):
    ad = o.animation_data
    return [f for l in ad.action.layers for st in l.strips for b in st.channelbags
            if b.slot == ad.action_slot for f in b.fcurves]


def ease(o, kinds):
    """Interpolation per keyframe: {frame: (interpolation, easing)}."""
    for f in fcurves(o):
        for k in f.keyframe_points:
            i, e = kinds.get(round(k.co[0]), ("LINEAR", "AUTO"))
            k.interpolation, k.easing = i, e


HIT = 26  # frame the swords meet (0.85 s in the sound)
for name, flip, z in (("swordL", False, 0.17), ("swordR", True, 0.27)):
    rig = empty(name + "Rig", rush)
    curve(name + "Hilt", paths[name + "-hilt"], 0.10, 0.012, dark, rig, z)
    curve(name + "Guard", paths[name + "-guard"], 0.15, 0.012, dark, rig, z)
    blade(name + "Blade", rig, flip, z)
    way = Vector((-axis.x if flip else axis.x, axis.y, 0))
    # Thrust in along the blade from off screen, drive a little too far, spring back.
    key(rig, "location", [(1, -way * 5.5), (12, -way * 5.5), (HIT, way * 0.07), (HIT + 4, way * 0)])
    ease(rig, {12: ("CUBIC", "EASE_IN"), HIT: ("SINE", "EASE_OUT")})

# The flame spins in from the distance, as the Molloy logo does.
key(flame, "location", [(1, Vector((0.6, 0.3, -45))), (HIT, Vector((0, 0, 0)))])
key(flame, "rotation_euler", [(1, (0.436, -4 * math.pi, -0.175)), (HIT, (0, 0, 0))])
ease(flame, {1: ("EXPO", "EASE_OUT")})

# The rush: turn the tall tongue of the flame sideways so it fills the frame at the cut.
cam = scene.camera.location
home = Vector((cam.x, cam.y - 0.02, 0))
TURN = math.radians(-99)
spot = world(537, 218)
end = Vector((cam.x, cam.y, 0)) - Matrix.Rotation(TURN, 3, "Z") @ spot
key(rush, "location", [
    (1, home), (HIT - 1, home),
    (HIT, home + Vector((0.03, -0.035, 0.05))), (HIT + 2, home + Vector((-0.022, 0.024, 0))),
    (HIT + 4, home + Vector((0.012, -0.01, 0))), (HIT + 6, home),
    (56, home + Vector((0, 0, 0.3))),
    (66, end + Vector((0, 0, 4.85))), (74, end + Vector((0, 0, 5.75))),
])
ease(rush, {56: ("QUAD", "EASE_IN")})
key(rush, "rotation_euler", [(1, (0, 0, 0)), (56, (0, 0, 0)), (66, (0, 0, TURN)), (74, (0, 0, TURN))])
ease(rush, {})
for f in fcurves(rush):
    for k in f.keyframe_points:
        if round(k.co[0]) == 56:
            k.interpolation, k.easing = "QUAD", "EASE_IN"

# --- Light it red ------------------------------------------------------------------------
lights = {o.name: o for o in scene.objects if o.type == "LIGHT"}
lights["Rim"].data.color = (1.0, 0.05, 0.02)
lights["Rim"].data.energy = 1500
lights["Fill"].data.color = (1.0, 0.16, 0.1)
lights["Fill"].data.energy = 200
lights["Key"].data.color = (1.0, 0.95, 0.86)

# A flash where the blades cross, on the hit.
flash = bpy.data.objects.new("Clash", bpy.data.lights.new("Clash", "POINT"))
flash.data.color = (1.0, 0.55, 0.25)
flash.data.shadow_soft_size = 0.05
flash.location = world(497, 752) + Vector((0, 0, 0.75))
scene.collection.objects.link(flash)
for f, e in ((HIT - 1, 0), (HIT, 260), (HIT + 3, 90), (HIT + 9, 0)):
    flash.data.energy = e
    flash.data.keyframe_insert("energy", frame=f)

# The flame ignites on the hit, cools, then goes red-hot as it fills the frame at the cut.
hot = next(n for n in ivory.node_tree.nodes if n.type == "BSDF_PRINCIPLED").inputs
hot["Emission Color"].default_value = (1.0, 0.085, 0.012, 1)
COOL = (0.86, 0.78, 0.62, 1)
RED = (0.30, 0.012, 0.0, 1)  # dark under the glow, or it washes out to pink
hot["Emission Color"].default_value = (1.0, 0.05, 0.0, 1)
for f, v, base in ((HIT - 1, 0, COOL), (HIT + 1, 0.9, (0.6, 0.12, 0.02, 1)), (HIT + 6, 0.55, RED),
                   (HIT + 20, 0, COOL), (57, 0, COOL), (65, 0.8, RED), (74, 1.1, RED)):
    hot["Emission Strength"].default_value = v
    hot["Emission Strength"].keyframe_insert("default_value", frame=f)
    hot["Base Color"].default_value = base
    hot["Base Color"].keyframe_insert("default_value", frame=f)
for look in ("AgX - Punchy", "Punchy"):
    try:
        scene.view_settings.look = look
        break
    except TypeError:
        pass
print("look:", scene.view_settings.look)

# The picture behind dims to a very dark red instead of black.
dim = next(m for m in bpy.data.materials if m.name == "Backdrop Dim")
em = next(n for n in dim.node_tree.nodes if n.type == "EMISSION")
em.inputs["Color"].default_value = (0.012, 0.0, 0.0, 1)

scene.name = "F0rced Entry Stinger"
scene.render.filepath = "//render/f_"
bpy.ops.wm.save_as_mainfile(filepath=str(HERE / "stinger.blend"), compress=True)
print("SAVED")
