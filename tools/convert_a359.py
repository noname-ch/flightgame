# Makes models/a359-9.glb (the A350-900) from the Sketchfab model "A350-900 Lufthansa" by arya.g.winarto (CC BY 4.0,
# https://sketchfab.com/3d-models/a350-900-lufthansa-09f4a206ec89489b82609b6df630dc85; download it as GLB):
#   blender -b --factory-startup --python tools/convert_a359.py -- a350-900_lufthansa.glb models/a359-9.glb
# As models/README.md asks: x = right wing, y = nose, z = up, centred, 1 long, no node transforms. Its parts are plain
# coloured materials: their colours go into the vertices (one material, as models/a20n.glb), the game paints the
# livery over everything light (js/livery.js) and keeps the near-black parts (window glass, the cockpit's frames,
# inside the engines). Lufthansa's paint goes: the title and crane decals, the ring, the Rolls-Royce badges and the
# dark blue that wraps round the tail are taken out or made white. Each engine's fan blades (about 85 000 triangles
# each in the file) are thinned out and stay a mesh of their own per engine, fan_left and fan_right: js/livery.js
# (spinFans) turns those and the 'spinners' by their names.
# The model's span is 62.1 m at the real 66.8 m length; the outer wings are lengthened along their own sweep and
# dihedral (as tools/convert_dc10.py does) to Airbus's 64.75 m (A350-900 airport planning manual).
import bpy, sys, math, bmesh
import numpy as np
from mathutils import Vector, Matrix

argv = sys.argv[sys.argv.index('--') + 1:]
src, out = argv[0], argv[1]
LENGTH, SPAN = 66.8, 64.75
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src, loglevel=50)
meshes = [o for o in bpy.data.objects if o.type == 'MESH']
mat = lambda o: o.data.materials[0].name if o.data.materials else ''

# Lufthansa's own paint, as separate decals over the skin (the small orange panel by the first door fills a hole in
# the skin: it stays, white). The dark blue round the tail (Material.337) is not a decal but the rear fuselage's own
# skin, from behind the last door to the tail cone: it stays, white (taken out, the tail hung behind an open fuselage).
DROP = {'Lufthansa_Logo_2018.svg', 'Material.211', 'lufthansa-4-logo-black-and-white', 'images'}
for o in [o for o in meshes if mat(o) in DROP]:
    print('removing', o.name, mat(o))
    bpy.data.objects.remove(o, do_unlink=True)
meshes = [o for o in bpy.data.objects if o.type == 'MESH']

# Colours (linear) by material. Light parts become white (the livery goes on them); the rest stays dark or grey.
GLASS, FRAME = 0.008, 0.012
COLOR = {
    'Window.005': GLASS,                  # cabin windows and the cockpit glass
    'Material.339': FRAME,                # the cockpit glass's frames
    'Door.004': 0.035,                    # door outlines: thin seams, half kept by the shader
    'Material.008': 0.06,                 # the inlet's inner ring
    'Material.010': 0.02,                 # spinner and the shaft behind it
    'Editable_Brushed__Aluminium.001': 0.30,   # fan blades
    'Material.012': 0.18,                 # engine core, nozzle
    'Material.013': 0.01,                 # deep inside the engine
    'Material.015': 0.03,                 # a band round the inlet, just ahead of the blades
    'Material.016': 0.55,                 # pylon fairing
}
PART = {'Material.340': 'fuselage', 'Material.337': 'rear_fuselage', 'Window.005': 'windows', 'Door.004': 'doors', 'Material.339': 'cockpit_frames',
    'Material.343': 'panel', 'Material.156': 'wing', 'Slats.001': 'slats', 'Sharklet.003': 'sharklets', 'Material.335': 'fin',
    'Material.055': 'tailplane', 'Material.007': 'pylons', 'Material.336': 'cowlings', 'Material.011': 'inlet_lips',
    'Material.012': 'cores', 'Material.013': 'inlets', 'Material.008': 'fan_rings', 'Material.010': 'spinners',
    'Material.015': 'inlet_bands', 'Material.016': 'pylon_fairings', 'Material.002': 'pylon_parts', 'Material.006': 'pylon_parts2'}
