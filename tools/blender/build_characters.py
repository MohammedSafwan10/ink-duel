"""Builds the two duelists and the animation library from the CC0 Quaternius rig.

Run:  npm run assets
Out:  public/models/{hero,rival,anims}.glb
"""
import math
import os
import random

import bmesh
import bpy
from mathutils import Vector, noise
from mathutils.bvhtree import BVHTree

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC = os.path.join(ROOT, "assets-src", "UAL1.glb")
OUT = os.path.join(ROOT, "public", "models")

CLIPS = [
    "A_TPose", "Idle_Loop", "Sword_Idle", "Walk_Loop",
    "Jog_Fwd_Loop", "Jog_Bwd_Loop", "Jog_Left_Loop", "Jog_Right_Loop",
    "Jump_Start", "Jump_Loop", "Jump_Land", "Death01", "Hit_Chest", "Celebration",
]

VARIANTS = {
    "hero": dict(seed=7, kimono=0.50, hakama=0.16, obi=0.07, knot_lift=0.075, ragged=0.035, scabbard=True),
    "rival": dict(seed=21, kimono=0.30, hakama=0.22, obi=0.55, knot_lift=0.045, ragged=0.006, scabbard=True, headband=True),
}


def smooth01(a, b, x):
    t = min(1.0, max(0.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def material(name, grey):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (grey, grey, grey, 1)
    bsdf.inputs["Roughness"].default_value = 1.0
    m.use_backface_culling = False
    return m


def load():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=SRC)
    arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    body = bpy.data.objects["Mannequin"]
    for o in list(bpy.data.objects):
        if o not in (arm, body):
            bpy.data.objects.remove(o)
    arm.animation_data_clear()
    for pb in arm.pose.bones:
        pb.matrix_basis.identity()
    bpy.context.view_layer.update()
    return arm, body


def activate(obj):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def smooth_body(body):
    """Voxel remesh hides the mannequin's joint seams; weights come from the original."""
    src = body
    new = src.copy()
    new.data = src.data.copy()
    new.name = "Remesh"
    bpy.context.collection.objects.link(new)
    new.modifiers.clear()
    world = new.matrix_world.copy()
    new.parent = None
    new.matrix_world = world
    activate(new)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    new.data.remesh_voxel_size = 0.011
    bpy.ops.object.voxel_remesh()
    new.vertex_groups.clear()
    for g in src.vertex_groups:
        new.vertex_groups.new(name=g.name)
    mod = new.modifiers.new("dt", "DATA_TRANSFER")
    mod.object = src
    mod.use_vert_data = True
    mod.data_types_verts = {"VGROUP_WEIGHTS"}
    mod.vert_mapping = "POLYINTERP_NEAREST"
    mod.layers_vgroup_select_src = "ALL"
    mod.layers_vgroup_select_dst = "NAME"
    bpy.ops.object.modifier_apply(modifier=mod.name)
    sm = new.modifiers.new("s", "SMOOTH")
    sm.iterations = 4
    sm.factor = 0.6
    bpy.ops.object.modifier_apply(modifier=sm.name)
    dec = new.modifiers.new("d", "DECIMATE")
    dec.ratio = 0.22
    bpy.ops.object.modifier_apply(modifier=dec.name)
    return new


class Builder:
    def __init__(self, arm):
        self.arm = arm
        self.parts = []

    def finish(self, obj, mat):
        obj.data.materials.clear()
        obj.data.materials.append(mat)
        for p in obj.data.polygons:
            p.use_smooth = True
            p.material_index = 0
        obj.modifiers.clear()
        obj.parent = self.arm
        obj.matrix_parent_inverse = self.arm.matrix_world.inverted()
        mod = obj.modifiers.new("Armature", "ARMATURE")
        mod.object = self.arm
        self.parts.append(obj)
        return obj

    def mesh(self, name, verts, faces, weights, mat):
        me = bpy.data.meshes.new(name)
        me.from_pydata(verts, [], faces)
        me.update()
        ob = bpy.data.objects.new(name, me)
        bpy.context.collection.objects.link(ob)
        groups = {}
        for i, w in enumerate(weights):
            total = sum(w.values()) or 1.0
            top = sorted(w.items(), key=lambda kv: -kv[1])[:4]
            total = sum(v for _, v in top) or 1.0
            for bone, v in top:
                if v <= 1e-4:
                    continue
                g = groups.get(bone) or groups.setdefault(bone, ob.vertex_groups.new(name=bone))
                g.add([i], v / total, "REPLACE")
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(me)
        bm.free()
        return self.finish(ob, mat)

    def loft(self, name, rings, weight_fn, mat, segs=20, cap_start=False, cap_end=False):
        """rings: list of callables(angle) -> Vector."""
        verts, weights, faces = [], [], []
        for ri, ring in enumerate(rings):
            for s in range(segs):
                v = ring(2 * math.pi * s / segs)
                verts.append(v)
                weights.append(weight_fn(v, ri / (len(rings) - 1)))
        for ri in range(len(rings) - 1):
            for s in range(segs):
                a = ri * segs + s
                b = ri * segs + (s + 1) % segs
                faces.append((a, b, b + segs, a + segs))
        if cap_start:
            faces.append(tuple(range(segs - 1, -1, -1)))
        if cap_end:
            base = (len(rings) - 1) * segs
            faces.append(tuple(range(base, base + segs)))
        return self.mesh(name, verts, faces, weights, mat)

    def tube(self, name, points, radii, bone, mat, segs=8):
        rings = []
        for i, (p, r) in enumerate(zip(points, radii)):
            d = (points[min(i + 1, len(points) - 1)] - points[max(i - 1, 0)]).normalized()
            u = d.orthogonal().normalized()
            w = d.cross(u)
            rings.append(lambda a, p=p, u=u, w=w, r=r: p + (u * math.cos(a) + w * math.sin(a)) * r)
        return self.loft(name, rings, lambda v, t: {bone: 1.0}, mat, segs, True, True)

    def shell(self, name, source, keep, offset, mat, jag=0.0, seed=0):
        """Copy the faces of `source` that pass keep(centre), pushed out along normals."""
        ob = source.copy()
        ob.data = source.data.copy()
        ob.name = name
        bpy.context.collection.objects.link(ob)
        ob.data.transform(source.matrix_world)
        ob.parent = None
        ob.matrix_world.identity()
        bm = bmesh.new()
        bm.from_mesh(ob.data)
        bm.normal_update()
        drop = [f for f in bm.faces if not keep(f.calc_center_median())]
        bmesh.ops.delete(bm, geom=drop, context="FACES")
        bm.normal_update()
        for v in bm.verts:
            v.co += v.normal * offset
            if jag and v.is_boundary:
                v.co.z += noise.noise(v.co * 23 + Vector((seed, 0, 0))) * jag
        bm.to_mesh(ob.data)
        bm.free()
        return self.finish(ob, mat)


def side_bone(name, x):
    return f"{name}_{'l' if x > 0 else 'r'}"


def jacket(b, body, v, mat):
    def torso(c):
        return 0.99 < c.z < 1.535 and abs(c.x) < 0.235 and not v_neck(c)

    def v_neck(c):
        if c.y > 0:
            return c.z > 1.515
        return c.z > 1.33 and abs(c.x) < (c.z - 1.33) * 0.36

    b.shell("jacket", body, torso, 0.024, mat, v["ragged"] * 0.4, v["seed"])

    # collar bands cross at the chest, like a kimono
    bvh = BVHTree.FromObject(body, bpy.context.evaluated_depsgraph_get())

    def front(x, z):
        hit = bvh.ray_cast(Vector((x, -1, z)), Vector((0, 1, 0)))[0]
        return Vector((x, (hit.y if hit else -0.09) - 0.034, z))

    for sx in (1, -1):
        pts = []
        for i in range(9):
            t = i / 8
            pts.append(front(sx * (0.082 * (1 - t) - 0.035 * t), 1.505 - 0.36 * t))
        b.tube("collar", pts, [0.016] * len(pts), "spine_02" if sx > 0 else "spine_03", material("collar", 0.8))


def sleeves(b, v, mat):
    rnd = random.Random(v["seed"])
    for sx in (1, -1):
        rings = []
        n = 18
        for i in range(n):
            t = i / (n - 1)
            x = 0.165 + 0.43 * t
            flare = smooth01(0.0, 1.0, t)
            r_front = 0.074 + 0.030 * flare
            r_back = 0.076 + 0.085 * flare ** 1.6
            r_up = 0.070 + 0.016 * flare
            r_down = 0.078 + 0.055 * flare ** 1.4

            def ring(a, x=x, t=t, r_front=r_front, r_back=r_back, r_up=r_up, r_down=r_down, sx=sx):
                c, s = math.cos(a), math.sin(a)
                y = 0.062 + c * (r_back if c > 0 else r_front)
                z = 1.438 + s * (r_up if s > 0 else r_down)
                wobble = 1 + 0.05 * math.sin(a * 5 + x * 31) * t
                xx = x
                if t == 1:
                    xx += rnd.uniform(-1, 1) * v["ragged"] * 0.7
                return Vector((sx * xx, (y - 0.062) * wobble + 0.062, (z - 1.438) * wobble + 1.438))

            rings.append(ring)

        def weights(p, t, sx=sx):
            x = abs(p.x)
            low = smooth01(0.41, 0.52, x)
            root = 1 - smooth01(0.17, 0.28, x)
            return {
                side_bone("lowerarm", sx): low,
                side_bone("upperarm", sx): (1 - low) * (1 - root * 0.65),
                side_bone("clavicle", sx): root * 0.45,
                "spine_03": root * 0.2,
            }

        b.loft("sleeve", rings, weights, mat, 32)


def leg_weights(z, sx, inner=0.0):
    pel = smooth01(0.80, 1.00, z)
    calf = 1 - smooth01(0.44, 0.62, z)
    w = {
        "pelvis": pel + inner * 0.35 * smooth01(0.6, 0.9, z),
        side_bone("calf", sx): (1 - pel) * calf,
        side_bone("thigh", sx): (1 - pel) * (1 - calf),
    }
    return w


def hakama(b, v, mat):
    def pleat(a):
        return 1 + 0.085 * math.copysign(abs(math.sin(a * 6)) ** 0.5, math.sin(a * 6))

    # hips
    rings = []
    for z, rx, ry in ((1.075, 0.150, 0.124), (1.02, 0.166, 0.138), (0.95, 0.190, 0.152),
                      (0.88, 0.200, 0.160), (0.82, 0.190, 0.150)):
        rings.append(lambda a, z=z, rx=rx, ry=ry: Vector(
            (math.cos(a) * rx * pleat(a), 0.012 + math.sin(a) * ry * pleat(a), z)))

    def hip_weights(p, t):
        pel = smooth01(0.78, 1.0, p.z)
        side = smooth01(-0.09, 0.09, p.x)
        return {"pelvis": pel, "thigh_l": (1 - pel) * side, "thigh_r": (1 - pel) * (1 - side)}

    b.loft("hips", rings, hip_weights, mat, 48)

    for sx in (1, -1):
        rings = []
        n = 24
        for i in range(n):
            t = i / (n - 1)
            z = 0.93 - 0.80 * t
            rx = 0.098 + 0.070 * t
            ry = 0.130 + 0.055 * t
            cx = sx * (0.090 + 0.042 * t)
            cy = 0.012 + 0.012 * t

            def ring(a, z=z, rx=rx, ry=ry, cx=cx, cy=cy, t=t):
                p = pleat(a + 0.2)
                zz = z
                if t == 1:
                    zz += noise.noise(Vector((a * 3, cx * 9, v["seed"]))) * v["ragged"]
                return Vector((cx + math.cos(a) * rx * p, cy + math.sin(a) * ry * p, zz))

            rings.append(ring)
        b.loft("leg", rings,
               lambda p, t, sx=sx: leg_weights(p.z, sx, 1 - smooth01(0.0, 0.08, abs(p.x))),
               mat, 48)


def obi(b, v, mat):
    def band(z, rx, ry):
        return lambda a: Vector((math.cos(a) * rx, 0.012 + math.sin(a) * ry, z))

    rings = [band(1.035, 0.176, 0.150), band(1.05, 0.186, 0.160), band(1.10, 0.180, 0.152),
             band(1.115, 0.166, 0.140)]
    b.loft("obi", rings, lambda p, t: {"spine_01": 0.4, "pelvis": 0.6}, mat, 32)
    for dx, length in ((-0.035, 0.27), (0.03, 0.21)):
        pts = [Vector((dx + dx * i * 0.3, -0.158 - 0.012 * i, 1.07 - length * i / 4)) for i in range(5)]
        b.tube("tie", pts, [0.020, 0.018, 0.016, 0.015, 0.012], "pelvis", mat, 6)


def head_and_skin(b, body, mannequin, v):
    skin = material("skin", 0.74)
    hair = material("hair", 0.015)
    ink = material("feature", 0.01)

    def keep(c):
        head_neck = c.z > 1.44 and abs(c.x) < 0.14
        arm = 0.47 < abs(c.x) < 0.725 and c.z > 1.2
        return head_neck or arm

    b.shell("skin", body, keep, 0.0, skin)
    b.shell("hands", mannequin, lambda c: abs(c.x) >= 0.712 and c.z > 1.2, 0.0, skin)
    wrap = material("wrap", 0.1)
    b.shell("wraps", body, lambda c: 0.575 < abs(c.x) < 0.718 and c.z > 1.2, 0.006, wrap)
    b.shell("tabi", body, lambda c: c.z < 0.17, 0.008, material("tabi", 0.6))

    bvh = BVHTree.FromObject(body, bpy.context.evaluated_depsgraph_get())
    top = max((body.matrix_world @ p.co).z for p in body.data.vertices if abs(p.co.x) < 0.05)
    eye_z = top - 0.118

    def face(x, z, lift=0.002):
        hit = bvh.ray_cast(Vector((x, -1, z)), Vector((0, 1, 0)))[0]
        return Vector((x, (hit.y if hit else -0.1) - lift, z))

    for sx in (1, -1):
        b.tube("eye", [face(sx * 0.018, eye_z), face(sx * 0.031, eye_z + 0.004), face(sx * 0.046, eye_z + 0.001)],
               [0.002, 0.0048, 0.0015], "Head", ink, 6)
        b.tube("brow", [face(sx * 0.012, eye_z + 0.018, 0.004), face(sx * 0.032, eye_z + 0.029, 0.005),
                        face(sx * 0.058, eye_z + 0.026, 0.003)], [0.0042, 0.005, 0.0015], "Head", hair, 6)
    b.tube("nose", [face(0.0, eye_z + 0.004, -0.004), face(0.0, eye_z - 0.026, 0.008),
                    face(0.0, eye_z - 0.038, 0.014), face(0.0, eye_z - 0.046, -0.002)],
           [0.004, 0.007, 0.010, 0.004], "Head", skin, 8)
    b.tube("mouth", [face(-0.022, eye_z - 0.068), face(0.0, eye_z - 0.065, 0.003), face(0.022, eye_z - 0.068)],
           [0.0015, 0.0038, 0.0015], "Head", ink, 6)

    def scalp(c):
        if c.z < eye_z - 0.075 or abs(c.x) > 0.13:
            return False
        front = -c.y > 0.045
        side = abs(c.x) > 0.062
        if front and c.z < eye_z + 0.064:
            return False
        if c.y < 0.01 and side and c.z < eye_z + 0.02:
            return False
        return c.y > -0.02 or c.z > eye_z + 0.02

    b.shell("hair", body, scalp, 0.011, hair, 0.006, v["seed"])

    back = bvh.ray_cast(Vector((0, 1, eye_z + 0.07)), Vector((0, -1, 0)))[0]
    base = Vector((0, (back.y if back else 0.08) - 0.01, eye_z + 0.085))
    lift = v["knot_lift"]
    knot = base + Vector((0, 0.035, lift))
    b.tube("knot", [base, base + Vector((0, 0.026, lift * 0.55)), knot], [0.030, 0.021, 0.020], "Head", hair, 12)
    bun = [knot + Vector((0, 0.012 * i, 0.004 * i)) for i in range(-2, 3)]
    b.tube("bun", bun, [0.016, 0.034, 0.040, 0.032, 0.012], "Head", hair, 14)
    b.tube("cord", [knot + Vector((0, -0.022, -0.008)), knot + Vector((0, -0.006, -0.003))], [0.026, 0.026],
           "Head", material("collar", 0.8), 12)
    rnd = random.Random(v["seed"] * 3)
    for _ in range(9):
        side = rnd.uniform(-1, 1)
        length = rnd.uniform(0.12, 0.23)
        start = knot + Vector((side * 0.012, 0.028, 0.004))
        mid = start + Vector((side * 0.035, length * 0.45, rnd.uniform(0.0, 0.028)))
        low = start + Vector((side * 0.055, length * 0.65, -length * 0.4))
        end = start + Vector((side * 0.065, length * 0.62, -length * 0.95))
        b.tube("tail", [start, mid, low, end], [0.017, 0.014, 0.008, 0.001], "Head", hair, 7)
    if v.get("headband"):
        band = material("obi", v["obi"])
        z = eye_z + 0.056
        pts = []
        for i in range(25):
            a = 2 * math.pi * i / 24
            d = Vector((math.sin(a), -math.cos(a), 0))
            hit = bvh.ray_cast(Vector((0, 0.01, z)) + d * 0.4, -d)[0]
            pts.append((hit if hit else d * 0.1 + Vector((0, 0, z))) + d * 0.015)
        b.tube("band", pts, [0.013] * len(pts), "Head", band, 8)
        tie = pts[12]
        for sx in (1, -1):
            b.tube("ribbon", [tie, tie + Vector((sx * 0.05, 0.08, -0.04)), tie + Vector((sx * 0.07, 0.11, -0.17))],
                   [0.016, 0.014, 0.004], "Head", band, 6)
    for sx in (1, -1):
        a = face(sx * 0.05, eye_z + 0.075, 0.012)
        mid = Vector((sx * 0.092, a.y + 0.012, eye_z + 0.01))
        end = Vector((sx * 0.098, a.y + 0.03, eye_z - 0.075))
        b.tube("lock", [a, mid, end], [0.011, 0.007, 0.001], "Head", hair, 5)


def hem(b, v, mat):
    """The jacket's skirt below the sash, open at the front."""
    verts, weights, faces = [], [], []
    segs, rows = 40, 6
    for r in range(rows):
        t = r / (rows - 1)
        z = 1.07 - 0.21 * t
        for s in range(segs + 1):
            a = -math.pi / 2 + 0.34 + (2 * math.pi - 0.68) * s / segs
            fold = 1 + 0.045 * math.sin(a * 9) * t
            p = Vector((math.cos(a) * (0.180 + 0.055 * t) * fold, 0.012 + math.sin(a) * (0.155 + 0.050 * t) * fold, z))
            if r == rows - 1:
                p.z += noise.noise(Vector((a * 4, v["seed"], 0))) * v["ragged"]
            verts.append(p)
            side = smooth01(-0.1, 0.1, p.x)
            leg = 0.75 * t
            weights.append({"pelvis": 1 - leg, "thigh_l": leg * side, "thigh_r": leg * (1 - side)})
    for r in range(rows - 1):
        for s in range(segs):
            i = r * (segs + 1) + s
            faces.append((i, i + 1, i + segs + 2, i + segs + 1))
    b.mesh("hem", verts, faces, weights, mat)


def paint(parts, seed):
    """Bake ambient shadow and brush-like folds into vertex colours."""
    verts, polys = [], []
    for o in parts:
        base = len(verts)
        verts += [v.co.copy() for v in o.data.vertices]
        polys += [[base + i for i in p.vertices] for p in o.data.polygons]
    bvh = BVHTree.FromPolygons(verts, polys)
    rnd = random.Random(seed)
    rays = []
    while len(rays) < 24:
        d = Vector((rnd.uniform(-1, 1), rnd.uniform(-1, 1), rnd.uniform(-1, 1)))
        if 0.2 < d.length < 1:
            rays.append(d.normalized())
    for o in parts:
        name = o.data.materials[0].name
        cloth = name in ("kimono", "hakama")
        normals = [n.vector.copy() for n in o.data.vertex_normals]
        values = []
        for i, vert in enumerate(o.data.vertices):
            p, n = vert.co, normals[i]
            hits = total = 0
            for d in rays:
                if d.dot(n) > 0.15:
                    total += 1
                    hits += bvh.ray_cast(p + n * 0.006, d, 0.16)[0] is not None
            shade = 1 - 0.45 * (hits / total if total else 0)
            if cloth:
                around = math.atan2(p.y, p.x - (0.1 if p.x > 0 else -0.1))
                streak = noise.noise(Vector((around * 5.5, p.z * 2.2, p.x * 7 + seed)))
                shade *= 1 - smooth01(0.12, 0.45, streak) * 0.34
                shade *= 0.93 + 0.07 * noise.noise(p * 30)
                if p.z < 0.3:
                    shade *= 0.72 + 0.28 * smooth01(0.1, 0.3, p.z + noise.noise(p * 14) * 0.06)
            values.append(max(0.25, min(1.0, shade)))
        attr = o.data.color_attributes.get("Color") or o.data.color_attributes.new("Color", "FLOAT_COLOR", "POINT")
        for i, s in enumerate(values):
            attr.data[i].color = (s, s, s, 1)
        o.data.color_attributes.active_color = attr


def scabbard(b):
    mat = material("lacquer", 0.03)
    pts = [Vector((0.17, -0.14, 1.09)), Vector((0.23, 0.10, 0.99)), Vector((0.28, 0.34, 0.87)),
           Vector((0.31, 0.50, 0.79))]
    b.tube("saya", pts, [0.023, 0.024, 0.022, 0.018], "pelvis", mat, 8)
    b.tube("grip", [Vector((0.17, -0.14, 1.09)), Vector((0.125, -0.30, 1.165))], [0.019, 0.019], "pelvis",
           material("collar", 0.8), 8)


def export(path, objects, animations):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.export_scene.gltf(
        filepath=path, export_format="GLB", use_selection=True, export_apply=False,
        export_animations=animations, export_animation_mode="ACTIONS",
        export_skins=True, export_yup=True, export_texcoords=True,
        export_vertex_color="ACTIVE",
    )


def build(name, v):
    arm, mannequin = load()
    body = smooth_body(mannequin)
    b = Builder(arm)
    kimono = material("kimono", v["kimono"])
    dark = material("hakama", v["hakama"])
    jacket(b, body, v, kimono)
    sleeves(b, v, kimono)
    hakama(b, v, dark)
    obi(b, v, material("obi", v["obi"]))
    head_and_skin(b, body, mannequin, v)
    hem(b, v, kimono)
    if v["scabbard"]:
        scabbard(b)
    bpy.data.objects.remove(body)
    bpy.data.objects.remove(mannequin)
    paint(b.parts, v["seed"])

    # one mesh per material keeps draw calls low
    by_mat = {}
    for part in b.parts:
        by_mat.setdefault(part.data.materials[0].name, []).append(part)
    joined = []
    for mat_name, parts in by_mat.items():
        bpy.ops.object.select_all(action="DESELECT")
        for p in parts:
            p.select_set(True)
        bpy.context.view_layer.objects.active = parts[0]
        if len(parts) > 1:
            bpy.ops.object.join()
        parts[0].name = f"{name}_{mat_name}"
        joined.append(parts[0])
    export(os.path.join(OUT, f"{name}.glb"), [arm, *joined], False)
    tris = sum(len(p.vertices) - 2 for o in joined for p in o.data.polygons)
    print(f"BUILT {name}: {tris} tris, {len(joined)} meshes")


def build_anims():
    arm, mannequin = load()
    bpy.data.objects.remove(mannequin)
    for action in list(bpy.data.actions):
        base = action.name.removesuffix("_Armature")
        if base not in CLIPS:
            bpy.data.actions.remove(action)
        else:
            action.name = base
    have = sorted(a.name for a in bpy.data.actions)
    missing = sorted(set(CLIPS) - set(have))
    if missing:
        raise SystemExit(f"missing clips: {missing}")
    arm.animation_data_create()
    export(os.path.join(OUT, "anims.glb"), [arm], True)
    print("BUILT anims:", have)


os.makedirs(OUT, exist_ok=True)
for key, spec in VARIANTS.items():
    build(key, spec)
build_anims()
