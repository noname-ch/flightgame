#!/usr/bin/env python3
"""The A350's real windows, window pillars, brow, ceiling, walls and floor, put into cockpits/A350-shell.bin.

    python3 tools/build_a350_windows.py        (reads and rewrites cockpits/A350-shell.bin; run it as often as you like)

It keeps the free model's seats, side consoles and small parts (tools/build_a350_shell.py; only the classic renderer of the
Rust app still shows them) and takes away its walls, window frames and roof, whose windows were not the A350's.

Where the shapes come from: WS, W1 and W2 are the outlines of the A350's glass (metres), measured from photos on
Wikimedia Commons, not guessed: the nose from ahead ("The nose of an Airbus A350 XWB (-1000 variant)"), from the side
("Airbus A350 cockpit windows (14274972354)"), and the flight deck inside ("Airbus A-350 XWB F-WWYB cockpit view",
"A350-900 full flight simulator cockpit VHHH"). The cameras of all four were solved together with the shapes (bundle
adjustment); the scale is the fuselage's width, 5.96 m, and the display units', 32.6 cm. The window edges then land
within some 5 pixels of the photos, the windscreen comes out flat to 3 mm, and the captain sees 20 degrees down over
the glareshield, as Airbus's Aircraft Characteristics (4-4-0) say.

From inside the windows look smaller than the glass: a thick brow hangs before their tops, and the trim covers the glass's
edges (OPEN1, LOWER and UPPER: the same photos and two from the demonstration at Tehran Mehrabad, their lines crossed in
space). The overhead panel's plane and the light beams beside it are from the last three of them.

Frame: src/cockpit3d.js's (x right, y ahead, z up, from between the pilots' eyes). Only the right side is written down;
the left is its mirror image.
"""
import math, os, struct

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'cockpits', 'A350-shell.bin')

WS = [(0.729, 0.347, 0.14), (0.686, 0.315, 0.2), (0.625, 0.333, 0.216), (0.439, 0.466, 0.178), (0.254, 0.604, 0.135),
      (0.162, 0.677, 0.109), (0.113, 0.738, 0.071), (0.088, 0.799, 0.018), (0.085, 0.933, -0.127), (0.084, 1.084, -0.293),
      (0.105, 1.113, -0.337), (0.19, 1.115, -0.39), (0.324, 1.069, -0.418), (0.434, 0.998, -0.403), (0.618, 0.855, -0.355),
      (0.741, 0.765, -0.327), (0.864, 0.69, -0.317), (0.892, 0.649, -0.288), (0.872, 0.604, -0.227), (0.806, 0.497, -0.071)]
W1 = [(1.037, -0.094, 0.174), (0.988, -0.078, 0.233), (0.946, -0.036, 0.259), (0.904, 0.036, 0.263), (0.872, 0.111, 0.249),
      (0.85, 0.191, 0.216), (0.857, 0.259, 0.152), (0.918, 0.387, -0.039), (0.962, 0.486, -0.181), (0.985, 0.547, -0.262),
      (1.009, 0.568, -0.315), (1.037, 0.563, -0.351), (1.069, 0.534, -0.374), (1.211, 0.343, -0.427), (1.324, 0.19, -0.467),
      (1.378, 0.114, -0.486), (1.398, 0.066, -0.476), (1.398, 0.018, -0.438), (1.381, -0.013, -0.388), (1.314, -0.032, -0.277),
      (1.173, -0.063, -0.047)]
W2 = [(1.173, -0.16, 0.16), (1.175, -0.192, 0.19), (1.196, -0.24, 0.203), (1.236, -0.309, 0.196), (1.302, -0.408, 0.167),
      (1.363, -0.48, 0.118), (1.437, -0.545, 0.035), (1.51, -0.594, -0.064), (1.566, -0.615, -0.16), (1.603, -0.615, -0.239),
      (1.629, -0.598, -0.316), (1.634, -0.547, -0.383), (1.621, -0.484, -0.428), (1.591, -0.402, -0.458), (1.54, -0.287, -0.478),
      (1.495, -0.197, -0.487), (1.457, -0.144, -0.467), (1.421, -0.118, -0.418), (1.381, -0.113, -0.339), (1.3, -0.126, -0.151),
      (1.199, -0.143, 0.086)]