# bake every transform into the vertices; the file's axes already are the game's (x right wing, y nose, z up)
for o in meshes:
    o.data = o.data.copy()
    M = o.matrix_world.copy()
    o.data.transform(M)
for o in meshes:
    o.parent = None
    o.matrix_world = Matrix.Identity(4)
for o in [o for o in bpy.data.objects if o.type != 'MESH']:
    bpy.data.objects.remove(o, do_unlink=True)

# Faces turned outwards. Its materials were double-sided and their faces point either way (the engines' cowlings were
# inside out, the windows and the fin not), and js/livery.js tells the wing's and fin's sides by their faces. Each
# connected part is made consistent, then turned so that its faces look where they can be seen from: rays from each
# face along its normal and against it, the side whose rays get out of the aircraft more often is outside.
from mathutils.bvhtree import BVHTree
dg = bpy.context.evaluated_depsgraph_get()
for o in meshes:
    bm = bmesh.new(); bm.from_mesh(o.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(o.data); bm.free()
allbm = bmesh.new()
for o in meshes: allbm.from_mesh(o.data)
tree = BVHTree.FromBMesh(allbm)
FAR = 1e3
for o in meshes:
    bm = bmesh.new(); bm.from_mesh(o.data); bm.faces.ensure_lookup_table()
    seen, flips = set(), 0
    for f0 in bm.faces:
        if f0.index in seen: continue
        part, todo = [], [f0]
        seen.add(f0.index)
        while todo:
            f = todo.pop(); part.append(f)
            for e in f.edges:
                for g in e.link_faces:
                    if g.index not in seen: seen.add(g.index); todo.append(g)
        vote = 0
        step = max(1, len(part) // 400)
        for f in part[::step]:
            c, n = f.calc_center_median(), f.normal
            if n.length < 0.5: continue
            ahead = tree.ray_cast(c + n * 1e-3, n, FAR)[0] is None
            back = tree.ray_cast(c - n * 1e-3, -n, FAR)[0] is None
            vote += ahead - back
        if vote < 0:
            for f in part: f.normal_flip()
            flips += 1
    bm.to_mesh(o.data); bm.free()
    if flips: print('turned', flips, 'parts of', o.name, mat(o))
allbm.free()

def allv(objs=None):
    return np.concatenate([np.array([v.co[:] for v in o.data.vertices]) for o in (objs or meshes)])

P = allv(); mn, mx = P.min(0), P.max(0)
L = mx[1] - mn[1]
print('span/length before', (mx[0] - mn[0]) / L, '=', (mx[0] - mn[0]) / L * LENGTH, 'm')

# Longer outer wings: from outboard of the engines, along the wing's own sweep and dihedral.
cx = (mn[0] + mx[0]) / 2
WING = {'Material.156', 'Slats.001', 'Sharklet.003'}
wingv = allv([o for o in meshes if mat(o) in {'Material.156'}])
right = wingv[wingv[:, 0] > cx] - [cx, 0, 0]
tip = right[:, 0].max()
x0 = 0.45 * tip
st = {}
for x, y, z in right[right[:, 0] > x0]: st.setdefault(round(x / tip, 2), []).append((y, z))
xs, ys, zs = [], [], []
for x, pts in sorted(st.items()):
    if len(pts) < 4 or x > 0.93: continue
    pts = np.array(pts); xs.append(x * tip); ys.append((pts[:, 0].max() + pts[:, 0].min()) / 2); zs.append(np.median(pts[:, 1]))
dy = np.polyfit(xs, ys, 1)[0]; dz = np.polyfit(xs, zs, 1)[0]
grow = (SPAN / LENGTH * L - (mx[0] - mn[0])) / 2
print('sweep', round(math.degrees(math.atan(-dy)), 1), 'dihedral', round(math.degrees(math.atan(dz)), 1), 'grow each side', grow / L * LENGTH, 'm')
for o in meshes:
    if mat(o) not in WING: continue
    for v in o.data.vertices:
        x, y, z = v.co
        ax = abs(x - cx)
        if ax > x0:
            d = min(1.0, (ax - x0) / (tip - x0)) * grow
            v.co = Vector((x + math.copysign(d, x - cx), y + dy * d, z + dz * d))

# centred, 1 long
P = allv(); mn, mx = P.min(0), P.max(0); L = mx[1] - mn[1]
c = (mn + mx) / 2
S = Matrix.Scale(1 / L, 4) @ Matrix.Translation(Vector(-c))
for o in meshes: o.data.transform(S)

# the fan blades: fewer triangles, one piece per engine
fans = [o for o in meshes if mat(o) == 'Editable_Brushed__Aluminium.001']
for o in fans:
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
    m = o.modifiers.new('thin', 'DECIMATE'); m.ratio = 0.1
    bpy.ops.object.modifier_apply(modifier='thin')
bpy.ops.object.select_all(action='DESELECT')
for o in fans: o.select_set(True)
bpy.context.view_layer.objects.active = fans[0]
bpy.ops.object.join()
fan = fans[0]
other = fan.copy(); other.data = fan.data.copy(); bpy.context.scene.collection.objects.link(other)
for o, keep in ((fan, -1), (other, 1)):
    bm = bmesh.new(); bm.from_mesh(o.data)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if (f.calc_center_median().x > 0) != (keep > 0)], context='FACES')
    bm.to_mesh(o.data); bm.free()
