"""Generate a simple vertical rocket and export it as GLB.

Run headless:
    /Applications/Blender.app/Contents/MacOS/Blender --background --python tools/make_ship.py

Modeled standing upright along Blender +Z (nose up), radius ~0.9, length ~8 so
it fits the ship collider (half-height 4). glTF export maps Blender +Z to glTF
+Y; shipView rotates the model 90° about X so the nose lands on the thrust axis
(+Z in three.js).
"""
import bpy
import math
import os

OUT_GLB = os.path.join(os.path.dirname(__file__), "..", "public", "assets", "ship.glb")


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def material(name, color, metallic=0.0, roughness=0.6, emission=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if emission is not None:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def new_mesh(name, verts, faces, mat, smooth=False, face_mat=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.update()
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
    ob = bpy.data.objects.new(name, me)
    if face_mat is None:
        ob.data.materials.append(mat)
    else:
        # mat is a list of materials; face_mat indexes into it per polygon.
        for m in mat:
            ob.data.materials.append(m)
        for p, mi in zip(me.polygons, face_mat):
            p.material_index = mi
    bpy.context.collection.objects.link(ob)
    return ob


def revolve(name, profile, mat, segments=28, smooth=True, band_mats=None):
    """Surface of revolution about Z. `profile` is [(radius, z), ...] ascending z.

    `band_mats` optionally maps a band index (k = segment between profile[k] and
    profile[k+1]) to a different material, so accents live on the body itself
    instead of a separate floating ring (which shows bright open edges)."""
    verts = []
    faces = []
    face_mat = []
    rings = []
    for (r, z) in profile:
        ring = []
        if r <= 1e-5:
            # apex point
            rings.append(('point', len(verts)))
            verts.append((0.0, 0.0, z))
            continue
        for i in range(segments):
            a = 2 * math.pi * i / segments
            verts.append((r * math.cos(a), r * math.sin(a), z))
            ring.append(len(verts) - 1)
        rings.append(('ring', ring))
    for k in range(len(rings) - 1):
        t0, a0 = rings[k]
        t1, a1 = rings[k + 1]
        band = 0 if band_mats is None else band_mats.get(k, 0)
        if t0 == 'ring' and t1 == 'ring':
            for i in range(segments):
                j = (i + 1) % segments
                faces.append((a0[i], a0[j], a1[j], a1[i]))
                face_mat.append(band)
        elif t0 == 'point' and t1 == 'ring':
            for i in range(segments):
                j = (i + 1) % segments
                faces.append((a0, a1[j], a1[i]))
                face_mat.append(band)
        elif t0 == 'ring' and t1 == 'point':
            for i in range(segments):
                j = (i + 1) % segments
                faces.append((a0[i], a0[j], a1))
                face_mat.append(band)
    if band_mats is None:
        return new_mesh(name, verts, faces, mat, smooth=smooth)
    return new_mesh(name, verts, faces, mat, smooth=smooth, face_mat=face_mat)


def build():
    # Low metalness + moderate roughness: keep the hull matte so grazing angles
    # don't produce a bright white Fresnel rim on the silhouette.
    hull = material("Hull", (0.72, 0.74, 0.78), metallic=0.0, roughness=0.62)
    accent = material("Accent", (0.80, 0.16, 0.12), metallic=0.0, roughness=0.55)
    dark = material("Dark", (0.09, 0.10, 0.12), metallic=0.0, roughness=0.7)

    objs = []

    # Body: slightly barrel-shaped, rounded nose (ogive), rounded base. The
    # accent band is drawn on the body itself via per-band material (indices
    # into the [hull, accent] material list), so there is no separate floating
    # ring with bright open edges.
    body_profile = [
        (0.0, -3.8),     # bottom centre (closes the base)
        (0.55, -3.75),   # 1 base rim (rounded bottom)
        (0.80, -3.55),   # 2
        (0.88, -3.0),    # 3
        (0.90, -1.2),    # 4
        (0.90, 1.2),     # 5
        (0.905, 1.55),   # 6  band start
        (0.905, 1.95),   # 7  band end
        (0.90, 2.05),    # 8
        (0.87, 2.4),     # 9
        (0.78, 3.0),     # 10
        (0.60, 3.5),     # 11
        (0.38, 3.85),    # 12
        (0.16, 4.0),     # 13
        (0.0, 4.05),     # 14 nose tip
    ]
    # band faces lie between ring 6 and ring 7 -> band index 6 uses accent (mat 1)
    objs.append(revolve("Body", body_profile, [hull, accent], segments=32,
                        band_mats={6: 1}))

    # Engine bell (flares outward and down), dark, closed at both ends so it is a
    # solid: with back-face culling on, an open exit would show the sky through
    # the nozzle when viewed from below. The exit centre is recessed upward so the
    # interior reads as a real conical nozzle, not a flat plate.
    bell_profile = [
        (0.0, -3.95),    # exit centre, recessed deep up into the bell (cone apex)
        (0.72, -4.55),   # bell exit rim (outer edge, lowest point)
        (0.60, -4.25),
        (0.46, -3.95),
        (0.40, -3.70),   # throat
        (0.0, -3.70),    # throat centre (cap)
    ]
    objs.append(revolve("Bell", bell_profile, dark, segments=28, smooth=True))

    # Four control fins around the base. Each is a thin swept trapezoid in the
    # plane containing the Z axis at angle `phi`.
    fin_poly = [
        (0.86, -3.45),   # root lower
        (0.86, -2.35),   # root upper
        (1.55, -3.15),   # tip upper
        (1.62, -3.55),   # tip lower
    ]
    thickness = 0.07
    for fi, phi in enumerate((0.0, math.pi / 2, math.pi, 3 * math.pi / 2)):
        ca, sa = math.cos(phi), math.sin(phi)
        verts = []
        for edge in (-thickness / 2, thickness / 2):
            for (r, z) in fin_poly:
                # radial direction in XY, tangential offset for thickness
                x = r * ca - edge * sa
                y = r * sa + edge * ca
                verts.append((x, y, z))
        n = len(fin_poly)
        faces = []
        faces.append(tuple(range(n - 1, -1, -1)))            # side A
        faces.append(tuple(range(n, 2 * n)))                 # side B
        for i in range(n):
            j = (i + 1) % n
            faces.append((i, j, j + n, i + n))               # rim
        objs.append(new_mesh(f"Fin{fi}", verts, faces, accent, smooth=False))

    return objs


def join_all(objs):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    ship = bpy.context.view_layer.objects.active
    ship.name = "Ship"
    return ship


def add_preview_rig():
    cam_data = bpy.data.cameras.new("Cam")
    cam = bpy.data.objects.new("Cam", cam_data)
    bpy.context.collection.objects.link(cam)
    bpy.context.scene.camera = cam
    tgt = bpy.data.objects.new("Tgt", None)
    tgt.location = (0, 0, 0)
    bpy.context.collection.objects.link(tgt)
    c = cam.constraints.new('TRACK_TO')
    c.target = tgt
    c.track_axis = 'TRACK_NEGATIVE_Z'
    c.up_axis = 'UP_Y'

    sun_data = bpy.data.lights.new("Sun", 'SUN')
    sun_data.energy = 4.0
    sun = bpy.data.objects.new("Sun", sun_data)
    sun.rotation_euler = (math.radians(55), 0, math.radians(35))
    bpy.context.collection.objects.link(sun)

    fill = bpy.data.lights.new("Fill", 'AREA')
    fill.energy = 300
    fill.size = 10
    fob = bpy.data.objects.new("Fill", fill)
    fob.location = (-6, 4, 3)
    fob.rotation_euler = (math.radians(60), 0, math.radians(-40))
    bpy.context.collection.objects.link(fob)
    return cam


VIEWS = {
    "3q": (7.5, 8.0, 3.0),
    "side": (11.0, 0.0, 0.2),
    "front": (0.0, 11.0, 0.2),
    "rear": (4.0, -10.0, -1.5),
}


def render_preview(cam):
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_EEVEE_NEXT'
    scene.render.resolution_x = 700
    scene.render.resolution_y = 800
    world = bpy.data.worlds.new("World")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.02, 0.025, 0.035, 1)
    world.node_tree.nodes["Background"].inputs[1].default_value = 1.0
    scene.world = world
    scene.render.image_settings.file_format = 'PNG'
    for name, loc in VIEWS.items():
        cam.location = loc
        scene.render.filepath = f"/tmp/ship_{name}.png"
        bpy.ops.render.render(write_still=True)
        print("PREVIEW", scene.render.filepath)


def main():
    reset_scene()
    objs = build()
    ship = join_all(objs)

    os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
    bpy.ops.object.select_all(action='DESELECT')
    ship.select_set(True)
    bpy.context.view_layer.objects.active = ship
    bpy.ops.export_scene.gltf(
        filepath=os.path.abspath(OUT_GLB),
        export_format='GLB',
        use_selection=True,
        export_apply=True,
    )
    print("WROTE", os.path.abspath(OUT_GLB))

    cam = add_preview_rig()
    render_preview(cam)


if __name__ == "__main__":
    main()