# the openings in the trim, smaller than the glass: its edges lie under the black surround one sees from outside. The first
# side window's, measured on the trim from inside ("F-WWYB cockpit view"; its top is behind the brow); the windscreen's and
# the second side window's: how far inside the glass's edge, metres (the second one's lower edge as much as the first's)
OPEN1 = [(0.839, 0.286, 0.069), (0.863, 0.326, 0.003), (0.892, 0.374, -0.077), (0.918, 0.425, -0.156), (0.940, 0.466, -0.220), (0.952, 0.485, -0.253), (0.963, 0.493, -0.274),
         (0.976, 0.489, -0.291), (0.993, 0.472, -0.301), (1.023, 0.435, -0.315), (1.072, 0.374, -0.338), (1.120, 0.314, -0.359), (1.167, 0.255, -0.382), (1.219, 0.194, -0.405),
         (1.262, 0.139, -0.424), (1.304, 0.083, -0.440), (1.322, 0.049, -0.440), (1.327, 0.021, -0.424), (1.321, -0.002, -0.398), (1.302, -0.016, -0.359), (1.278, -0.021, -0.319),
         (1.237, -0.030, -0.253), (1.195, -0.040, -0.185), (1.148, -0.049, -0.110), (1.098, -0.058, -0.031), (1.050, -0.066, 0.046), (1.017, -0.070, 0.097), (0.985, -0.066, 0.150),
         (0.950, -0.040, 0.190), (0.905, 0.030, 0.205), (0.865, 0.110, 0.195), (0.838, 0.190, 0.165), (0.830, 0.245, 0.120)]
INSET = (0.006, None, 0.036)

# the free model's parts that stay, by their colours (console, seat, dark seat, metal, frame-coloured bits: below)
KEEP = {(0x57, 0x5c, 0x64), (0x3d, 0x43, 0x4d), (0x23, 0x26, 0x2b)}
PILLAR, RUBBER, BROW, CEILING, WALL, FLOOR, REAR, DOOR, WELL = (
    (74, 81, 91), (28, 30, 33), (58, 61, 66), (138, 150, 163), (106, 124, 144), (45, 48, 54), (136, 143, 151), (92, 98, 106), (30, 32, 36))
FAIRING, FAIR_IN, JAMB, UNDERSIDE, SEAM = (120, 140, 160), (145, 164, 181), (64, 70, 79), (44, 47, 51), (24, 26, 28)

# the skin's columns, top to bottom, where the window facets meet: the centre post, the pillar between the windscreen
# and the first side window, the post between the side windows, behind the second one
TRIM = 0.045   # (how far inside the glass the trim round it lies)
COLS = [((0, 0.673, 0.20), (0, 1.399, -0.60)), ((0.767, 0.185, 0.30), (1.040, 0.798, -0.60)),
        ((1.055, -0.135, 0.30), (1.530, -0.022, -0.65)), ((1.430, -0.750, 0.30), (1.900, -0.750, -0.65))]
FLOOR_Z, REAR_Y = -1.33, -1.75

add = lambda a, b: tuple(x + y for x, y in zip(a, b))
sub = lambda a, b: tuple(x - y for x, y in zip(a, b))
mul = lambda a, k: tuple(x * k for x in a)
dot = lambda a, b: sum(x * y for x, y in zip(a, b))
cross = lambda a, b: (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])
def norm(a):
    l = math.sqrt(dot(a, a)) or 1
    return mul(a, 1 / l)
mix = lambda a, b, t: tuple(x + (y - x) * t for x, y in zip(a, b))

tris = []
# below the glareshield's top nothing of the windscreen's facet shows: it would only stick out under it, before the
# screens (y, z: the top's line from its lip to the sill, and 3 cm); outboard of its end, x 0.95, it stays
UNDER = lambda p: p[2] + 0.186 + 0.40 * (p[1] - 0.512) + 0.03
clip = [False]
def cut(P, f):
    """the part of a polygon where f is not negative"""
    out = []
    for i in range(len(P)):
        p, q = P[i - 1], P[i]
        if (f(p) < 0) != (f(q) < 0): out.append(mix(p, q, f(p) / (f(p) - f(q))))
        if f(q) >= 0: out.append(q)
    return out