meshes = [o for o in bpy.data.objects if o.type == 'MESH']
fanParts = [o for o in meshes if mat(o) == 'Editable_Brushed__Aluminium.001']
print('fans', [(o.name, len(o.data.polygons)) for o in fanParts])

# smooth normals by angle, colours into the vertices
for o in meshes:
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
    if o.data.has_custom_normals: bpy.ops.mesh.customdata_custom_splitnormals_clear()
    bpy.ops.object.shade_smooth_by_angle(angle=math.radians(40))
    while o.data.color_attributes: o.data.color_attributes.remove(o.data.color_attributes[0])
    o['part'] = mat(o)
    g = np.full(len(o.data.vertices), COLOR.get(mat(o), 1.0), dtype=np.float32)
    if mat(o) == 'Material.339':
        # (the frames' material also draws the radome's seam, below the cockpit glass: a faint seam, not black)
        z = np.array([v.co.z for v in o.data.vertices]); g[z < -0.054] = 0.04
    ca = o.data.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
    ca.data.foreach_set('color', np.repeat(g, 4) * np.tile(np.array([1, 1, 1, 0], dtype=np.float32), len(g)) + np.tile(np.array([0, 0, 0, 1], dtype=np.float32), len(g)))
    o.data.color_attributes.active_color = ca
    for uv in list(o.data.uv_layers): o.data.uv_layers.remove(uv)

# one material for everything (white × the vertices' colour)
baked = bpy.data.materials.new('baked')
baked.use_nodes = True
bsdf = baked.node_tree.nodes['Principled BSDF']
bsdf.inputs['Roughness'].default_value = 0.6
bsdf.inputs['Metallic'].default_value = 0.0
vc = baked.node_tree.nodes.new('ShaderNodeVertexColor'); vc.layer_name = 'Col'
baked.node_tree.links.new(vc.outputs['Color'], bsdf.inputs['Base Color'])
for o in meshes:
    o.data.materials.clear(); o.data.materials.append(baked)
# one mesh per part of the file (js/livery.js finds the engines' cowlings as pieces of a mesh that don't touch the rest
# of it: in one mesh the cowling, pylon and wing were one piece), all with the one material; each fan its own
for o in meshes:
    if o not in fanParts: o.name = o.data.name = PART.get(o.get('part'), o.get('part') or o.name)
for o in fanParts:
    xs = [v.co.x for v in o.data.vertices]
    o.name = o.data.name = 'fan_' + ('right' if sum(xs) / len(xs) > 0 else 'left')
    print(o.name, 'x', round(min(xs), 4), round(max(xs), 4))
meshes = [o for o in bpy.data.objects if o.type == 'MESH']
P = allv(); print('final bounds', P.min(0).round(4), P.max(0).round(4), 'triangles', sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in meshes))
bpy.context.scene.name = 'A350-900'
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_yup=False, export_extras=False,
  export_materials='EXPORT', export_vertex_color='ACTIVE', export_all_vertex_colors=False, export_texcoords=False,
  export_normals=True, export_apply=True, use_selection=False, export_animations=False)
