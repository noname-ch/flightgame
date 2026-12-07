# Makes models/dc1010.glb and models/dc1030.glb from the Sketchfab model "Dc10" by manilov.ap (CC BY 4.0,
# https://sketchfab.com/3d-models/dc10-fcda28a98361469f8a90f40a1b68e325; download it as GLB, signed in):
#   blender -b --factory-startup --python tools/convert_dc10.py -- dc10.glb models/dc1010.glb 0
#   blender -b --factory-startup --python tools/convert_dc10.py -- dc10.glb models/dc1030.glb 0.91057
# The last number is span / length for a longer wing (the DC-10-30: 50.40 / 55.35 m); 0 keeps the file's own (-10).
# As models/README.md asks: x = right wing, y = nose, z = up, centred, 1 long, no node transforms; its own landing gear
# out (js/gear3d.js builds the game's), one mesh per material and one per engine fan, the livery out of the textures.
import bpy, sys, math, bmesh
import numpy as np
from mathutils import Vector, Matrix
argv = sys.argv[sys.argv.index('--')+1:]
src, out, ratio = argv[0], argv[1], float(argv[2])
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src, loglevel=50)
bpy.data.objects['Sketchfab_model'].matrix_world = Matrix.Identity(4)
bpy.context.view_layer.update()
meshes = [o for o in bpy.data.objects if o.type == 'MESH']
WINGISH = {'NACL_L04-FACES','NACL_L05-FACES','Cone02-FACES','Kril-FACES','Kril01-FACES','Line03-FACES','Box03-FACES'}
def bb(o):
    ws = [o.matrix_world @ v.co for v in o.data.vertices]
    return [min(w[i] for w in ws) for i in range(3)], [max(w[i] for w in ws) for i in range(3)]
gear = []
for o in meshes:
    mn, mx = bb(o); c = [(a+b)/2 for a, b in zip(mn, mx)]; m = o.data.materials[0].name
    nose = abs(c[0]) < 1.3 and -19.5 < c[2] < -15 and c[1] > 1.2
    main = 2.3 < abs(c[0]) < 8.2 and 2.5 < c[2] < 8.8 and c[1] > 1.6 and m not in WINGISH
    if nose or main: gear.append(o)
print('removing gear parts', len(gear))
# The fan blades (small grey boxes in one plane inside each intake) stay a piece of their own per engine: js/livery.js
# turns a mesh as a fan only when the fan is its own piece. Engine fan centres in the file's coordinates:
FANS = {'Fan left': (-8.9, 2.44, -3.6), 'Fan right': (8.9, 2.44, -3.6), 'Fan tail': (0.0, -5.69, 22.66)}
fanOf = {}
for o in meshes:
    if o in gear or o.data.materials[0].name != 'Box251-FACES': continue
    mn, mx = bb(o); c = [(a+b)/2 for a, b in zip(mn, mx)]
    for name, f in FANS.items():
        if abs(c[0]-f[0]) < 1.3 and abs(c[1]-f[1]) < 1.3 and abs(c[2]-f[2]) < 0.3: fanOf[o.name] = name
print('fan blades', {n: sum(1 for v in fanOf.values() if v == n) for n in FANS})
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
print('span/len before', (mx[0]-mn[0])/L)
if ratio:
    # Longer wing (DC-10-30): the outer wing grows along its own sweep and dihedral, from just outboard of the
    # engines, so its tip ends at span = ratio * length. Only the wing (ahead of the tailplane) moves.
    wing = np.concatenate([np.array([v.co[:] for v in o.data.vertices]) for o in meshes if o.data.materials[0].name in ('Kril-FACES','Kril01-FACES')])
    wing = wing[wing[:,0] > 0]
    x0 = 0.47 * wing[:,0].max(); tip = wing[:,0].max()
    st = {}
    for x, y, z in wing[wing[:,0] > x0]: st.setdefault(round(x, 1), []).append((y, z))
    xs, ys, zs = [], [], []
    for x, pts in sorted(st.items()):
        if len(pts) < 4: continue
        pts = np.array(pts); xs.append(x); ys.append((pts[:,0].max()+pts[:,0].min())/2); zs.append(np.median(pts[:,1]))
    dy = np.polyfit(xs, ys, 1)[0]; dz = np.polyfit(xs, zs, 1)[0]
    grow = (ratio * L - (mx[0]-mn[0])) / 2
    print('sweep deg', math.degrees(math.atan(-dy)), 'dihedral deg', math.degrees(math.atan(dz)), 'grow each side', grow, 'x0', x0, 'tip', tip)
    yTail = mn[1] + 0.22 * L   # tailplane is behind this
    for o in meshes:
        for v in o.data.vertices:
            x, y, z = v.co
            if abs(x) > x0 and y > yTail:
                t = (abs(x) - x0) / (tip - x0)
                d = t * grow
                v.co = Vector((x + math.copysign(d, x), y + dy * d, z + dz * d))
    P = allv(); mn, mx = P.min(0), P.max(0); L = mx[1] - mn[1]
