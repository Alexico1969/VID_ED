"""Builds the Slyce Alliance 3D stinger from the Molloy one (same camera, lights, length and cut).

    blender -b assets/source/logo-stinger.blend --python assets/source/slyce-alliance/build_stinger.py

Saves stinger.blend next to this file. Render it with:
    blender -b stinger.blend -o <folder>/f_#### -a
"""
import math
import re
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

HERE = Path(__file__).parent
S = 0.00124  # logo.svg units -> metres
ORIGIN = (925.0, 811.0)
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


chrome = material("Frame (chrome)", (0.62, 0.63, 0.67), 1.0, 0.2)
trim = material("Trim (white)", (0.9, 0.9, 0.95), 0.6, 0.25)
indigo = material("Inlay (indigo)", (0.035, 0.02, 0.13), 0.7, 0.28)
silver = material("Inlay (silver)", (0.66, 0.67, 0.7), 0.9, 0.34)

# The upper inlay runs from indigo to silver, left to right, as in the logo.
nt = indigo.node_tree
ramp = nt.nodes.new("ShaderNodeValToRGB")
el = ramp.color_ramp.elements
el[0].position, el[0].color = 0.24, (0.035, 0.02, 0.13, 1)
el[1].position, el[1].color = 0.92, (0.5, 0.49, 0.56, 1)
el.new(0.55).color = (0.12, 0.09, 0.24, 1)
span = nt.nodes.new("ShaderNodeMapRange")
span.inputs["From Min"].default_value = (230 - ORIGIN[0]) * S
span.inputs["From Max"].default_value = (1620 - ORIGIN[0]) * S
sep = nt.nodes.new("ShaderNodeSeparateXYZ")
where = nt.nodes.new("ShaderNodeTexCoord")
nt.links.new(where.outputs["Object"], sep.inputs[0])
nt.links.new(sep.outputs["X"], span.inputs["Value"])
nt.links.new(span.outputs["Result"], ramp.inputs[0])
face_in = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED").inputs
nt.links.new(ramp.outputs[0], face_in["Base Color"])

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


HIT = 26  # frame the halves lock (0.85 s in the sound)
for half, way, inlay in (("top", -1, indigo), ("bottom", 1, silver)):
    rig = empty(half + "Rig", rush)
    curve(half + "Frame", paths[half + "-outer"], 0.30, 0.03, chrome, rig)
    curve(half + "Trim", paths[half + "-inner"], 0.35, 0.008, trim, rig)
    # The inlay stands proud of the trim, a little smaller, so a white line shows round it.
    face = curve(half + "Inlay", paths[half + "-inner"], 0.38, 0.01, inlay, rig)
    face.data.offset = -0.024
    # Frame and trim go once the inlay covers the picture, so they don't show as it passes the
    # camera; the inlay goes just after the cut, on the hit in the sound.
    for part, gone in (("Frame", 69), ("Trim", 69), ("Inlay", 73)):
        hide = bpy.data.objects[half + part]
        for f, v in ((1, False), (gone, True)):
            hide.hide_render = v
            hide.keyframe_insert("hide_render", frame=f)
    # In from its own side, spinning along its length; a little too far, then back.
    off = Vector((way * 9.0, way * -0.9, 0))
    key(rig, "location", [(1, off), (5, off), (HIT, Vector((-way * 0.06, 0, 0))), (HIT + 5, Vector((0, 0, 0)))])
    ease(rig, {5: ("QUAD", "EASE_IN"), HIT: ("SINE", "EASE_OUT")})
    key(rig, "rotation_euler", [(1, (way * 2 * math.pi, 0, 0)), (5, (way * 2 * math.pi, 0, 0)), (HIT, (0, 0, 0))])

# The rush: turn the S upright so the long bar of its lower half fills the frame at the cut.
cam = scene.camera.location
home = Vector((cam.x, cam.y - 0.02, 0))
TURN = math.radians(-8)
spot = world(800, 1270)
end = Vector((cam.x, cam.y, 0)) - Matrix.Rotation(TURN, 3, "Z") @ spot
key(rush, "location", [
    (1, home), (HIT - 1, home),
    (HIT, home + Vector((0.03, -0.035, 0.05))), (HIT + 2, home + Vector((-0.022, 0.024, 0))),
    (HIT + 4, home + Vector((0.012, -0.01, 0))), (HIT + 6, home),
    (56, home + Vector((0, 0, 0.3))),
    (66, end + Vector((0, 0, 4.85))), (74, end + Vector((0, 0, 5.33))),
])
ease(rush, {56: ("QUAD", "EASE_IN")})
key(rush, "rotation_euler", [(1, (0, 0, 0)), (HIT + 6, (0, 0, 0)), (56, (0.0, -0.14, 0)), (66, (0, 0, TURN)), (74, (0, 0, TURN))])
ease(rush, {})
for f in fcurves(rush):
    for k in f.keyframe_points:
        if round(k.co[0]) == 56:
            k.interpolation, k.easing = "QUAD", "EASE_IN"

# --- Light it blue-violet ------------------------------------------------------------------
lights = {o.name: o for o in scene.objects if o.type == "LIGHT"}
lights["Rim"].data.color = (0.22, 0.2, 1.0)
lights["Rim"].data.energy = 1700
lights["Fill"].data.color = (0.5, 0.62, 1.0)
lights["Fill"].data.energy = 260
lights["Key"].data.color = (0.95, 0.97, 1.0)

# A flash in the middle of the S on the hit.
flash = bpy.data.objects.new("Lock", bpy.data.lights.new("Lock", "POINT"))
flash.data.color = (0.45, 0.45, 1.0)
flash.data.shadow_soft_size = 0.05
flash.location = world(925, 811) + Vector((0, 0, 0.75))
scene.collection.objects.link(flash)
for f, e in ((HIT - 1, 0), (HIT, 420), (HIT + 3, 140), (HIT + 10, 0)):
    flash.data.energy = e
    flash.data.keyframe_insert("energy", frame=f)


def glow(mat, color, keys):
    s = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED").inputs
    s["Emission Color"].default_value = (*color, 1)
    for f, v in keys:
        s["Emission Strength"].default_value = v
        s["Emission Strength"].keyframe_insert("default_value", frame=f)


# The white line lights up on the hit, and again on the rush.
glow(trim, (0.55, 0.6, 1.0), ((HIT - 1, 0.6), (HIT + 1, 6), (HIT + 14, 1.1), (57, 1.1), (66, 3), (74, 3)))
glow(indigo, (0.06, 0.03, 0.6), ((HIT - 1, 0.1), (HIT + 1, 1.2), (HIT + 14, 0.06), (74, 0.06)))
glow(silver, (0.12, 0.1, 0.75), ((57, 0), (66, 0.45), (74, 0.7)))
for look in ("AgX - Punchy", "Punchy"):
    try:
        scene.view_settings.look = look
        break
    except TypeError:
        pass
print("look:", scene.view_settings.look)

# The picture behind dims to a very dark indigo instead of black.
dim = next(m for m in bpy.data.materials if m.name == "Backdrop Dim")
em = next(n for n in dim.node_tree.nodes if n.type == "EMISSION")
em.inputs["Color"].default_value = (0.001, 0.0015, 0.008, 1)

scene.name = "Slyce Alliance Stinger"
scene.render.filepath = "//render/f_"
bpy.ops.wm.save_as_mainfile(filepath=str(HERE / "stinger.blend"), compress=True)
print("SAVED")