def tri(a, b, c, col, toward=(0, 0, 0), normals=None):
    """a triangle, facing `toward` (the middle of the deck), and its mirror image on the left"""
    if clip[0] and min(map(UNDER, (a, b, c))) < 0 and min(p[0] for p in (a, b, c)) < 0.95:
        clip[0] = False
        side = [a, b, c]
        for part in (cut(side, lambda p: p[0] - 0.95), cut(cut(side, lambda p: 0.95 - p[0]), UNDER)):
            for i in range(1, len(part) - 1): tri(part[0], part[i], part[i + 1], col, toward)
        clip[0] = True
        return
    n = norm(cross(sub(b, a), sub(c, a)))
    if dot(n, sub(toward, a)) < 0:
        n, b, c = mul(n, -1), c, b
        if normals: normals = [normals[0], normals[2], normals[1]]
    ns = normals or [n] * 3
    tris.append(([a, b, c], ns, col))
    m = lambda p: (-p[0], p[1], p[2])
    tris.append(([m(a), m(c), m(b)], [m(ns[0]), m(ns[2]), m(ns[1])], col))
def quad(a, b, c, d, col, toward=(0, 0, 0)):
    tri(a, b, c, col, toward); tri(a, c, d, col, toward)
def loft(rows, cols, toward=(0, -0.4, 0)):
    """strips between rows of points, shaded smooth"""
    R, C = len(rows), len(rows[0])
    N = [[(0, 0, 0)] * C for _ in range(R)]
    faces = []
    for i in range(R - 1):
        for j in range(C - 1):
            for t in (((i, j), (i, j + 1), (i + 1, j + 1)), ((i, j), (i + 1, j + 1), (i + 1, j))):
                p = [rows[a][b] for a, b in t]
                n = cross(sub(p[1], p[0]), sub(p[2], p[0]))
                if dot(n, n) < 1e-14: continue
                if dot(n, sub(toward, p[0])) < 0: n, t = mul(n, -1), (t[0], t[2], t[1])
                for a, b in t: N[a][b] = add(N[a][b], n)
                faces.append((t, cols[i] if isinstance(cols, list) else cols))
    for t, col in faces:
        tri(*[rows[a][b] for a, b in t], col, toward, [norm(N[a][b]) for a, b in t])

def spline(P, n=5):
    """a closed Catmull-Rom curve through the measured points"""
    out, L = [], len(P)
    for i in range(L):
        p0, p1, p2, p3 = P[i - 1], P[i], P[(i + 1) % L], P[(i + 2) % L]
        for k in range(n):
            t = k / n
            out.append(tuple(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3)
                             for a, b, c, d in zip(p0, p1, p2, p3)))
    return out