c = (mn + mx) / 2
S = Matrix.Scale(1 / L, 4) @ Matrix.Translation(Vector(-c))
for o in meshes: o.data.transform(S)
# Consistent outward faces: about 40 % of the Sketchfab faces are wound backwards (its materials are double-sided),
# and js/livery.js tells the fin, wing and tailplane faces by which way they face. Then smooth normals again.
for o in meshes:
    bm = bmesh.new(); bm.from_mesh(o.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(o.data); bm.free()
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
    if o.data.has_custom_normals: bpy.ops.mesh.customdata_custom_splitnormals_clear()
    bpy.ops.object.shade_smooth_by_angle(angle=math.radians(35))
# one mesh per material
bymat = {}
for o in meshes: bymat.setdefault(fanOf.get(o.name) or o.data.materials[0].name, []).append(o)
for name, objs in bymat.items():
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1: bpy.ops.object.join()
    objs[0].name = name.replace('-FACES', '')
    objs[0].data.name = objs[0].name
    if name == 'NACL_T-FACES': objs[0]['engineCowling'] = True   # the tail engine sits on the centreline
# The game paints its own livery and keeps only the dark, colourless details of a model's texture (windows,
# intakes, fan faces: js/livery.js). United's navy paint would partly count as such, so everything with colour
# or light becomes white, and the rest (windows, intakes, fan faces) near black. The cabin windows are dark teal.
# The see-through cockpit glass (Line06) keeps its texture.
glassImgs = {m.node_tree.nodes['Image Texture'].image.name for m in bpy.data.materials if m.use_nodes and m.blend_method == 'BLEND' and 'Image Texture' in m.node_tree.nodes}
fuselageImg = bpy.data.materials['FUZEL_DC10-FACES'].node_tree.nodes['Image Texture'].image.name
for img in bpy.data.images:
    if img.size[0] > 1024 or img.size[1] > 1024: img.scale(min(1024, img.size[0]), min(1024, img.size[1]))
    if img.name in glassImgs: continue
    px = np.empty(len(img.pixels), dtype=np.float32); img.pixels.foreach_get(px); px = px.reshape(-1, 4)
    rgb = px[:, :3]; sat = rgb.max(1) - rgb.min(1); lum = rgb @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
    keep = (sat < 0.06) & (lum < 0.22)
    if img.name == fuselageImg:   # the cabin windows are dark teal dots
        keep |= (rgb[:, 1] - rgb[:, 0] > 0.1) & (rgb[:, 2] - rgb[:, 0] > 0.06) & (lum < 0.45)
    # (thin panel lines out, small windows a texel bigger so they last into the smaller mipmaps)
    h, w = img.size[1], img.size[0]
    def morph(m, fn):
        m = m.reshape(h, w); out = m.copy()
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1): out = fn(out, np.roll(np.roll(m, dy, 0), dx, 1))
        return out.ravel()
    keep = morph(morph(morph(keep, np.logical_and), np.logical_or), np.logical_or)
    rgb[~keep] = 1.0; rgb[keep] = 0.02; px[:, :3] = rgb   # (near black: the shader keeps only that, as glass)
    img.pixels.foreach_set(px.ravel()); img.update(); img.pack()
    print('texture', img.name, img.size[:], 'kept dark', round(float(keep.mean()), 3))
meshes = [o for o in bpy.data.objects if o.type == 'MESH']
P = allv(); print('final bounds', P.min(0).round(4), P.max(0).round(4), 'objects', len(bymat))
bpy.context.scene.name = 'DC-10'
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_yup=False, export_extras=True,
  export_image_format='JPEG', export_jpeg_quality=85, export_materials='EXPORT', export_attributes=False,
  export_texcoords=True, export_normals=True, export_apply=True, use_selection=False, export_animations=False)
