# Makes models/f15.glb from the Sketchfab model "F15" by manilov.ap (CC BY 4.0,
# https://sketchfab.com/3d-models/f15-41f899ab2bef4cc3a1a40929569d5f96; download it as GLB, signed in):
#   blender -b --factory-startup --python tools/convert_f15.py -- f15.glb models/f15.glb
# As models/README.md asks: x = right wing, y = nose, z = up, centred, 1 long, no node transforms; its own landing gear
# out (js/gear3d.js builds the game's, which folds away in flight), one mesh per material. Unlike the airliners it keeps
# its own paint (the US Air Force's grey camouflage and markings: FG.data.ownPaint), the pilot in the cockpit included.
import bpy, sys, math, bmesh
import numpy as np
from mathutils import Vector, Matrix
argv = sys.argv[sys.argv.index('--')+1:]
src, out = argv[0], argv[1]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src, loglevel=50)
bpy.data.objects['Sketchfab_model'].matrix_world = Matrix.Identity(4)
bpy.context.view_layer.update()
meshes = [o for o in bpy.data.objects if o.type == 'MESH']
mat = lambda o: o.data.materials[0].name.replace('-FACES', '')
# The landing gear (in the file: x = span, -y = up, -z = nose; the ground at y = 0): the three tyres and their wheels,
# the legs, struts, links and doors, the lights on the nose leg.
GEAR = {'Torus06', 'Torus07', 'Torus08', 'Cylinder26', 'Cylinder27', 'Cylinder34', 'Cylinder07', 'Cylinder08',
        'Cylinder33', 'Object01', 'Object02', 'Object04', 'Line02', 'Sphere01', 'Sphere02'} | {f'Box{i:02d}' for i in range(1, 21)}
PILOT = {'PILOT_BODY', 'abdomen_01', 'chest_01', 'figureHair', 'head_01', 'lCollar_01', 'lForeArm_0', 'lHand_01',
         'lShldr_01', 'neck_01', 'rCollar_01', 'rForeArm_0', 'rHand_01', 'rShldr_01', 'Box21'}   # (Box21: his seat)
gear = [o for o in meshes if mat(o).split('_0')[0] in GEAR or mat(o) in GEAR]
print('removing gear parts', len(gear), sorted({mat(o) for o in gear}))
for o in gear: bpy.data.objects.remove(o, do_unlink=True)
meshes = [o for o in bpy.data.objects if o.type == 'MESH']
# bake every transform into the vertices, in game axes: x = -X (right wing), y = -Z (nose), z = -Y (up)
G = Matrix(((-1,0,0,0),(0,0,-1,0),(0,-1,0,0),(0,0,0,1)))
for o in meshes:
    o.data = o.data.copy()
    o.data.transform(G @ o.matrix_world)
for o in meshes:
    o.parent = None; o.matrix_world = Matrix.Identity(4)
for o in [o for o in bpy.data.objects if o.type != 'MESH']: bpy.data.objects.remove(o, do_unlink=True)
for o in meshes:
    while o.data.color_attributes: o.data.color_attributes.remove(o.data.color_attributes[0])
def allv():
    return np.concatenate([np.array([v.co[:] for v in o.data.vertices]) for o in meshes])
P = allv(); mn, mx = P.min(0), P.max(0)
L = mx[1] - mn[1]
print('metres: span', mx[0]-mn[0], 'length', L, 'height without gear', mx[2]-mn[2], 'lowest point above the ground', mn[2])
c = (mn + mx) / 2
S = Matrix.Scale(1 / L, 4) @ Matrix.Translation(Vector(-c))
for o in meshes: o.data.transform(S)
# Consistent outward faces (its materials are double-sided, some faces wound backwards: js/livery.js tells the fins,
# wings and tailplanes by which way they face), then smooth normals again.
for o in meshes:
    bm = bmesh.new(); bm.from_mesh(o.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(o.data); bm.free()
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
    if o.data.has_custom_normals: bpy.ops.mesh.customdata_custom_splitnormals_clear()
    bpy.ops.object.shade_smooth_by_angle(angle=math.radians(35))
# The pilot and his seat are one opaque part ('pilot': Fly hides it in the cockpit view); some of his parts were
# see-through in the file only by a blend mode they don't need.
for o in meshes:
    if mat(o) in PILOT:
        m = o.data.materials[0]
        m.surface_render_method = 'DITHERED'
        if hasattr(m, 'blend_method'): m.blend_method = 'OPAQUE'
# one mesh per material
bymat = {}
for o in meshes: bymat.setdefault('pilot' if mat(o) in PILOT else o.data.materials[0].name, []).append(o)
for name, objs in bymat.items():
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1: bpy.ops.object.join()
    objs[0].name = name.replace('-FACES', '')
    objs[0].data.name = objs[0].name
for img in bpy.data.images:
    if img.size[0] > 1024 or img.size[1] > 1024: img.scale(min(1024, img.size[0]), min(1024, img.size[1]))
    img.pack()
meshes = [o for o in bpy.data.objects if o.type == 'MESH']
P = allv(); print('final bounds', P.min(0).round(4), P.max(0).round(4), 'objects', len(bymat))
bpy.context.scene.name = 'F-15C'
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_yup=False, export_extras=True,
  export_image_format='JPEG', export_jpeg_quality=85, export_materials='EXPORT', export_attributes=False,
  export_texcoords=True, export_normals=True, export_apply=True, use_selection=False, export_animations=False)