def earclip(P):
    """triangles (indices) of a simple polygon, 2D"""
    area = sum(P[i][0] * P[(i + 1) % len(P)][1] - P[(i + 1) % len(P)][0] * P[i][1] for i in range(len(P)))
    I = list(range(len(P))) if area > 0 else list(range(len(P)))[::-1]
    cr = lambda a, b, c: (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    out = []
    while len(I) > 3:
        best = None
        for k in range(len(I)):
            a, b, c = I[k - 1], I[k], I[(k + 1) % len(I)]
            A, B, C = P[a], P[b], P[c]
            if cr(A, B, C) <= 1e-12: continue
            if any(cr(A, B, P[j]) >= -1e-12 and cr(B, C, P[j]) >= -1e-12 and cr(C, A, P[j]) >= -1e-12
                   for j in I if P[j] not in (A, B, C)): continue
            best = k; out.append((a, b, c)); break
        if best is None: raise SystemExit(f'a facet did not triangulate ({len(I)} corners left)')
        I.pop(best)
    if len(I) == 3: out.append(tuple(I))
    return out

def facet(c0, c1, glass, inset=0.0, opening=None):
    """the skin between two columns with a window in it: the trim's face, and the rubber from its edge out to the glass"""
    (t0, b0), (t1, b1) = c0, c1
    at = lambda u, v: mix(mix(t0, t1, u), mix(b0, b1, u), v)
    G = spline(glass)
    mid = mul(tuple(map(sum, zip(*G))), 1 / len(G))
    n = (0, 0, 0)
    for i in range(len(G)): n = add(n, cross(sub(G[i - 1], mid), sub(G[i], mid)))
    n = norm(n)
    if dot(n, mul(mid, -1)) < 0: n = mul(n, -1)     # (inwards)
    # the trim's opening: the glass's outline a little larger, found on the skin along the glass's normal
    def uv(p):
        u, v = 0.5, 0.5
        for _ in range(12):
            q = at(u, v); du = sub(at(u + 1e-4, v), q); dv = sub(at(u, v + 1e-4), q)
            du, dv, r = mul(du, 1e4), mul(dv, 1e4), sub(p, q)
            m = cross(dv, n); k = dot(du, m); u += dot(r, m) / k
            m = cross(du, n); k = dot(dv, m); v += dot(r, m) / k
        return u, v
    ring = []
    for i, p in enumerate(G):
        d = norm(sub(G[(i + 1) % len(G)], G[i - 1])); o = norm(cross(d, n))
        if dot(o, sub(p, mid)) < 0: o = mul(o, -1)
        ring.append(uv(add(p, mul(o, -inset))))
    if opening: ring = [uv(p) for p in spline(opening, 3)]
    if not all(0.005 < c < 0.995 for q in ring for c in q): raise SystemExit(f'a window runs over its facet: {[tuple(round(c, 2) for c in q) for q in ring if not all(0.005 < c < 0.995 for c in q)]}')
    hole = [at(u, v) for u, v in ring]
    # the opening's depth, from the trim's edge out to the glass, and the thin black seal round the pane
    pane = [sub(h, mul(n, dot(sub(h, mid), n))) for h in hole]; near = [mix(h, p, 0.80) for h, p in zip(hole, pane)]; seal = [add(p, mul(norm(sub(mid, p)), 0.007)) for p in pane]
    loft([hole + hole[:1], near + near[:1]], JAMB, toward=mid)
    loft([near + near[:1], seal + seal[:1]], RUBBER, toward=mid)
    # the face round the hole: cut open along a bridge, so one simple polygon
    N = 1
    edge = [(i / N, 0) for i in range(N)] + [(1, i / N) for i in range(N)] + [(1 - i / N, 1) for i in range(N)] + [(0, 1 - i / N) for i in range(N)]
    sa = lambda P: sum(P[i][0] * P[(i + 1) % len(P)][1] - P[(i + 1) % len(P)][0] * P[i][1] for i in range(len(P)))
    if sa(ring) * sa(edge) > 0: ring = ring[::-1]
    # (the closest pair of corners)
    i, j = min(((i, j) for i in range(len(edge)) for j in range(len(ring))), key=lambda ij: (edge[ij[0]][0] - ring[ij[1]][0]) ** 2 + (edge[ij[0]][1] - ring[ij[1]][1]) ** 2)
    e = 1e-6
    poly = edge[:i + 1] + ring[j:] + ring[:j] + [(ring[j][0] + e, ring[j][1] + e)] + [(edge[i][0] + e, edge[i][1] + e)] + edge[i + 1:]
    for t in earclip(poly):
        tri(*[at(*poly[k]) for k in t], PILLAR)

# the skin: the columns moved inside the glass by the trim's thickness
inward = lambda p: add(p, mul(norm((-p[0], -p[1] - 0.5, -p[2] * 0.5)), TRIM)) if p[0] > 0 else add(p, (0, -TRIM, 0))
cols = [(inward(a), inward(b)) for a, b in COLS]
for i, g in enumerate((WS, W1, W2)):
    clip[0] = i == 0
    facet(cols[i], cols[i + 1], g, INSET[i] or 0, OPEN1 if i == 1 else None)
clip[0] = False
# (behind the seams between the facets, so that no light comes through them)
for i in (1, 2):
    (a, b), l, r = cols[i], cols[i - 1], cols[i + 1]
    back = mul(norm((a[0], a[1] + 0.5, a[2] * 0.5)), 0.004)
    P = [[add(mix(p, side[k], 0.03), back) for k, p in enumerate((a, b))] for side in (l, r)]
    M = [add(p, back) for p in (a, b)]
    for q in P: quad(q[0], M[0], M[1], q[1], PILLAR)
top = [c[0] for c in cols] + [(1.46, REAR_Y, 0.30)]
low = [c[1] for c in cols] + [(1.86, REAR_Y, -0.65)]
quad(top[3], top[4], low[4], low[3], WALL)

# the brow: a thick dark pad hanging in front of the windows' tops, which makes them wide and low from inside. Its lower
# edge and the upper one, where the ceiling begins, as photographed (four photos' lines crossed in space)
LOWER = [(0, 0.475, 0.060), (0.10, 0.470, 0.060), (0.171, 0.464, 0.060), (0.20, 0.452, 0.060), (0.30, 0.418, 0.062), (0.40, 0.385, 0.064), (0.50, 0.374, 0.067),
         (0.58, 0.370, 0.070), (0.66, 0.380, 0.074), (0.735, 0.385, 0.079), (0.80, 0.325, 0.098), (0.875, 0.235, 0.110), (0.95, 0.07, 0.118), (1.03, -0.10, 0.12),
         (1.10, -0.30, 0.12), (1.22, -0.55, 0.10), (1.30, -0.75, 0.10), (1.40, REAR_Y, 0.10)]
UPPER = [(0, 0.463, 0.116), (0.10, 0.463, 0.116), (0.171, 0.463, 0.116), (0.178, 0.421, 0.135), (0.27, 0.421, 0.135), (0.336, 0.419, 0.136), (0.40, 0.360, 0.158),
         (0.46, 0.307, 0.181), (0.505, 0.267, 0.199), (0.548, 0.232, 0.214), (0.62, 0.195, 0.219), (0.70, 0.150, 0.220), (0.80, 0.090, 0.222), (0.90, -0.040, 0.226),
         (0.98, -0.20, 0.230), (1.06, -0.45, 0.235), (1.14, -0.75, 0.235), (1.22, REAR_Y, 0.235)]
def plane(pts):
    mid = mul(tuple(map(sum, zip(*pts))), 1 / len(pts)); n = (0, 0, 0)
    for i in range(len(pts)): n = add(n, cross(sub(pts[i - 1], mid), sub(pts[i], mid)))
    n = norm(n); return mid, (n if dot(n, mul(mid, -1)) > 0 else mul(n, -1))
SKIN = [plane(g) for g in (WS, W1, W2)] + [plane([top[3], top[4], low[4], low[3]])]
# where a pilot's eyes are (right side): from two photos with pilots in the seats, and from what a pilot has to see: 17 degrees
# down over the glareshield, some 21 up under the brow (FAA AC 25.773-1, straight ahead)
EYES = (0.53, 0.07, -0.05)
rows = []
for i, (l, u) in enumerate(zip(LOWER, UPPER)):
    # (kept clear of the trim: 12 mm inside it at least)
    for _ in range(40):
        if min(dot(sub(l, m), n) for m, n in SKIN) >= (TRIM + 0.012 if i < 16 else 0.012): break
        l = add(l, mul(norm(sub((0, -1.0, 0.15), l)), 0.002))
    # (its underside: straight ahead over the windscreen, sideways over the side windows, rising a little more steeply than
    # the pilot looks past the edge, so that the edge is all that is in the way)
    k = min(1, max(0, (i - 7) / 5)); s = sub(l, EYES); rise = math.tan(min(0.7, max(0.12, math.atan2(s[2], math.hypot(s[0], s[1])) + math.radians(5))))
    out = norm((0.05 + 0.95 * k, 1 - 0.95 * k, 0)); out = norm((out[0], out[1], rise))
    f = sub(u, l); bulge = norm(sub(mul(out, -1), mul(norm(f), dot(mul(out, -1), norm(f)))))
    reach = min(t for t in (dot(sub(m, l), n) / dot(out, n) for m, n in SKIN if dot(out, n) < -0.05) if t > 0) + 0.012
    R, up = 0.014, norm(f)
    face = [add(add(l, mul(f, t)), mul(bulge, 0.16 * math.sqrt(dot(f, f)) * math.sin(math.pi * t) ** 0.8 if 0 < t < 1 else 0)) for t in (1, 0.86, 0.7, 0.52, 0.34, 0.18)]
    corner = [add(l, add(mul(up, R * (1 - math.sin(a))), mul(out, R * (1 - math.cos(a))))) for a in (0.0, 0.5, 1.05, math.pi / 2)]
    rows.append(face + corner + [add(l, mul(out, reach * 0.5)), add(l, mul(out, max(reach, R + 0.004)))])
def smoothed(rows, n=3):
    """more stations between the measured ones (Catmull-Rom)"""
    out = []
    for i in range(len(rows) - 1):
        a, b, c, d = rows[max(0, i - 1)], rows[i], rows[i + 1], rows[min(len(rows) - 1, i + 2)]
        for k in range(n):
            t = k / n
            out.append([tuple(0.5 * (2 * q + (r - p) * t + (2 * p - 5 * q + 4 * r - s) * t * t + (3 * q - p - 3 * r + s) * t ** 3) for p, q, r, s in zip(*z)) for z in zip(a, b, c, d)])
    return out + [rows[-1]]
R1 = rows[:3] + smoothed(rows[3:])   # (the step where the overhead panel's middle column reaches further ahead stays sharp)
loft([list(c) for c in list(zip(*R1))[:10]], BROW, toward=(0, -0.9, -0.1))
loft([list(c) for c in list(zip(*R1))[9:]], UNDERSIDE, toward=(0, 0.2, -1.2))

# the overhead panel's plane goes up aft at 24 degrees; the light beams along both its sides lie in it, each with a ridge
# beside the panel and a groove where the ceiling begins (t: metres aft along it, h: down from it)
def spine(t):
    """the point t metres aft of the panel's front edge: the slope, levelling out behind the panel"""
    a0 = math.radians(24); y, z = 0.415 - min(t, 0.76) * math.cos(a0), 0.133 + min(t, 0.76) * math.sin(a0)
    q = 0.76
    while q < t:
        d = min(0.02, t - q); a = a0 * max(0.0, 1 - (q - 0.76) / 0.55); y -= d * math.cos(a); z += d * math.sin(a); q += d
    return y, z
def on(x, t, h=0.0):
    y, z = spine(t); y2, z2 = spine(t + 0.01); l = math.hypot(y2 - y, z2 - z); return (x, y + h * (z2 - z) / l * -1, z - h * -(y2 - y) / l)
T_END = 0.76
while spine(T_END)[0] > REAR_Y: T_END += 0.005
VX = [(0.0, 0.340), (0.20, 0.545), (0.44, 0.553), (0.72, 0.525), (1.2, 0.50), (3, 0.50)]
def valley(t):
    for (a, p), (b, q) in zip(VX, VX[1:]):
        if t <= b: return p + (q - p) * (t - a) / (b - a)
ts = [0, 0.04, 0.08, 0.12, 0.16, 0.20, 0.27, 0.34, 0.44, 0.54, 0.64, 0.74, 0.86, 1.0, 1.2, 1.5, T_END]
beam = []
for t in ts:
    v = valley(t); r = 0.334 + 0.036 * min(1, t / 0.30); e = min(1, t / 0.05)
    beam.append([on(0.329, t, -0.004), on(0.331, t, 0.003 + 0.004 * e), on(max(r, 0.333), t, 0.006 + 0.014 * e), on(r + (v - r) * 0.08, t, 0.006 + 0.016 * e), on(r + (v - r) * 0.4, t, 0.005 + 0.018 * e), on(r + (v - r) * 0.72, t, 0.004 + 0.013 * e), on(r + (v - r) * 0.93, t, 0.002 + 0.006 * e), on(v, t, -0.010)])
loft([list(c) for c in zip(*beam)], [FAIR_IN] * 2 + [FAIRING] * 5, toward=(0, -0.6, -0.8))
loft([beam[i] for i in range(6)][0:1] + [[add(p, (0, 0.004, 0.03)) for p in beam[0]]], FAIRING, toward=(0, 3, 0))
# (its front end: a step down onto the brow, a dark line under it)
front = [beam[k][-1] for k in range(6)]
loft([front, [add(p, (0, 0.006, 0.03)) for p in front]], SEAM, toward=(0.9, 1.5, 0))
# the ceiling from the groove out to the brow
edge = [(0.548, 0.232, 0.214)] + UPPER[10:]
et = [0.20, 0.27, 0.34, 0.44, 0.58, 0.76, 1.02, 1.34, T_END]
C0 = [on(valley(t) - 0.004, t, -0.008) for t in et]
CE = [C0, [add(mix(a, b, 0.33), (0, 0, 0.014 * min(1, i / 3))) for i, (a, b) in enumerate(zip(C0, edge))], [add(mix(a, b, 0.68), (0, 0, 0.016 * min(1, i / 3))) for i, (a, b) in enumerate(zip(C0, edge))], [add(b, (0, 0, 0.004)) for b in edge], [add(b, (0.035, 0.02, 0.006)) for b in edge]]
loft([list(c) for c in zip(*smoothed([list(c) for c in zip(*CE)], 3))], CEILING, toward=(0, -0.6, -0.6))
back = [t for t in ts if t >= 0.74]
loft([[on(0, t, -0.002) for t in back], [on(0.334, t, -0.002) for t in back]], CEILING, toward=(0, -0.6, -0.8))
RZ = spine(T_END)[1]

# below the windows down to the floor; the footwell's front and the rear wall with its door
bot = [(0, 1.40, FLOOR_Z), (1.10, 0.95, FLOOR_Z), (1.55, 0.05, FLOOR_Z), (1.80, -0.75, FLOOR_Z), (1.80, REAR_Y, FLOOR_Z)]
loft([low[1:], bot[1:]], WALL)
quad(low[0], low[1], bot[1], bot[0], WELL)
for a, b in zip(bot, bot[1:]):
    tri((0, -0.4, FLOOR_Z), a, b, FLOOR, toward=(0, -0.4, 1))
tri((0, -0.4, FLOOR_Z), bot[4], (0, REAR_Y, FLOOR_Z), FLOOR, toward=(0, -0.4, 1))
rear = [(0.35, REAR_Y, RZ + 0.02), (0.55, REAR_Y, RZ + 0.02), UPPER[-1], LOWER[-1], mix(top[4], low[4], 0.21), low[4], bot[4], (0.35, REAR_Y, FLOOR_Z)]
for a, b in zip(rear[1:], rear[2:]): tri(rear[0], a, b, REAR)
quad((0, REAR_Y, RZ + 0.02), (0.35, REAR_Y, RZ + 0.02), (0.35, REAR_Y, FLOOR_Z), (0, REAR_Y, FLOOR_Z), DOOR)

def main():
    d = open(OUT, 'rb').read()
    n = struct.unpack_from('<I', d, 8)[0]
    kept = [d[12 + i * 36:48 + i * 36] for i in range(n) if tuple(d[12 + i * 36 + 9:12 + i * 36 + 12]) in KEEP]
    out = bytearray()
    for P, N, col in tris:
        for p, m in zip(P, N):
            out += struct.pack('<hhh', *(round(c * 1000) for c in p)) + struct.pack('<bbb', *(max(-127, min(127, round(c * 127))) for c in m)) + bytes(col)
    with open(OUT, 'wb') as f:
        f.write(b'A35S' + struct.pack('<II', 1, len(kept) + len(tris)) + b''.join(kept) + out)
    print(f'{len(kept)} triangles kept, {len(tris)} made')

if __name__ == '__main__':
    main()
