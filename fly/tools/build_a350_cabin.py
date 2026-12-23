#!/usr/bin/env python3
"""The A350's cabin with its light baked in: seats, pedals, side-sticks, tillers, the opening side windows with their
cranks, the tablets on their arms, and the walls, floor and bare dashboard round them. Writes cockpits/A350-cabin.bin,
which src/a350cabin.js draws here and src/cabin.rs in the Rust app.

    python3 tools/build_a350_cabin.py <A350-panels.bin> [out]     (numpy, pillow, opencv-python-headless and a C compiler)

A350-panels.bin (tools/export_a350_panels.mjs, the Rust app's cockpits/) is only looked at for where the plates and buttons
stand in the light. The walls, windows, brow and ceiling come from cockpits/A350-shell.bin (build_a350_windows.py's part of
it); everything else is made here, after photos of the real flight deck on Wikimedia Commons, compared with them from the
same places: "A350-900 full flight simulator cockpit VHHH", "Airbus A-350 XWB F-WWYB cockpit view" and the two of the
A350's demonstration at Tehran Mehrabad; no photo is in it. The real A350's side windows don't open (its way out is a hatch
in the roof): the crank and the sliding pane are the game's own, and so are the tablets.

Frame: src/cockpit3d.js's (metres, x right, y ahead, z up, from between the pilots' eyes). Only the right half is made, the
left is its mirror image; what can't be mirrored (words) is made for both sides.

The file: "A35C", version, then u32 lengths: the packed part, and each picture. The packed part (gzip): the JSON's length
(u32), the JSON, the corners, the triangles (u32 x 3). A corner, 20 bytes: position 3 x i16 (0.1 mm), 0, normal 3 x i8, 0,
place in the picture 2 x f16 (repeats), colour sRGB 3 x u8 with the baked light in it, 0. The JSON: `mats` (rough, metal,
tex and nor: which picture or -1, alpha), `parts` (name, mirror, piv: what it turns about, at: { material: [first
triangle, how many] }), `plates` (each plate's light, 7 x 7 from its top left corner), `pane` (how the window slides).
"""
import gzip, io, json, math, os, struct, subprocess, sys, tempfile

import cv2
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, '..')
EYE = 0.53
A = np.array
rng = np.random.default_rng(350)

# ---------------------------------------------------------------- materials
SEAT, PLASTIC, BLACK, CARPET, METAL, DECAL, GLASS, SCREEN, RIB = range(9)
MATS = [
    dict(name='seat', rough=0.95, metal=0, tex=0, nor=1),
    dict(name='plastic', rough=0.82, metal=0, tex=-1, nor=2),
    dict(name='black', rough=0.52, metal=0, tex=-1, nor=2),
    dict(name='carpet', rough=1.0, metal=0, tex=3, nor=4),
    dict(name='metal', rough=0.34, metal=0.85, tex=-1, nor=-1),
    dict(name='decal', rough=0.7, metal=0, tex=5, nor=-1, alpha=1),
    dict(name='glass', rough=0.05, metal=0, tex=-1, nor=-1, alpha=1),
    dict(name='screen', rough=0.2, metal=0, tex=-1, nor=-1),
    dict(name='rib', rough=0.6, metal=0.35, tex=-1, nor=6),
]
hexc = lambda c: A([(c >> 16) & 255, (c >> 8) & 255, c & 255], float) / 255
SHELL_GREY, CONSOLE, PANEL, DARK, INK, STEEL = hexc(0x7a92aa), hexc(0x54687e), hexc(0x5a6e84), hexc(0x22252a), hexc(0x15171a), hexc(0xb4bac0)

# ---------------------------------------------------------------- shapes
parts = {}   # name -> dict(mirror, piv, tris: [(P 3x3, N 3x3, UV 3x2, colour 3, material, finest edge)])
cur = ['static']


def part(name, mirror=True, piv=(0, 0, 0)):
    parts.setdefault(name, dict(mirror=mirror, piv=tuple(piv), tris=[]))
    cur[0] = name


part('static')
part('fixed', mirror=False)
part('static')


def emit(P, N, UV, col, mat, fine=0.012):
    P, N, UV = np.asarray(P, float), np.asarray(N, float), np.asarray(UV, float)
    a = np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0])
    ok = np.linalg.norm(a, axis=1) > 1e-10
    back = (a * N.sum(1)).sum(1) < 0  # (its corners the way round its normals say)
    P, N, UV = P.copy(), N.copy(), UV.copy(); P[back], N[back], UV[back] = P[back][:, ::-1], N[back][:, ::-1], UV[back][:, ::-1]
    parts[cur[0]]['tris'].append((P[ok], N[ok], UV[ok], np.asarray(col, float), mat, fine))


def boxuv(P, N, scale):
    """places in a picture that repeats every `scale` metres, laid on from the side each triangle faces"""
    k = np.abs(N.sum(1)).argmax(1)
    ax = A([[1, 2], [0, 2], [0, 1]])[k]
    return np.stack([np.take_along_axis(P[:, i], ax, 1) for i in range(3)], 1) / scale


def grid(P, col, mat, uv=None, closed=(False, False), flip=False, fine=0.012, scale=0.12, N=None, toward=None):
    """a surface through rows of points P[i][j], smooth; `toward`: a point its front looks at"""
    P = np.asarray(P, float)
    if closed[0]: P = np.concatenate([P, P[:1]]); N = None if N is None else np.concatenate([N, N[:1]])
    if closed[1]: P = np.concatenate([P, P[:, :1]], 1); N = None if N is None else np.concatenate([N, N[:, :1]], 1)
    if N is None:
        def d(Q, ax, cl):
            g = np.gradient(Q, axis=ax)
            if cl:
                a = np.take(Q, [1], ax) - np.take(Q, [-2], ax)
                s = [slice(None)] * 3; s[ax] = slice(0, 1); g[tuple(s)] = a / 2; s[ax] = slice(-1, None); g[tuple(s)] = a / 2
            return g
        N = np.cross(d(P, 0, closed[0]), d(P, 1, closed[1]))
        l = np.linalg.norm(N, axis=2, keepdims=True)
        bad = l[..., 0] < 1e-12
        N = N / np.maximum(l, 1e-12)
        if bad.any():  # (a cap's middle: its neighbours' mean)
            for i, j in zip(*np.where(bad)): N[i, j] = N[max(0, min(len(N) - 1, i + (1 if i == 0 else -1)))].mean(0)
        if flip: N = -N
        if toward is not None: N = np.where(((A(toward, float) - P) * N).sum(2, keepdims=True) < 0, -N, N)
    i, j = np.meshgrid(np.arange(P.shape[0] - 1), np.arange(P.shape[1] - 1), indexing='ij'); i, j = i.ravel(), j.ravel()
    t = [(i, j), (i + 1, j), (i + 1, j + 1)], [(i, j), (i + 1, j + 1), (i, j + 1)]
    for q in t:
        if flip: q = [q[0], q[2], q[1]]
        Pt = np.stack([P[a, b] for a, b in q], 1); Nt = np.stack([N[a, b] for a, b in q], 1)
        if uv is None: UV = boxuv(Pt, Nt, scale)
        elif callable(uv): UV = uv(Pt, Nt)
        else: UV = np.stack([uv[a, b] for a, b in q], 1)
        emit(Pt, Nt, UV, col, mat, fine)


def rbox(c, size, r, col, mat, warp=None, R=None, n=(1, 1, 1), arc=3, fine=0.012, uv=None, scale=0.12):
    """a box with round edges; `warp` bends it (points about its middle), `R` turns it"""
    h = A(size, float) / 2
    r = min(r, *(h * 0.999))
    for ax in range(3):
        for s in (-1, 1):
            u, v = [(1, 2), (2, 0), (0, 1)][ax]
            def line(k):
                a = np.linspace(0, math.pi / 4, arc + 1)[1:]
                e = r * np.tan(a)  # (even steps round the edge)
                m = np.linspace(-(h[k] - r), h[k] - r, n[k] + 1)
                return np.concatenate([m[0] - e[::-1], m, m[-1] + e])
            U, W = np.meshgrid(line(u), line(v), indexing='ij')
            p = np.zeros(U.shape + (3,)); p[..., ax] = s * h[ax]; p[..., u] = U; p[..., v] = W
            core = np.clip(p, -(h - r), h - r); d = p - core; l = np.linalg.norm(d, axis=2, keepdims=True)
            N = d / np.maximum(l, 1e-9); p = core + N * r
            if warp is not None:
                p = warp(p); N = None
            if R is not None:
                p = p @ R.T; N = None if N is None else N @ R.T
            grid(p + A(c, float), col, mat, uv=uv, N=N, flip=s < 0, fine=fine, scale=scale)


def rot(ax, deg):
    a = math.radians(deg); c, s = math.cos(a), math.sin(a)
    return {'x': A([[1, 0, 0], [0, c, -s], [0, s, c]]), 'y': A([[c, 0, s], [0, 1, 0], [-s, 0, c]]), 'z': A([[c, -s, 0], [s, c, 0], [0, 0, 1]])}[ax]


def basis(n, up=(0, 0, 1)):
    """right, up and out of a face whose normal is n"""
    n = A(n, float) / np.linalg.norm(n); r = np.cross(up if abs(n @ A(up, float)) < 0.999 else (0, 1, 0), n); r /= np.linalg.norm(r)
    return np.stack([r, np.cross(n, r), n], 1)


def sec(w, d, e, m):
    """a rounded outline, w by d, e: 2 an ellipse, more: squarer"""
    a = np.linspace(0, 2 * math.pi, m, endpoint=False); c, s = np.cos(a), np.sin(a)
    return np.stack([np.sign(c) * np.abs(c) ** (2 / e) * w / 2, np.sign(s) * np.abs(s) ** (2 / e) * d / 2], 1)


def loft(rows, col, mat, m=28, R=None, at=(0, 0, 0), cap=(True, True), fine=0.008, scale=0.12):
    """rows of outlines up a stalk: (x, y, z, w, d, squareness)"""
    P = [np.concatenate([sec(w, d, e, m) + [x, y], np.full((m, 1), z)], 1) for x, y, z, w, d, e in rows]
    if cap[0]: P = [np.broadcast_to(P[0].mean(0), P[0].shape)] + [P[0]] + P
    if cap[1]: P = P + [P[-1]] + [np.broadcast_to(P[-1].mean(0), P[-1].shape)]
    P = np.stack(P)
    if R is not None: P = P @ R.T
    grid(P + A(at, float), col, mat, closed=(False, True), flip=True, fine=fine, scale=scale)


def disc(c, r, h, col, mat, R=None, m=28, bev=0.0015, fine=0.008):
    b = min(bev, h / 3, r / 3)
    loft([(0, 0, 0, 2 * r, 2 * r, 2), (0, 0, h - b, 2 * r, 2 * r, 2), (0, 0, h, 2 * (r - b), 2 * (r - b), 2)], col, mat, m=m, R=R, at=c, fine=fine)


def tube(path, r, col, mat, m=12, fine=0.01, closed=False, flat=1.0):
    path = np.asarray(path, float)
    T = np.gradient(path, axis=0); T /= np.linalg.norm(T, axis=1, keepdims=True)
    u = np.cross(T[0], [0, 0, 1]);
    if np.linalg.norm(u) < 1e-3: u = np.cross(T[0], [1, 0, 0])
    rows = []; r = np.broadcast_to(np.asarray(r, float), (len(path),))
    for p, t, q in zip(path, T, r):
        u = u - t * (u @ t); u /= np.linalg.norm(u); w = np.cross(t, u); a = np.linspace(0, 2 * math.pi, m, endpoint=False)
        rows.append(p + q * (np.cos(a)[:, None] * u + flat * np.sin(a)[:, None] * w))
    rows = [np.broadcast_to(path[0], rows[0].shape)] + [rows[0]] + rows + [rows[-1]] + [np.broadcast_to(path[-1], rows[0].shape)]
    grid(np.stack(rows), col, mat, closed=(False, True), flip=True, fine=fine)


def bez(ps, n=14):
    """a smooth way through points (Catmull-Rom)"""
    p = np.asarray(ps, float); p = np.concatenate([[2 * p[0] - p[1]], p, [2 * p[-1] - p[-2]]]); out = []
    for i in range(1, len(p) - 2):
        for t in np.linspace(0, 1, n, endpoint=False):
            out.append(0.5 * ((2 * p[i]) + (-p[i - 1] + p[i + 1]) * t + (2 * p[i - 1] - 5 * p[i] + 4 * p[i + 1] - p[i + 2]) * t ** 2 + (-p[i - 1] + 3 * p[i] - 3 * p[i + 1] + p[i + 2]) * t ** 3))
    return A(out + [p[-2]])


def strap(path, wide, across, col, n=10, thick=0.0022):
    """a belt along a path, flat; `across`: which way its width lies at each point"""
    p = bez(path, n); w = np.stack([np.interp(np.linspace(0, 1, len(p)), np.linspace(0, 1, len(across)), A(across, float)[:, k]) for k in range(3)], 1)
    T = np.gradient(p, axis=0); T /= np.linalg.norm(T, axis=1, keepdims=True)
    w = w - T * (w * T).sum(1, keepdims=True); w /= np.linalg.norm(w, axis=1, keepdims=True); up = np.cross(w, T)
    ring = [p + w * wide / 2 + up * thick, p - w * wide / 2 + up * thick, p - w * wide / 2, p + w * wide / 2]
    for i in range(4):
        a, b = ring[i], ring[(i + 1) % 4]; grid(np.stack([a, b]), col, BLACK, fine=0.01, scale=0.05)
        grid(np.stack([a, b]), col, BLACK, fine=0.01, scale=0.05, flip=True)


def quad(tl, tr, bl, br, col, mat, uv=((0, 0), (1, 0), (0, 1), (1, 1)), fine=0.012, two=False):
    P = A([[tl, bl, tr], [tr, bl, br]], float); U = A(uv, float); UV = A([[U[0], U[2], U[1]], [U[1], U[2], U[3]]])
    n = np.cross(P[0, 1] - P[0, 0], P[0, 2] - P[0, 0]); n /= np.linalg.norm(n)
    N = np.broadcast_to(n, P.shape)
    if mat not in (DECAL, SCREEN): UV = boxuv(P, N, 0.12)
    emit(P, N, UV, col, mat, fine)
    if two: emit(P[:, ::-1], -N, UV[:, ::-1], col, mat, fine)


# ---------------------------------------------------------------- words and signs: a picture of them all
DW, DH = 1024, 1024
decals = Image.new('RGBA', (DW, DH), (0, 0, 0, 0))
dplace = {}


def make_decals():
    from PIL import ImageDraw, ImageFont
    d = ImageDraw.Draw(decals)
    fnt = lambda s: ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', s)
    x = y = row = 0

    def cell(name, w, h):
        nonlocal x, y, row
        if x + w > DW: x, y, row = 0, y + row + 4, 0
        dplace[name] = (x, y, w, h); at = (x, y); x += w + 4; row = max(row, h)
        return at

    def sign(name, w, h, lines, ink, ground=None, size=30, r=8, edge=None):
        a, b = cell(name, w, h)
        if ground: d.rounded_rectangle([a, b, a + w - 1, b + h - 1], r, fill=ground, outline=edge, width=3 if edge else 0)
        for i, t in enumerate(lines): d.text((a + w / 2, b + h * (i + 0.5) / len(lines)), t, font=fnt(size), fill=ink, anchor='mm')
    sign('vest', 300, 54, ['2 LIFE VESTS'], '#f4f6f8', '#b3242b', 32)
    sign('a350', 220, 90, ['A350'], '#20303c', '#d9c26a', 56, 34)
    sign('pedals', 300, 96, ['TO ADJUST', 'PEDALS'], '#d8dde2', None, 36)
    sign('vert', 110, 34, ['VERT'], '#dfe4e9', None, 28)
    sign('lumbar', 150, 34, ['LUMBAR'], '#dfe4e9', None, 28)
    sign('recline', 150, 34, ['RECLINE'], '#dfe4e9', None, 28)
    sign('open', 330, 74, ['◀ OPEN   CLOSE ▶'], '#f4f6f8', None, 30)
    sign('window', 330, 44, ['SLIDING WINDOW'], '#f4f6f8', '#b3242b', 28)
    sign('hatch', 300, 60, ['ESCAPE HATCH'], '#f4f6f8', '#b3242b', 34)
    sign('pull', 170, 60, ['PULL'], '#b3242b', '#f4f6f8', 38)
    sign('oxy', 230, 80, ['OXYGEN', 'MASK'], '#eef2f5', None, 32)
    sign('steer', 260, 34, ['NOSE WHEEL'], '#dfe4e9', None, 28)
    # a grille's holes, a slotted air outlet, the stick's top
    a, b = cell('holes', 320, 200)
    for i in range(20):
        for j in range(12):
            q = (a + 8 + i * 16 + (j % 2) * 8, b + 8 + j * 16)
            if q[0] < a + 316: d.ellipse([q[0] - 4.2, q[1] - 4.2, q[0] + 4.2, q[1] + 4.2], fill=(10, 11, 13, 255))
    a, b = cell('slots', 640, 72)
    d.rounded_rectangle([a, b, a + 639, b + 71], 20, fill=(34, 37, 42, 255), outline=(20, 22, 25, 255), width=4)
    for i in range(26):
        d.rounded_rectangle([a + 14 + i * 23.8, b + 10, a + 30 + i * 23.8, b + 61], 5, fill=(6, 7, 8, 255))
    # the long air outlet under the side window (two rows of holes), the loudspeaker in the console's front
    a, b = cell('outlet', 900, 76)
    d.rounded_rectangle([a, b, a + 899, b + 75], 37, fill=(58, 66, 76, 255), outline=(26, 29, 33, 255), width=5)
    for i in range(20):
        for j in range(2): d.rounded_rectangle([a + 26 + i * 42.6, b + 12 + j * 27, a + 62 + i * 42.6, b + 35 + j * 27], 5, fill=(7, 8, 9, 255))
    a, b = cell('speaker', 440, 300); put = np.random.default_rng(3); spots = []
    while len(spots) < 250:
        q = put.normal(0, 1, 2) * (92, 62); 
        if (q[0] / 205) ** 2 + (q[1] / 138) ** 2 < 1 and all((q[0] - u) ** 2 + (q[1] - v) ** 2 > 150 for u, v in spots): spots.append(q)
    for u, v in spots: d.ellipse([a + 220 + u - 3.4, b + 150 + v - 3.4, a + 220 + u + 3.4, b + 150 + v + 3.4], fill=(20, 23, 27, 255))
    a, b = cell('trims', 200, 200)
    d.ellipse([a + 4, b + 4, a + 195, b + 195], outline=(225, 230, 235, 255), width=5)
    for i in range(21):
        t = math.pi * (0.1 + 0.8 * i / 20); c, s = math.cos(t), -math.sin(t); l = 22 if i % 5 == 0 else 12
        d.line([a + 100 + c * 92, b + 100 + s * 92, a + 100 + c * (92 - l), b + 100 + s * (92 - l)], fill=(225, 230, 235, 255), width=4)


def decal(name, c, n, up, w, h=None, both=True):
    """a sign on a face, on the right side and (its words the right way round) on the left one"""
    x, y, pw, ph = dplace[name]
    if h is None: h = w * ph / pw
    was = cur[0]; part('fixed', mirror=False)
    u0, v0, u1, v1 = x / DW, y / DH, (x + pw) / DW, (y + ph) / DH
    for s in ((1, -1) if both else (1,)):
        m = A([s, 1, 1], float); B = basis(A(n, float) * m, A(up, float) * m); o = A(c, float) * m + B[:, 2] * 0.0012
        p = lambda a, b: o + B[:, 0] * a * w / 2 + B[:, 1] * b * h / 2
        quad(p(-1, 1), p(1, 1), p(-1, -1), p(1, -1), (1, 1, 1), DECAL, ((u0, v0), (u1, v0), (u0, v1), (u1, v1)))
    cur[0] = was


# ---------------------------------------------------------------- the cloth of the seats: a picture and its relief
SW = 2048
REG = dict(cushion=(0, 0, 1040, 1120), back=(1044, 0, 1000, 1320), plain=(0, 1124, 1040, 600), head=(1044, 1324, 960, 520))


def blur(a, s): return cv2.GaussianBlur(a, (0, 0), s)


def relief(h, k):
    """a height map (pixels high) as a relief picture, x right and y down the picture"""
    gx = np.roll(h, -1, 1) - np.roll(h, 1, 1); gy = np.roll(h, -1, 0) - np.roll(h, 1, 0)
    n = np.stack([-gx * k, -gy * k, np.full_like(h, 2.0)], 2); n /= np.linalg.norm(n, axis=2, keepdims=True)
    return np.clip(np.rint((n * 0.5 + 0.5) * 255), 0, 255).astype(np.uint8)


def noise(n, s, seed=None):
    a = rng.standard_normal((n, n)).astype(np.float32)
    f = np.fft.rfft2(a); k = np.fft.fftfreq(n)[:, None] ** 2 + np.fft.rfftfreq(n)[None] ** 2
    b = np.fft.irfft2(f * np.exp(-2 * (math.pi * s) ** 2 * k), (n, n)).astype(np.float32)
    return b / b.std()


def seat_cloth():
    H = np.zeros((SW, SW), np.float32); yy, xx = np.mgrid[0:SW, 0:SW].astype(np.float32)
    weave = np.sin(xx * math.pi / 2.5) * np.sin(yy * math.pi / 2.5)
    base = np.full((SW, SW, 3), hexc(0x565c69), np.float32)
    fine, mid, big = noise(SW, 1.2), noise(SW, 14), noise(SW, 60)
    base *= (1 + 0.055 * weave + 0.035 * fine + 0.03 * mid + 0.035 * big)[..., None]
    # (stars of eight thin rays woven in, large and small, strewn about; the picture is some 2 pixels to a millimetre)
    pen = np.zeros((SW, SW), np.uint8); lay = np.random.default_rng(7); put = []
    for _ in range(9000):
        x, y, k = lay.uniform(0, SW), lay.uniform(0, SW), lay.choice([66, 52, 34, 22, 14], p=[0.10, 0.18, 0.24, 0.24, 0.24])
        if any((x - a) ** 2 + (y - b) ** 2 < ((k + q) * 1.25 + 26) ** 2 for a, b, q in put): continue
        put.append((x, y, k)); t0 = lay.uniform(0, math.pi / 4)
        for q in range(8):
            l = k * (1.0 if q % 2 == 0 else 0.62) * lay.uniform(0.85, 1.05); t = t0 + q * math.pi / 4; w = max(1.6, k * 0.055); u, v = math.cos(t), math.sin(t)
            cv2.fillPoly(pen, [np.rint(A([(x - v * w, y + u * w), (x + u * l, y + v * l), (x + v * w, y - u * w)]) * 16).astype(np.int32)], 255, cv2.LINE_AA, 4)
    star = (pen.astype(np.float32) / 255 * (0.75 + 0.25 * np.clip(weave, -1, 1)))[..., None]; base = base * (1 - 0.62 * star) + A([0.66, 0.70, 0.76], np.float32) * 0.62 * star
    H += weave * 0.10 + fine * 0.08
    # the seams: a groove with stitches beside it, the cloth drawn in round them
    seams = np.zeros((SW, SW), np.uint8); st = np.zeros((SW, SW), np.uint8)

    def seam(pts, close=False):
        p = np.rint(A(pts)).astype(np.int32).reshape(-1, 1, 2); cv2.polylines(seams, [p], close, 255, 5, cv2.LINE_AA)
        q = A(pts, float); q = np.concatenate([q, q[:1]]) if close else q
        for a, b in zip(q[:-1], q[1:]):
            l = np.linalg.norm(b - a); t = (b - a) / max(l, 1e-6); nn = A([-t[1], t[0]])
            for s in np.arange(4, l - 8, 14):
                for side in (-9, 9): cv2.line(st, tuple(np.rint(a + t * s + nn * side).astype(int)), tuple(np.rint(a + t * (s + 8) + nn * side).astype(int)), 255, 2, cv2.LINE_AA)
    x, y, w, h = REG['cushion']  # (its front at the bottom of the picture)
    seam([(x + 200, y + 40), (x + 175, y + h * 0.5), (x + 190, y + h - 40)]); seam([(x + w - 200, y + 40), (x + w - 175, y + h * 0.5), (x + w - 190, y + h - 40)])
    seam([(x + 178, y + h * 0.42), (x + w / 2, y + h * 0.45), (x + w - 178, y + h * 0.42)])
    seam([(x + w / 2 - 62, y + h - 40), (x + w / 2 - 62, y + h - 300), (x + w / 2 - 34, y + h - 330), (x + w / 2 + 34, y + h - 330), (x + w / 2 + 62, y + h - 300), (x + w / 2 + 62, y + h - 40)])
    x, y, w, h = REG['back']
    seam([(x + 190, y + 20), (x + 165, y + h * 0.5), (x + 180, y + h - 20)]); seam([(x + w - 190, y + 20), (x + w - 165, y + h * 0.5), (x + w - 180, y + h - 20)])
    for t in (0.30, 0.55, 0.78): seam([(x + 170, y + h * t), (x + w / 2, y + h * (t + 0.012)), (x + w - 170, y + h * t)])
    x, y, w, h = REG['head']
    seam([(x + 150, y + 10), (x + 140, y + h - 10)]); seam([(x + w - 150, y + 10), (x + w - 140, y + h - 10)])
    s = seams.astype(np.float32) / 255; near = blur(s, 26); near /= near.max() + 1e-6
    H -= blur(s, 2.2) * 7; H -= near * 9; H += near * noise(SW, 9) * 0.9; H += blur(st.astype(np.float32) / 255, 0.8) * 1.6
    base *= (1 - 0.55 * blur(s, 2.5))[..., None] * (1 - 0.22 * near)[..., None]
    base = base + (st.astype(np.float32) / 255)[..., None] * 0.16
    x, y, w, h = REG['cushion']  # (the slot for the strap between the legs)
    cv2.rectangle(base, (x + w // 2 - 48, y + h - 316), (x + w // 2 + 48, y + h - 280), (0.04, 0.042, 0.05), -1, cv2.LINE_AA)
    H += noise(SW, 34) * 1.6
    return np.clip(base * 255, 0, 255).astype(np.uint8), relief(H, 0.55)


def region(name, w, h, cx=0.0, cy=0.0):
    """places in the cloth's picture for points (a across, b down it), w by h metres about (cx, cy)"""
    x, y, pw, ph = REG[name]
    def f(a, b):
        return np.stack([(x + 3 + np.clip((a - cx) / w + 0.5, 0, 1) * (pw - 6)) / SW, (y + 3 + np.clip((b - cy) / h + 0.5, 0, 1) * (ph - 6)) / SW], -1)
    return f


def tiles():
    n = 512
    # grained plastic and leather
    g = noise(n, 2.2); g = -np.abs(g); g = g + 0.6 * noise(n, 1.0); grain = relief(blur(np.tile(g, (3, 3)), 0.7)[n:2 * n, n:2 * n], 0.55)
    # carpet: tufts, dark and light threads
    t = noise(n, 1.1); u = noise(n, 1.4); yy, xx = np.mgrid[0:n, 0:n]; loops = np.sin(xx * 2 * math.pi / 6.4) * np.sin(yy * 2 * math.pi / 6.4)
    c = hexc(0x5b5753)[None, None] * (0.72 + 0.20 * t + 0.10 * loops + 0.05 * noise(n, 24))[..., None]
    c = np.where((u > 1.35)[..., None], c * 1.7, np.where((u < -1.35)[..., None], c * 0.45, c))
    carpet = np.clip(c * 255, 0, 255).astype(np.uint8); cn = relief(t * 0.9 + loops * 0.9, 0.8)
    # ribbed metal: small raised diamonds
    m = 256; yy, xx = np.mgrid[0:m, 0:m].astype(np.float32); q = np.zeros((m, m), np.float32)
    for i in range(4):
        for j in range(4):
            cx, cy = (i + 0.5) * 64, (j + 0.5) * 64; a = math.pi / 4 if (i + j) % 2 else -math.pi / 4
            dx, dy = xx - cx, yy - cy; p, r = dx * math.cos(a) + dy * math.sin(a), -dx * math.sin(a) + dy * math.cos(a)
            q = np.maximum(q, np.clip(1.4 - (p / 24) ** 2 - (r / 7) ** 2, 0, 1))
    return grain, carpet, cn, relief(q * 9, 0.5)


# ---------------------------------------------------------------- the free model's shell
def load_shell():
    b = open(os.path.join(ROOT, 'cockpits', 'A350-shell.bin'), 'rb').read(); n = struct.unpack_from('<I', b, 8)[0]
    d = np.frombuffer(b, dtype=np.dtype([('p', '<i2', 3), ('n', 'i1', 3), ('c', 'u1', 3)]), offset=12).reshape(n, 3)
    return d['p'] / 1000., d['n'] / 127., d['c'][:, 0] / 255.


SP, SN, SC = load_shell()


def hit(o, d):
    """where a ray meets the shell: the point and the face's normal, towards the ray's start"""
    o, d = A(o, float), A(d, float); d = d / np.linalg.norm(d); a = SP[:, 0]; e1, e2 = SP[:, 1] - a, SP[:, 2] - a; p = np.cross(d, e2); det = (e1 * p).sum(1); det = np.where(np.abs(det) < 1e-12, 1e-12, det)
    s = o - a; u = (s * p).sum(1) / det; q = np.cross(s, e1); v = (d * q).sum(1) / det; t = (e2 * q).sum(1) / det; ok = (u >= 0) & (v >= 0) & (u + v <= 1) & (t > 1e-4)
    i = np.where(ok)[0][t[ok].argmin()]; n = np.cross(e1[i], e2[i]); n /= np.linalg.norm(n)
    return o + d * t[i], n if n @ d < 0 else -n


def clip_half(P, N):
    """only what is right of the middle"""
    out = []
    for p, n in zip(P, N):
        poly = [(p[i], n[i]) for i in range(3)]; q = []
        for i in range(3):
            (a, na), (b, nb) = poly[i - 1], poly[i]
            if (a[0] < 0) != (b[0] < 0): t = a[0] / (a[0] - b[0]); q.append((a + (b - a) * t, na + (nb - na) * t))
            if b[0] >= 0: q.append((b, nb))
        for i in range(1, len(q) - 1): out.append(([q[0][0], q[i][0], q[i + 1][0]], [q[0][1], q[i][1], q[i + 1][1]]))
    return (A([o[0] for o in out]), A([o[1] for o in out])) if out else (np.zeros((0, 3, 3)),) * 2


def shell():
    part('static')
    lo, hi = SP.min(1), SP.max(1); mid = SP.mean(1); hexes = [tuple(np.rint(c * 255).astype(int)) for c in SC]
    # (only what build_a350_windows.py made; the free model's seats, consoles and small parts are not used here)
    free = {(0x57, 0x5c, 0x64), (0x3d, 0x43, 0x4d), (0x23, 0x26, 0x2b)}
    groups = {}
    for i in range(len(SP)):
        if hexes[i] in free or hi[i, 0] <= 0 or hi[i, 1] < -1.76: continue
        floor = hexes[i] == (45, 48, 54)
        groups.setdefault((CARPET if floor else PLASTIC, (1, 1, 1) if floor else tuple(SC[i])), []).append(i)
    for (mat, col), ids in groups.items():
        P, N = clip_half(SP[ids], SN[ids])
        g = np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0]); back = (g * N.sum(1)).sum(1) < 0
        P[back] = P[back][:, ::-1]; N[back] = N[back][:, ::-1]
        N = N / np.maximum(np.linalg.norm(N, axis=2, keepdims=True), 1e-9)
        seal = tuple(np.rint(A(col) * 255).astype(int)) == (28, 30, 33)   # (the rubber round the panes is smooth: one spot of the grain's picture)
        emit(P, N, boxuv(P, N, 0.5 if mat == CARPET else 0.12) * (0 if seal else 1), col, mat, 0.010)
        if mat == PLASTIC and tuple(np.rint(A(col) * 255).astype(int)) not in ((58, 61, 66), (44, 47, 51)): emit(P - N * 0.004, N, boxuv(P, N, 0.12), tuple(A(col) * 0.7), mat, 9)   # (once more, just behind: no daylight through the seams; the brow has the trim behind it)


# ---------------------------------------------------------------- the bare dashboard (src/cockpit3d.js A350's numbers)
G = dict(lean=0.2887, panel=dict(y=0.745, z=-0.466, top=-0.330, bot=-0.598), wing=dict(frm=0.595, dir=A([0.9037, -0.4211, 0.0768]), end=0.448),
         lip=dict(mid=(0.291, 0.504, -0.136), side=(0.372, 0.512, -0.186), end=(0.870, 0.500, -0.182)),
         face=dict(top=(0.566, -0.161), bot=(0.546, -0.243), sideTop=-0.207, endY=0.531),
         ped=dict(slope=[(0.287, 0.716, -0.582), (0.268, 0.530, -0.7505)], fore0=(0.256, 0.500, -0.726)), ovh=dict(y=0.415, z=0.133, rise=24, w=0.329, len=0.743, mid=0.171, fwd=0.0474))


def dashboard():
    part('static'); mix = lambda a, b, t: a + (b - a) * t; cl = lambda t: min(1, max(0, t)); sm = lambda t: t * t * (3 - 2 * t)
    L, F, W = G['lip'], G['face'], G['wing']; lean = math.atan(G['lean'])
    hump = lambda x: sm(cl((L['side'][0] - x) / (L['side'][0] - L['mid'][0]))); out = lambda x: cl((x - L['side'][0]) / (L['end'][0] - L['side'][0]))
    lip = lambda x: (mix(mix(L['side'][1], L['end'][1], out(x)), L['mid'][1], hump(x)), mix(mix(L['side'][2], L['end'][2], out(x)), L['mid'][2], hump(x)))
    fy = lambda x, z: mix(F['bot'][0], F['endY'], out(x)) + (F['top'][0] - F['bot'][0]) * (z - F['bot'][1]) / (F['top'][1] - F['bot'][1])
    ftop = lambda x: (lambda z: (fy(x, z), z))(mix(F['sideTop'], F['top'][1], hump(x)))
    xs = sorted(set([0, 0.1, 0.2] + [L['mid'][0] + (L['side'][0] - L['mid'][0]) * i / 10 for i in range(11)] + [L['side'][0] + (L['end'][0] - L['side'][0]) * i / 12 for i in range(13)] + [W['frm']]))
    u_of = lambda x: x if x <= W['frm'] else W['frm'] + (x - W['frm']) / W['dir'][0]

    def pan(u, v):
        z = G['panel']['top'] - v * math.cos(lean); q = A([min(u, W['frm']), G['panel']['y'] + G['lean'] * (z - G['panel']['z']), z])
        return q + (W['dir'] * (u - W['frm']) if u > W['frm'] else 0)
    cols = []
    for x in xs:
        (ly, lz), (ty, tz), r = lip(x), ftop(x), 0.008; zs = -0.40 + 0.13 * out(x); sill = max(0.62, (0.591 - 0.356 * x - 0.628 * zs) / 0.692 - 0.05)
        cols.append([(x, ty, tz), (x, ty - 0.012, tz + 0.001), (x, ly + 0.004, lz - r * 1.9), (x, ly - 0.002, lz - r), (x, ly + 0.004, lz - r * 0.25), (x, ly + 0.018, lz), (x, ly + 0.06, lz - 0.012), (x, sill, zs - 0.02)])
    grid(A(cols), INK * 1.05, BLACK, fine=0.015, scale=0.08)
    bot = [(x, fy(x, F['bot'][1]), F['bot'][1]) for x in xs]
    grid(A([[(x,) + ftop(x) for x in xs], bot]), hexc(0x1b1e22), PLASTIC, toward=(0, -0.3, -0.1))
    grid(A([bot, [pan(u_of(min(x, 0.93)), 0) + [0, 0.004, 0.010] for x in xs]]), hexc(0x101113), PLASTIC, toward=(0, 0.3, -1.2))
    grid(A([[(x, y + 0.002, z + 0.002) for x, y, z in bot], [pan(u_of(min(x, 0.93)), 0) + [0, 0.004, 0.012] for x in xs]]), hexc(0x101113), PLASTIC, toward=(0, 0.3, 3))  # (its top side: seen past the lip)
    v1 = (G['panel']['top'] - G['panel']['bot']) / math.cos(lean); ue = W['frm'] + W['end']
    for a, b in ((0, W['frm']), (W['frm'], ue)): grid(A([[pan(a, 0), pan(b, 0)], [pan(a, v1), pan(b, v1)]]), PANEL, PLASTIC, toward=(0, -0.3, -0.1))
    grid(A([[pan(u, v1) for u in (0, W['frm'], ue)], [pan(u, v1) + [0, 0.22, -0.02] for u in (0, W['frm'], ue)]]), hexc(0x101113), PLASTIC, toward=(0, 0.3, -1.2))
    ez = L['end'][2] - 0.012
    grid(A([[(0.850, F['endY'] + 0.004, ez), (0.99, 0.60, ez)], [(0.850, F['endY'] + 0.004, F['bot'][1]), (0.99, 0.60, F['bot'][1])], [pan(u_of(0.85), 0), pan(ue, 0)]]), hexc(0x17191c), PLASTIC, toward=(0, -0.3, -0.1))
    rbox((0.565, 0.88, -0.405), (1.13, 0.012, 0.15), 0.004, hexc(0x101113), PLASTIC)  # (behind the shield: no daylight under it)
    # under the pilots' screens the folding table, put away: its case with three flaps, the handle to pull it out by
    rbox((0.420, 0.762, -0.630), (0.334, 0.120, 0.056), 0.006, hexc(0x131518), PLASTIC)
    for x, w in ((0.314, 0.104), (0.420, 0.100), (0.526, 0.104)):
        rbox((x, 0.7005, -0.630), (w, 0.006, 0.040), 0.0025, hexc(0x24272c), PLASTIC); rbox((x, 0.6965, -0.617), (w * 0.55, 0.004, 0.005), 0.0015, hexc(0x33383e), METAL)
    rbox((0.322, 0.690, -0.664), (0.120, 0.060, 0.008), 0.003, hexc(0x3b4148), METAL); rbox((0.522, 0.690, -0.664), (0.116, 0.060, 0.008), 0.003, hexc(0x24272c), PLASTIC)
    rbox((0.426, 0.676, -0.664), (0.092, 0.064, 0.036), 0.007, hexc(0x2b2f35), PLASTIC); rbox((0.426, 0.6435, -0.662), (0.070, 0.004, 0.016), 0.0018, hexc(0x15171a), PLASTIC)
    # the lights under the glareshield: a frosted glass in its frame each
    t = math.radians(-24); Rl = A([[1, 0, 0], [0, math.cos(t), -math.sin(t)], [0, math.sin(t), math.cos(t)]])
    for x in (0.17, 0.36, 0.52, 0.74):
        rbox((x, 0.622, -0.2735), (0.058, 0.020, 0.006), 0.0025, hexc(0x30353b), PLASTIC, R=Rl); rbox((x, 0.6205, -0.2765), (0.046, 0.011, 0.003), 0.0014, hexc(0x8d8a80), PLASTIC, R=Rl)
    # the pedestal's front, under the lower screen, and its sides down to the floor
    a, b, c = G['ped']['slope'] + [G['ped']['fore0']]
    for p, q in ((a, b), (b, c)): grid(A([[(0, p[1], p[2]), p], [(0, q[1], q[2]), q]]), PANEL, PLASTIC, toward=(0, -0.3, -0.1))
    grid(A([[a, b, c], [(min(w, 0.225), y, -1.33) for w, y, z in (a, b, c)]]), CONSOLE * 0.95, PLASTIC, toward=(0.8, 0.5, -0.9))
    # behind the overhead panel's plates (its middle column reaches further ahead)
    O = G['ovh']; r = math.radians(O['rise']); at = lambda x, t: (x, O['y'] - t * math.cos(r) , O['z'] + t * math.sin(r) + 0.0012)
    for x0, x1, t0 in ((0, O['mid'], -O['fwd']), (O['mid'], O['w'], 0)): grid(A([[at(x0, O['len']), at(x1, O['len'])], [at(x0, t0), at(x1, t0)]]), hexc(0x1b1e22), PLASTIC, toward=(0, -0.3, -0.1), fine=9)
    a, b, c, d = at(0, -O['fwd']), at(O['mid'], -O['fwd']), at(O['mid'], 0), at(O['w'], 0); up = A([0, 0.002, 0.014])
    grid(A([[a, b, c, d], [A(p) + up for p in (a, b, c, d)]]), PANEL * 0.8, PLASTIC, toward=(0, 3, -0.5))


# ---------------------------------------------------------------- a seat (outboard is +x)
def seat():
    part('static'); SY = 0.05; o = A([EYE, SY, 0]); BASE = A([EYE, SY - 0.125, -0.70]); LEAN = 15.0
    Rb = rot('x', LEAN)  # (the back: across, away from its front (aft), up along it)
    back = lambda p: BASE + A(p, float) @ Rb.T
    # -- the cushion: high at the sides and the front, a dip where one sits
    w, d, h = 0.45, 0.47, 0.135; c = o + [0, 0.095, -0.748]
    top, side = region('cushion', w * 1.06, d * 1.10), region('plain', 0.56, 0.30)

    def sitting(p):
        q = p.copy(); x, y, z = p[..., 0], p[..., 1], p[..., 2]; t = np.clip(z / (h / 2), 0, 1)
        q[..., 2] += t * (0.026 * np.abs(x / (w / 2)) ** 3 + 0.020 * np.clip(y / (d / 2), 0, 1) ** 2 - 0.012 * np.exp(-((x / 0.15) ** 2 + ((y + 0.06) / 0.16) ** 2)))
        q[..., 0] *= 1 - 0.05 * np.clip(y / (d / 2), 0, 1) ** 2
        q[..., 2] -= t * 0.012 * np.exp(-((np.abs(x) - 0.142) / 0.007) ** 2)
        return q

    def cloth(P, N, c=c):
        p = P - c; f = N.sum(1); up = f[:, 2] > np.abs(f[:, :2]).max(1) * 0.7
        uv = top(p[..., 0], -p[..., 1]); lng = np.where((np.abs(f[:, 0]) > np.abs(f[:, 1]))[:, None], p[..., 1], p[..., 0]); s = side(lng, -p[..., 2])
        return np.where(up[:, None, None], uv, s)
    rbox(c, (w, d, h), 0.036, (1, 1, 1), SEAT, warp=sitting, n=(26, 14, 2), arc=5, uv=cloth, fine=0.010)
    # -- its pan, the box under it with the wheels that move it, the column, the rails
    rbox(o + [0, 0.085, -0.835], (0.42, 0.43, 0.05), 0.018, SHELL_GREY * 0.62, PLASTIC)
    rbox(o + [0, 0.05, -0.885], (0.36, 0.34, 0.07), 0.015, DARK, BLACK)
    loft([(0, 0, 0, 0.40, 0.46, 5), (0, 0, 0.03, 0.40, 0.46, 5), (0, 0.005, 0.06, 0.26, 0.32, 4), (0, 0.02, 0.24, 0.23, 0.27, 4), (0, 0.03, 0.36, 0.30, 0.32, 4)], hexc(0x2b2f35), BLACK, at=o + [0, 0.03, -1.285])
    for s in (-1, 1):
        rbox(o + [s * 0.155, -0.15, -1.316], (0.045, 1.25, 0.026), 0.006, STEEL * 0.72, METAL, arc=2)
        rbox(o + [s * 0.155, -0.15, -1.3022], (0.012, 1.23, 0.004), 0.001, INK, BLACK, arc=1)
        rbox(o + [s * 0.155, 0.03, -1.288], (0.075, 0.44, 0.036), 0.010, DARK, BLACK)
    # (the bars under its front edge: ahead and back, up and down)
    for s, r, dz in ((0.12, 0.007, 0), (-0.12, 0.007, 0)):
        tube(bez([(EYE + s - 0.07, SY + 0.28, -0.872), (EYE + s - 0.07, SY + 0.335, -0.875), (EYE + s, SY + 0.348, -0.876), (EYE + s + 0.07, SY + 0.335, -0.875), (EYE + s + 0.07, SY + 0.28, -0.872)], 6), r, STEEL * 0.8, METAL)
    for s in (-1, 1):  # (the side covers with their wheels)
        rbox(o + [s * 0.238, -0.045, -0.80], (0.034, 0.30, 0.155), 0.014, SHELL_GREY * 0.72, PLASTIC)
        R = basis((s, 0, 0), (0, 0, 1))
        for y, z, r in ((-0.095, -0.785, 0.036), (0.005, -0.805, 0.031)):
            disc(o + [s * 0.254, y, z], r, 0.022, DARK, BLACK, R=R)
            for a in range(10):
                q = a * math.pi / 5; rbox(o + [s * 0.266, y + math.cos(q) * r * 0.97, z + math.sin(q) * r * 0.97], (0.020, 0.007, 0.007), 0.002, INK, BLACK, arc=1, fine=0.02)
    decal('vert', o + [0.277, -0.095, -0.785], (1, 0, 0), (0, 0, 1), 0.040); decal('lumbar', o + [0.277, 0.005, -0.805], (1, 0, 0), (0, 0, 1), 0.044)
    decal('vert', o + [-0.277, -0.095, -0.785], (-1, 0, 0), (0, 0, 1), 0.040); decal('lumbar', o + [-0.277, 0.005, -0.805], (-1, 0, 0), (0, 0, 1), 0.044)
    # -- the back's cushion between two thick black side pads, the small of the back filled
    bw, bd, bh = 0.365, 0.095, 0.50; front, plain = region('back', bw * 1.04, bh * 1.04), region('plain', 0.66, 0.34)

    def lean(p):
        q = p.copy(); x, y, z = p[..., 0], p[..., 1], p[..., 2]; v = z / (bh / 2); f = np.clip(y / (bd / 2), 0, 1)
        q[..., 0] *= 1 - 0.05 * np.clip(v, 0, 1) ** 2
        q[..., 1] += f * (0.024 * np.abs(x / (bw / 2)) ** 3 + 0.016 * np.exp(-((v + 0.45) / 0.35) ** 2)) - f * 0.010 * np.exp(-((np.abs(x) - 0.118) / 0.007) ** 2)
        for t in (0.40, -0.10, -0.56): q[..., 1] -= f * 0.007 * np.exp(-((v - t) / 0.02) ** 2) * (np.abs(x) < 0.119)
        return q
    cb = back((0, 0.0, 0.255))

    def bcloth(P, N):
        p = (P - cb) @ Rb; f = N.sum(1) @ Rb; fw = f[:, 1] > np.maximum(np.abs(f[:, 0]), np.abs(f[:, 2])) * 0.7
        uv = front(p[..., 0], -p[..., 2]); lng = np.where((np.abs(f[:, 0]) > np.abs(f[:, 2]))[:, None], p[..., 2], p[..., 0])
        return np.where(fw[:, None, None], uv, plain(lng, p[..., 1]))
    rbox(cb, (bw, bd, bh), 0.030, (1, 1, 1), SEAT, warp=lean, R=Rb, n=(24, 2, 26), arc=4, uv=bcloth, fine=0.010)
    for s in (-1, 1):  # (the pads: standing forward of it, narrower towards the shoulders)
        def side_(p, s=s):
            q = p.copy(); v = p[..., 2] / 0.26; q[..., 0] -= s * (0.024 * np.clip(v, 0, 1) ** 2 + 0.006 * np.clip(-v, 0, 1) ** 2); q[..., 1] *= 1 - 0.16 * np.clip(v, 0, 1) ** 2; q[..., 1] += 0.012 * np.exp(-((v + 0.35) / 0.4) ** 2); return q
        rbox(back((s * 0.204, -0.012, 0.262)), (0.056, 0.150, 0.52), 0.026, DARK * 0.92, BLACK, warp=side_, R=Rb, n=(3, 5, 22), arc=5, fine=0.010)
    # -- its light shell, narrow at the top and wider down, the badge, the cover of the life vests' pocket with its grip
    def shell_(p):
        q = p.copy(); v = p[..., 2] / 0.31
        q[..., 0] *= 1 - 0.075 * np.clip(v, 0, 1) - 0.05 * np.clip(v, 0, 1) ** 3 + 0.045 * np.clip(-v, 0, 1); q[..., 1] -= 0.022 * (1 - (p[..., 0] / 0.20) ** 2) * (p[..., 1] < 0); q[..., 1] += 0.030 * np.clip(v - 0.55, 0, 1) ** 2 * (p[..., 1] < 0) * 2; return q
    rbox(back((0, -0.088, 0.262)), (0.400, 0.080, 0.62), 0.036, SHELL_GREY, PLASTIC, warp=shell_, R=Rb, n=(12, 2, 16), arc=6)
    bent = lambda p: p + np.stack([0 * p[..., 0], 0.022 * (p[..., 0] / 0.20) ** 2, 0 * p[..., 0]], -1)
    rbox(back((0, -0.1470, 0.415)), (0.235, 0.010, 0.215), 0.0025, SHELL_GREY * 0.98, PLASTIC, warp=bent, R=Rb, n=(10, 1, 4), arc=2)
    rbox(back((0, -0.1475, 0.140)), (0.290, 0.010, 0.290), 0.0025, SHELL_GREY * 0.96, PLASTIC, warp=bent, R=Rb, n=(12, 1, 4), arc=2)
    nb = Rb @ A([0, -1, 0]); ub = Rb @ A([0, 0, 1])
    grid(A([[back((x, -0.1532 + 0.55 * x * x, 0.283 - 0.052 * k * math.sqrt(max(0, 1 - (x / 0.075) ** 2)))) for x in np.linspace(-0.075, 0.075, 15)] for k in (1.0, 0.0)]), SHELL_GREY * 0.42, PLASTIC, toward=back((0, -0.6, 0.25)))
    decal('vest', back((0, -0.1538, 0.300)), nb, ub, 0.100); decal('a350', back((0, -0.1532, 0.476)), nb, ub, 0.092)
    # -- the headrest: low, wide and thick, wrapped over the shell's top
    hw, hd, hh = 0.405, 0.125, 0.135; hf, hc = region('head', hw * 1.1, hh * 1.2), back((0, -0.030, 0.565))

    def nod(p):
        q = p.copy(); x, y, z = p[..., 0], p[..., 1], p[..., 2]; q[..., 1] += np.clip(y / (hd / 2), 0, 1) * (0.022 * np.abs(x / (hw / 2)) ** 3 - 0.006 * np.exp(-((np.abs(x) - 0.133) / 0.007) ** 2)); q[..., 2] -= 0.016 * np.abs(x / (hw / 2)) ** 3; return q

    def hcloth(P, N):
        p = (P - hc) @ Rb; f = N.sum(1) @ Rb; fw = np.abs(f[:, 1]) > np.maximum(np.abs(f[:, 0]), np.abs(f[:, 2])) * 0.7
        return np.where(fw[:, None, None], hf(p[..., 0], -p[..., 2]), plain(np.where((np.abs(f[:, 0]) > np.abs(f[:, 2]))[:, None], p[..., 2], p[..., 0]), p[..., 1]))
    rbox(hc, (hw, hd, hh), 0.046, A([0.62, 0.63, 0.66]), SEAT, warp=nod, R=Rb, n=(24, 2, 6), arc=6, uv=hcloth, fine=0.010)
    # -- the armrests: the outboard one down with its two wheels, the inboard one folded up beside the back, its light
    # -- cover inboard
    def pad(p):
        q = p.copy(); q[..., 2] += 0.008 * np.clip(p[..., 2] / 0.02, 0, 1) * (np.abs(p[..., 0]) / 0.04) ** 2; q[..., 0] *= 1 + 0.10 * np.sin(np.clip(p[..., 1] / 0.18, -1, 1) * 2.0); return q
    rbox(o + [0.292, -0.005, -0.528], (0.078, 0.35, 0.046), 0.021, DARK, BLACK, warp=pad, R=rot('x', 3), n=(6, 10, 2), arc=4)
    rbox(o + [0.292, -0.02, -0.566], (0.050, 0.30, 0.040), 0.012, SHELL_GREY * 0.7, PLASTIC, R=rot('x', 3))
    for y in (0.095, 0.140): disc(o + [0.323, y, -0.560], 0.019, 0.010, INK, BLACK, R=basis((1, 0, 0)))
    rbox(back((0.262, -0.045, 0.135)), (0.050, 0.075, 0.15), 0.018, DARK, BLACK, R=Rb)
    ia = lambda p: back((-0.258 + p[0], 0.000 + p[1], 0.150 + p[2]))
    rbox(ia((0, 0.018, 0.012)), (0.052, 0.050, 0.310), 0.018, DARK, BLACK, R=Rb); rbox(ia((-0.010, -0.022, -0.015)), (0.040, 0.044, 0.270), 0.011, SHELL_GREY * 0.85, PLASTIC, R=Rb)
    rbox(ia((-0.008, -0.020, 0.140)), (0.050, 0.056, 0.050), 0.016, DARK, BLACK, R=Rb)
    # -- the harness: over the shoulders, round the waist, between the legs, into the round buckle
    bk = o + [0, 0.085, -0.652]; web = hexc(0x2d3138); y1 = A([0, 0, 0])
    for s in (-1, 1):
        x = s * 0.072
        strap([back((x, -0.050, 0.497)), back((x, 0.020, 0.494)), back((x, 0.054, 0.460)), back((x, 0.052, 0.34)), back((x * 1.05, 0.063, 0.20)), back((x * 1.05, 0.085, 0.09)), o + [x * 0.95, 0.015, -0.667], bk + [s * 0.030, -0.030, 0.004]], 0.044, [(1, 0, 0)] * 3, web * (1.25))
        strap([o + [s * 0.214, -0.105, -0.70], o + [s * 0.200, -0.060, -0.645], o + [s * 0.15, 0.010, -0.650], bk + [s * 0.035, -0.004, 0.003]], 0.046, [(0, 0.35, 1), (0, 1, 0.45), (0, 1, 0)], web)
        rbox(back((x, 0.0595, 0.34)), (0.054, 0.006, 0.034), 0.002, STEEL * 0.75, METAL, R=Rb, arc=2)
        rbox(o + [s * 0.216, -0.108, -0.705], (0.010, 0.030, 0.050), 0.004, STEEL * 0.6, METAL, arc=2)
    strap([bk + [0, 0.028, 0.002], o + [0, 0.13, -0.668], o + [0, 0.185, -0.667], o + [0, 0.202, -0.690]], 0.040, [(1, 0, 0)] * 2, web)
    disc(bk + [0, 0, 0.000], 0.034, 0.013, STEEL * 0.8, METAL, m=36); disc(bk + [0, 0, 0.013], 0.024, 0.007, hexc(0x3a3f46), BLACK, m=30)
    rbox(bk + [0, 0, 0.0215], (0.040, 0.009, 0.005), 0.002, hexc(0xb3242b), BLACK, arc=2)


# ---------------------------------------------------------------- the rudder pedals
def pedals():
    part('static'); o = A([EYE, 0, 0])
    # the box between them with its crank, the ribbed ramp, the rests outside
    rbox(o + [0, 0.80, -0.95], (0.104, 0.13, 0.66), 0.022, INK * 1.3, BLACK, R=rot('x', -8))
    n = rot('x', -8) @ A([0, -1, 0]); decal('pedals', o + [0, 0.7355, -0.965], n, (0, 0, 1), 0.088)
    disc(o + [0, 0.741, -1.055], 0.022, 0.012, DARK, BLACK, R=basis(n)); tube([o + [0, 0.727, -1.055], o + [0.034, 0.722, -1.040], o + [0.036, 0.700, -1.038]], 0.0055, STEEL, METAL)
    rbox(o + [0, 0.66, -1.300], (0.62, 0.36, 0.030), 0.008, STEEL * 0.55, RIB, R=rot('x', 7), scale=0.075)
    for s in (-1, 1):
        rbox(o + [s * 0.262, 0.735, -1.205], (0.085, 0.022, 0.26), 0.009, STEEL * 0.6, RIB, R=rot('x', 32) @ rot('x', -62), scale=0.075)
    # each pedal: a plate with a rim and six holes, on its arm; it slides ahead and back, and tips for the brake
    for name, s in (('pedalIn', -1), ('pedalOut', 1)):
        R = rot('x', -26); c = o + [s * 0.118, 0.765, -1.185]; part(name, piv=c); W, Hh, th = 0.112, 0.265, 0.007
        q = lambda x, z, y=0.0: c + A([x, y, z]) @ R.T
        cols_, rows_ = [-W / 2 + 0.006, -0.0, W / 2 - 0.006], [0.012, 0.094, 0.176, 0.258]
        for a in range(2):
            for b in range(3):
                x0, x1, z0, z1 = cols_[a], cols_[a + 1], rows_[b], rows_[b + 1]; cx, cz = (x0 + x1) / 2, (z0 + z1) / 2; m = 32
                hole = sec((x1 - x0) * 0.60, (z1 - z0) * 0.62, 4.5, m); ang = np.linspace(0, 2 * math.pi, m, endpoint=False); k = 1 / np.maximum(np.abs(np.cos(ang)) / ((x1 - x0) / 2), np.abs(np.sin(ang)) / ((z1 - z0) / 2))
                outer = np.stack([np.cos(ang) * k, np.sin(ang) * k], 1)
                ring = lambda e, y: np.stack([q(cx + p[0], cz + p[1], y) for p in e])
                grid(np.stack([ring(outer, -th / 2), ring(hole, -th / 2)]), STEEL * 0.72, RIB, closed=(False, True), flip=False, N=np.broadcast_to(R @ A([0, -1, 0]), (2, m, 3)), scale=0.05, fine=0.008)
                grid(np.stack([ring(hole, -th / 2), ring(hole, th / 2)]), STEEL * 0.5, METAL, closed=(False, True), flip=False)
                grid(np.stack([ring(hole, th / 2), ring(outer, th / 2)]), STEEL * 0.4, METAL, closed=(False, True), flip=False, N=np.broadcast_to(R @ A([0, 1, 0]), (2, m, 3)))
        P = sec(W, Hh + 0.01, 7, 60); rim = [q(p[0], 0.135 + p[1]) for p in P]; tube(np.asarray(rim + rim[:2]), 0.0075, STEEL * 0.8, METAL, m=10)
        rbox(q(0, 0.004, -0.012), (0.112, 0.032, 0.012), 0.005, DARK, BLACK, R=R)
        for t in (-1, 1): tube([q(t * 0.034, 0.10, 0.006), q(t * 0.022, 0.12, 0.05), o + [s * 0.118 + t * 0.012, 0.862, -0.93]], 0.008, DARK, BLACK)
        tube([o + [s * 0.118, 0.862, -0.94], o + [s * 0.118, 0.900, -0.60]], 0.016, DARK, BLACK)


# ---------------------------------------------------------------- the side-stick, the tiller and what is on the consoles
TOP, TRAY = -0.700, -0.738   # (the side console's top under the stick and the tiller; its tray behind them)
STICK, TILLER = (0.860, 0.410, TOP), (1.035, 0.335, TOP)


def sidestick():
    o = A(STICK); part('static')
    rbox(o + [0, 0, 0.0015], (0.158, 0.184, 0.007), 0.003, INK * 1.3, BLACK, arc=2)
    # the rubber boot: steps, each following the stick a little more
    n = 5
    for i in range(n):
        part(f'boot{i}', piv=o); a, b = 0.148 - i * 0.0205, 0.148 - (i + 1) * 0.0205; z = 0.004 + i * 0.0108
        loft([(0, 0, z - 0.004, a - 0.006, a + 0.018, 9), (0, 0, z + 0.001, a, a + 0.024, 9), (0, 0, z + 0.006, a - 0.002, a + 0.022, 9), (0, 0, z + 0.0095, a - 0.008, a + 0.016, 9), (0, 0, z + 0.0108, b - 0.004, b + 0.019, 9)], hexc(0x1d1f22), BLACK, m=40, at=o, cap=(False, i == n - 1), scale=0.04, fine=0.006)
    part('stick', piv=o); inb = -1  # (the thumb is on the inboard side on both sticks)
    R = rot('x', 6) @ rot('y', -10)
    # (from its foot up: a square collar on the boot, the narrow neck, the grip, the head leaning in)
    rows = [(0, 0, 0.044, 0.052, 0.060, 6), (0, 0, 0.056, 0.052, 0.060, 6), (0, 0, 0.0575, 0.074, 0.082, 7), (0, 0, 0.0655, 0.074, 0.082, 7), (0, 0, 0.0680, 0.066, 0.074, 6), (0, 0, 0.0690, 0.042, 0.052, 3), (0, 0.000, 0.078, 0.035, 0.045, 2.4), (0, 0.001, 0.100, 0.032, 0.042, 2.4), (0, 0.002, 0.122, 0.034, 0.045, 2.4), (0, 0.002, 0.142, 0.035, 0.044, 2.4), (0, 0.002, 0.156, 0.036, 0.044, 2.4), (-0.002, 0.003, 0.168, 0.042, 0.050, 2.5), (-0.004, 0.004, 0.180, 0.050, 0.057, 2.6), (-0.005, 0.005, 0.192, 0.053, 0.061, 2.6), (-0.005, 0.004, 0.202, 0.050, 0.058, 2.5), (-0.005, 0.003, 0.2085, 0.044, 0.052, 2.4), (-0.005, 0.003, 0.2105, 0.039, 0.047, 2.4)]
    loft(rows, hexc(0x1b1d20), BLACK, m=36, R=R, at=o, scale=0.05, fine=0.005)
    at = lambda p: o + A(p, float) @ R.T
    # (its top: a raised oval rim round a hollow with the thumb switch in it; the red take-over button on the inboard side)
    ring = np.linspace(0, 2 * math.pi, 41); tube(A([at((-0.005 + math.cos(a) * 0.0165, 0.004 + math.sin(a) * 0.0205, 0.2108)) for a in ring]), 0.0040, hexc(0x24272b), BLACK, m=10, fine=0.004)
    loft([(0, 0, 0, 0.030, 0.038, 2), (0, 0, 0.0008, 0.030, 0.038, 2)], hexc(0x6d747c), PLASTIC, R=R, at=at((-0.005, 0.004, 0.2103)), m=24); disc(at((-0.005, 0.006, 0.2108)), 0.0058, 0.0050, hexc(0x15171a), BLACK, R=R, m=18)
    nb = A([-0.86, -0.42, 0.28]); disc(at((-0.0250, -0.013, 0.1880)), 0.0092, 0.0078, hexc(0x26292e), BLACK, R=R @ basis(nb), m=24); disc(at((-0.0250, -0.013, 0.1880)) + R @ (nb / np.linalg.norm(nb)) * 0.0050, 0.0074, 0.0062, hexc(0xd22a22), BLACK, R=R @ basis(nb), m=24)
    rbox(at((0, 0.036, 0.186)), (0.020, 0.012, 0.030), 0.005, hexc(0x2c3036), BLACK, R=R @ rot('x', -14))   # (the radio's trigger)
    rbox(at((0, 0.0262, 0.128)), (0.022, 0.005, 0.052), 0.0022, hexc(0x15171a), BLACK, R=R)
    for z in (0.110, 0.126, 0.142): rbox(at((0, 0.0285, z)), (0.030, 0.006, 0.0022), 0.001, hexc(0x101214), BLACK, R=R, arc=1)
    # -- the steering tiller
    part('static'); t = A(TILLER); disc(t, 0.047, 0.016, hexc(0x47607c), BLACK, m=40, bev=0.004); disc(t + [0, 0, -0.0005], 0.058, 0.004, hexc(0x2b2f35), BLACK, m=40)
    decal('trims', t + [0, 0, 0.0038], (0, 0, 1), (0, 1, 0), 0.150)
    part('tiller', piv=t); disc(t + [0, 0, 0.016], 0.030, 0.012, INK * 1.4, BLACK, m=32, bev=0.004)
    tube(bez([t + [0, -0.012, 0.024], t + [0, -0.030, 0.050], t + [0, -0.022, 0.078], t + [0, 0.018, 0.088], t + [0, 0.055, 0.084], t + [0, 0.078, 0.070]], 8), [0.0115] * 8 + [0.0125] * 8 + [0.0135] * 8 + [0.0140] * 8 + [0.0125] * 8 + [0.0100], hexc(0x1b1d20), BLACK, m=16)
    part('static'); decal('steer', t + [0, -0.082, 0.0008], (0, 0, 1), (0, 1, 0), 0.075)


W1 = A([(1.037, -0.094, 0.174), (0.988, -0.078, 0.233), (0.946, -0.036, 0.259), (0.904, 0.036, 0.263), (0.872, 0.111, 0.249), (0.85, 0.191, 0.216), (0.857, 0.259, 0.152), (0.918, 0.387, -0.039), (0.962, 0.486, -0.181), (0.985, 0.547, -0.262),
        (1.009, 0.568, -0.315), (1.037, 0.563, -0.351), (1.069, 0.534, -0.374), (1.211, 0.343, -0.427), (1.324, 0.19, -0.467), (1.378, 0.114, -0.486), (1.398, 0.066, -0.476), (1.398, 0.018, -0.438), (1.381, -0.013, -0.388), (1.314, -0.032, -0.277), (1.173, -0.063, -0.047)])
W2AFT = A([1.591, -0.402, -0.458]) - A([1.421, -0.118, -0.418])


def side_window():
    """the first side window's pane in its frame (it slides), and the crank under it"""
    mid = W1.mean(0); u, s, vt = np.linalg.svd(W1 - mid); n = vt[2]; n = n if n @ -mid > 0 else -n  # (into the cockpit)
    aft = W2AFT * [1, 1, 0]; aft /= np.linalg.norm(aft)
    part('pane', piv=mid)
    # the outline, evenly round, smooth; the frame inside it
    # (just outside the opening in the trim, which hides most of it)
    import build_a350_windows as W
    o_ = A(W.spline(W.OPEN1, 2)); o_ = o_ - ((o_ - mid) @ n)[:, None] * n; m_ = o_.mean(0); o_ = o_ + (o_ - m_) / np.linalg.norm(o_ - m_, axis=1, keepdims=True) * 0.016
    c = np.concatenate([o_, o_[:1]]); d = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(c, axis=0), axis=1))]); t = np.linspace(0, d[-1], 97)[:-1]
    e = np.stack([np.interp(t, d, c[:, k]) for k in range(3)], 1)
    for _ in range(3): e = (np.roll(e, 1, 0) + 2 * e + np.roll(e, -1, 0)) / 4
    flat = e - ((e - mid) @ n)[:, None] * n; to = mid - flat; l = np.linalg.norm(to, axis=1, keepdims=True)
    inn = lambda k: flat + to / l * k
    front, rear = 0.004, -0.018
    rows = [inn(-0.003) + n * rear, inn(-0.003) + n * front, inn(0.002) + n * (front + 0.006), inn(0.018) + n * (front + 0.006), inn(0.022) + n * front, inn(0.022) + n * rear]
    face = np.cross(rows[3] - rows[2], np.roll(e, -1, 0) - e).sum(0) @ n  # (the way round that has its front face look in)
    grid(np.stack(rows), hexc(0x2a2e33), BLACK, closed=(False, True), flip=bool(face < 0), fine=0.01)
    part('pane', piv=mid)
    g = inn(0.022) + n * -0.006; ctr = np.broadcast_to(g.mean(0), g.shape)
    P = np.stack([ctr, g, np.roll(g, -1, 0)], 1); P = P if np.cross(P[0, 1] - P[0, 0], P[0, 2] - P[0, 0]) @ n > 0 else P[:, ::-1]
    emit(P, np.broadcast_to(n, P.shape), boxuv(P, np.broadcast_to(n, P.shape), 0.12), hexc(0xbcd2de), GLASS, 9)
    # the crank on the wall under it
    p, wn = hit((1.0, -0.33, -0.565), (1, 0, 0)); part('static'); B = basis(wn)
    rbox(p + wn * 0.004, (0.118, 0.092, 0.012), 0.005, hexc(0x3a4048), BLACK, R=B, arc=3); disc(p + wn * 0.008, 0.028, 0.010, STEEL * 0.7, METAL, R=B, m=36)
    decal('open', p + wn * 0.0098 + B[:, 1] * 0.036, wn, (0, 0, 1), 0.086); decal('window', p + wn * 0.0098 - B[:, 1] * 0.0365, wn, (0, 0, 1), 0.070)
    part('crank', piv=p + wn * 0.02); q = lambda x, y, z: p + B @ A([x, y, z], float)
    disc(q(0, 0, 0.017), 0.016, 0.012, STEEL * 0.8, METAL, R=B, m=28); tube([q(0, 0, 0.024), q(0.040, 0, 0.027), q(0.082, 0, 0.030)], [0.0085, 0.0070, 0.0062], STEEL * 0.8, METAL, m=14)
    loft([(0, 0, 0, 0.013, 0.013, 2), (0, 0, 0.006, 0.021, 0.021, 2), (0, 0, 0.022, 0.024, 0.024, 2), (0, 0, 0.034, 0.020, 0.020, 2), (0, 0, 0.038, 0.010, 0.010, 2)], hexc(0x17191c), BLACK, R=B, at=q(0.082, 0, 0.032), m=24)
    # (it goes out of its frame first, then back along the outside: inside, the tablet and the pillar are in its way)
    return dict(n=[round(float(v), 5) for v in n], aft=[round(float(v), 5) for v in aft], out=-0.075, slide=0.46, turn=0.0, axis=[round(float(v), 5) for v in wn])


def curve(P, r, n=6):
    """a polygon (across, ahead) with its corners rounded; r: one radius, or one for each corner"""
    P = A(P, float); out = []; r = np.broadcast_to(r, (len(P),))
    for i in range(len(P)):
        a, b, c = P[i - 1], P[i], P[(i + 1) % len(P)]; u, v = a - b, c - b; lu, lv = np.linalg.norm(u), np.linalg.norm(v); q = min(r[i], lu * 0.45, lv * 0.45)
        if q < 1e-4: out.append(b); continue
        p0, p1 = b + u / lu * q, b + v / lv * q
        for t in np.linspace(0, 1, n): out.append((1 - t) ** 2 * p0 + 2 * t * (1 - t) * b + t * t * p1)
    return A(out)


def shrink(P, k):
    """a closed outline moved in by k"""
    ccw = np.sign((P[:, 0] * np.roll(P[:, 1], -1) - np.roll(P[:, 0], -1) * P[:, 1]).sum()); t = np.roll(P, -1, 0) - np.roll(P, 1, 0); t /= np.linalg.norm(t, axis=1, keepdims=True)
    return P + np.stack([-t[:, 1], t[:, 0]], 1) * k * ccw


def slab(P, z, deep, r, col, mat, holes=(), B=None, at=(0, 0, 0), fine=0.012):
    """a plate with rounded edges: its outline seen from above, its top's height, how deep it goes, holes with their depth and
    colour in it. B, at: laid on another face (its right, up and out)"""
    from build_a350_windows import earclip
    B = np.eye(3) if B is None else B; put = lambda q, h: A(at, float) + np.concatenate([q, np.full((len(q), 1), h)], 1) @ B.T
    turn = lambda q, w: q if ((q[:, 0] * np.roll(q[:, 1], -1) - np.roll(q[:, 0], -1) * q[:, 1]).sum() > 0) == w else q[::-1]
    P = turn(A(P, float), True); inner = shrink(P, r); poly = [tuple(q) for q in inner]
    for H, *_ in holes:
        H = turn(A(H, float), False); D = ((A(poly)[:, None] - H[None]) ** 2).sum(2); i, j = np.unravel_index(D.argmin(), D.shape); h = [tuple(q) for q in np.roll(H, -j, 0)]
        poly = poly[:i + 1] + h + [h[0], poly[i]] + poly[i + 1:]
    tri = A([[poly[k] for k in t] for t in earclip(poly)]); T = put(tri.reshape(-1, 2), z).reshape(-1, 3, 3); n = np.broadcast_to(B[:, 2], T.shape)
    bad = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]) @ B[:, 2] < 0; T[bad] = T[bad][:, ::-1]
    emit(T, n, boxuv(T, n, 0.12), col, mat, fine)
    rows = [put(shrink(P, r * (1 - math.sin(a))), z - r * (1 - math.cos(a))) for a in np.linspace(0, math.pi / 2, 4)] + [put(P, z - deep)]
    grid(np.stack(rows), col, mat, closed=(False, True), fine=fine)
    for H, d, c in holes:
        H = turn(A(H, float), True); grid(np.stack([put(H, z), put(H, z - d)]), c, mat, closed=(False, True), flip=True, fine=fine)
        f = put(H, z - d); m = np.broadcast_to(f.mean(0), f.shape); t = np.stack([m, f, np.roll(f, -1, 0)], 1); n = np.broadcast_to(B[:, 2], t.shape); emit(t, n, boxuv(t, n, 0.12), c * 0.8, mat, fine)


FACE = dict(o=A([0.746, 0.683, -0.593]), along=A([0.9037, -0.4211, 0]), down=A([-0.002, -0.058, -0.089]))   # (the light front of the console under the outer screen)


def consoles():
    """the side consoles, after "F-WWYB cockpit view" and "full flight simulator cockpit VHHH": a light front under the outer screen
    with the loudspeaker and the heating panel, going on aft along the wall as a band over a dark arm rest; the dark top
    with the side-stick and the tiller; a tray behind it with a bin, a groove for pens and a cup holder"""
    part('static'); LIGHT, DEEP, PAD = SHELL_GREY * 0.98, hexc(0x404b58), hexc(0x2f3740)
    F = FACE; dn = F['down'] / np.linalg.norm(F['down'])
    wall = lambda y, z: hit((0.95 if y > 0.2 else 1.15, y, z), (1, 0, 0))
    # -- the front and the band: each place along it, its upper and lower edge
    top, bot = [], []
    # (its inner end turns round a corner, forward into the dark)
    for x, y in ((0.012, 0.060), (0.002, 0.030), (0.000, 0.012), (0.004, 0.004), (0.012, 0.0)): top.append(F['o'] + [x, y, 0]); bot.append(F['o'] + F['down'] * 1.17 + [x, y, 0])
    for k in np.linspace(0.03, 0.375, 9): top.append(F['o'] + F['along'] * k); bot.append(F['o'] + F['along'] * k + F['down'] * 1.17)
    ys = [0.470, 0.420, 0.350, 0.260, 0.150, 0.030, -0.10, -0.25, -0.45, -0.70, -1.0, -1.35, -1.74]
    for i, y in enumerate(ys):
        z1 = np.interp(y, [-1.74, -0.1, 0.06, 0.37, 0.48], [-0.665, -0.650, -0.640, -0.617, -0.600]); q, n = wall(y, z1); m, _ = wall(y, z1 - 0.045); k = min(1, i / 2.0); g = np.array([n[0], n[1], 0]) / np.hypot(n[0], n[1])
        top.append(q + g * 0.020); low = m + g * (0.045 - 0.018 * k); low[2] = (1 - k) * TOP + k * (z1 - 0.044); bot.append(low)
    top, bot = A(top), A(bot); lid = top + A([0, 0, 0.004]); back = lid.copy(); back[5:, :2] += A([0.030, 0.012]); back[:5] += A([0.02, 0.02, 0])
    grid(np.stack([back, lid, top + A([0, 0, -0.004]) , (top * 2 + bot) / 3, (top + 2 * bot) / 3, bot]), LIGHT, PLASTIC, toward=(0.3, -0.6, 0.2), fine=0.012)
    # (the loudspeaker's holes, the plate the heating panel lies on: src/a350panels.js)
    nf = np.cross(F['along'], F['down']); nf /= np.linalg.norm(nf); nf = nf if nf[1] < 0 else -nf
    decal('speaker', F['o'] + F['along'] * 0.108 + F['down'] * 0.60 + nf * 0.0015, nf, -dn, 0.160)
    # -- the arm rest under the band
    path = []
    for y in np.concatenate([[0.425], np.linspace(0.40, -1.70, 24)]):
        z1 = np.interp(y, [-1.70, 0.1, 0.42], [-0.715, -0.703, -0.672]) ; q, n = wall(y, z1); path.append(q + A([n[0], n[1], 0]) * 0.026)
    R0 = np.clip(np.arange(len(path)) / 2.0, 0.25, 1) ** 0.5; tube(A(path), 0.034 * R0, PAD, BLACK, m=18, fine=0.012, flat=1.15)
    # -- the top with its lip, its light side down to the floor
    out = lambda y: wall(y, TOP)[0][0] + 0.01
    e0 = F['o'] + F['down'] * 1.14; e1 = e0 + F['along'] * 0.36
    T = curve([(0.738, e0[1] + 0.012), (0.738, 0.205), (1.000, 0.200), (out(0.235), 0.235), (out(0.42), 0.42), (e1[0], e1[1] + 0.01)], [0.024, 0.045, 0.03, 0, 0, 0])
    slab(T, TOP, 0.047, 0.007, DEEP, PLASTIC); disc((0.752, 0.300, TOP - 0.0005), 0.0055, 0.0012, INK, BLACK, m=16); rbox((0.846, 0.232, TOP + 0.002), (0.017, 0.066, 0.005), 0.002, hexc(0x3c4249), METAL, arc=2); rbox((0.846, 0.2000, TOP - 0.018), (0.017, 0.005, 0.044), 0.002, hexc(0x3c4249), METAL, arc=2)
    side = [(0.756, e0[1] + 0.004), (0.7505, e0[1] - 0.012), (0.750, 0.560), (0.750, 0.420), (0.750, 0.260), (0.757, 0.226), (0.785, 0.215), (0.900, 0.213), (1.045, 0.205), (1.060, 0.180), (1.062, 0.00), (1.068, -0.40), (1.076, -0.80), (1.085, -1.13), (1.12, -1.17), (1.30, -1.18), (1.62, -1.18)]
    zt = [TOP - 0.040] * 8 + [TRAY - 0.045] * 9; foot = [(x + 0.02, y) for x, y in side]
    grid(np.stack([A([(x, y, z) for (x, y), z in zip(side, zt)]), A([(x, y, -0.95) for x, y in foot]), A([(x + 0.02, y, -1.329) for x, y in foot])]), LIGHT * 0.96, PLASTIC, toward=(0.3, -0.5, -0.9), fine=0.014)
    f0, f1 = (0.756, e0[1] + 0.004), (1.12, e0[1] - 0.158); grid(A([[(*f0, TOP - 0.030), (*f1, TOP - 0.030)], [(f0[0] + 0.02, f0[1], -1.33), (*f1, -1.33)]]), hexc(0x202429), PLASTIC, toward=(0.3, 1.4, -0.9))   # (its front, in the dark of the footwell)
    grid(A([[(0.752, 0.66, -0.594), (0.775, 0.93, -0.594)], [(0.766, 0.70, -0.74), (0.790, 0.93, -0.74)], [(0.84, 0.70, -1.33), (0.86, 0.95, -1.33)]]), hexc(0x24282d), PLASTIC, toward=(0.3, 0.8, -0.9))   # (the footwell's side ahead of it)
    # -- the tray behind: a bin, a groove for pens, the cup holder, further aft the oxygen mask's box and a second bin
    o1 = lambda y: wall(y, TRAY)[0][0] + 0.01
    T = curve([(1.030, 0.215), (1.026, 0.02), (1.040, -0.40), (1.050, -0.80), (1.055, -1.17), (o1(-1.17), -1.17)] + [(o1(y), y) for y in (-0.9, -0.6, -0.3, -0.1, 0.1, 0.22)] + [(1.10, 0.232)], [0.035, 0.05, 0.05, 0.05, 0.035] + [0] * 8)
    c = lambda x, y, w, d, e, m=28: sec(w, d, e, m) + [x, y]; CUP = (1.352, -0.050)
    holes = [(c(1.187, 0.062, 0.128, 0.288, 7, 32), 0.120, hexc(0x15171a)), (c(1.332, 0.105, 0.028, 0.190, 4), 0.016, DEEP * 0.75), (c(*CUP, 0.088, 0.088, 2), 0.070, DEEP * 0.6), (c(1.200, -0.640, 0.180, 0.300, 7, 32), 0.100, hexc(0x15171a)), (c(1.440, -0.640, 0.088, 0.088, 2), 0.070, DEEP * 0.6)]
    slab(T, TRAY, 0.050, 0.012, DEEP, PLASTIC, holes=holes)
    rbox((1.150, 0.055, TRAY - 0.055), (0.010, 0.210, 0.100), 0.002, hexc(0x2f9b4a), PLASTIC, R=rot('y', 14), arc=1); rbox((1.172, 0.050, TRAY - 0.060), (0.014, 0.220, 0.090), 0.002, hexc(0xe6e8ea), PLASTIC, R=rot('y', 10), arc=1)   # (folders in the bin)
    q = A([0.965, 0.168, TOP - 0.115]); loft([(0, 0, 0, 0.034, 0.034, 2), (0, 0, 0.095, 0.034, 0.034, 2), (0, 0, 0.100, 0.044, 0.044, 2), (0, 0, 0.150, 0.046, 0.046, 2), (0, 0, 0.153, 0.040, 0.040, 2)], hexc(0x17191c), BLACK, at=q, R=rot('x', 8), m=24); rbox(q + [0, 0.026, 0.035], (0.040, 0.026, 0.055), 0.006, hexc(0x24282d), BLACK)   # (the torch in its clip)
    o = A([1.300, -0.330, TRAY - 0.004]); rbox(o + [0, 0, 0.012], (0.170, 0.150, 0.030), 0.010, hexc(0x4d5762), PLASTIC); decal('oxy', o + [0, 0.012, 0.0272], (0, 0, 1), (0, 1, 0), 0.080)
    rbox(o + [0, -0.058, 0.029], (0.060, 0.016, 0.008), 0.003, hexc(0xb3242b), BLACK, arc=2)
    c = A([CUP[0], CUP[1], TRAY - 0.066]); loft([(0, 0, 0.002, 0.052, 0.052, 2), (0, 0, 0.004, 0.056, 0.056, 2), (0, 0, 0.100, 0.082, 0.082, 2), (0, 0, 0.103, 0.086, 0.086, 2), (0, 0, 0.106, 0.084, 0.084, 2), (0, 0, 0.104, 0.079, 0.079, 2), (0, 0, 0.088, 0.075, 0.075, 2)], hexc(0xdfe3e6), PLASTIC, at=c, cap=(True, False), m=32)
    disc(c + [0, 0, 0.086], 0.0373, 0.002, hexc(0x3b2414), BLACK, m=32); loft([(0, 0, 0.074, 0.0760, 0.0760, 2), (0, 0, 0.092, 0.0800, 0.0800, 2)], hexc(0x2f5f86), PLASTIC, at=c, cap=(False, False), m=32)
    # -- on the wall under the window: the long air outlet, a flush square cover, the round black air nozzle
    a, b = A([1.241, 0.196, -0.446]), A([1.002, 0.477, -0.340]); v = b - a; l = np.linalg.norm(v)
    m, n = hit((a + b) / 2 - A([0.20, 0.06, -0.10]), A([0.20, 0.06, -0.10])); up = np.cross(n, v); up = up if up[2] > 0 else -up; decal('outlet', (a + b) / 2 + n * ((m - (a + b) / 2) @ n + 0.0020), n, up, l * 1.05, 0.031)
    m, n = hit((0.90, 0.36, -0.40), A([1.082, 0.462, -0.440]) - A([0.90, 0.36, -0.40])); B = basis(n); rbox(m + n * 0.0002, (0.047, 0.047, 0.006), 0.0022, DEEP * 1.05, PLASTIC, R=B, arc=2); rbox(m + n * 0.0001 + B[:, 0] * 0.020, (0.009, 0.044, 0.010), 0.002, hexc(0x2a2e34), BLACK, R=B, arc=1)
    m, n = hit((0.90, 0.40, -0.46), A([1.091, 0.527, -0.509]) - A([0.90, 0.40, -0.46])); B = basis(n); disc(m - n * 0.002, 0.0235, 0.0065, hexc(0x24282d), BLACK, R=B, m=32); loft([(0, 0, z, 2 * math.sqrt(max(0, 0.021 ** 2 - (z + 0.010) ** 2)), 2 * math.sqrt(max(0, 0.021 ** 2 - (z + 0.010) ** 2)), 2) for z in np.linspace(0, 0.0095, 6)], hexc(0x121417), BLACK, R=B, at=m + n * 0.004, m=28)
    m, n = hit((0.70, 0.30, -0.10), A([0.878, 0.532, -0.231]) - A([0.70, 0.30, -0.10])); disc(m - n * 0.002, 0.0085, 0.013, hexc(0x1b1d20), BLACK, R=basis(n), m=20)


# ---------------------------------------------------------------- what hangs between and beside the windows
def posts():
    """the cap at the top of the middle post, the eye position's three balls and two small plates on the post, the grab
    handles on the pillars beside the windscreen, the visors' holders, the air slots beside the overhead panel"""
    import build_a350_windows as W
    part('static'); a = math.radians(24); nd = A([0, -math.sin(a), -math.cos(a)]); LIGHT = hexc(0x9aa3ab)
    # (the cap: a flat winged cover under the overhead panel's front edge, low enough to see its last switches over it)
    b = math.radians(12); B = np.stack([A([-1, 0, 0]), A([0, math.cos(b), -math.sin(b)]), A([0, -math.sin(b), -math.cos(b)])], 1); o = A([0, 0.445, 0.068])
    part('fixed', mirror=False)
    slab(curve([(-0.150, -0.039), (0.150, -0.039), (0.166, 0.010), (0.160, 0.030), (0.102, 0.062), (0.060, 0.074), (-0.060, 0.074), (-0.102, 0.062), (-0.160, 0.030), (-0.166, 0.010)], [0.010, 0.010, 0.03, 0.02, 0.03, 0.03, 0.03, 0.03, 0.02, 0.03]), 0.0, 0.008, 0.003, LIGHT, PLASTIC, B=B, at=o)
    q = lambda x, y, z=0.0: o + B @ A([x, y, z], float)
    for x in (-1, 1): disc(q(x * 0.060, 0.004), 0.0045, 0.0014, STEEL * 0.6, METAL, R=B, m=14); rbox(q(x * 0.052, 0.034, 0.001), (0.080, 0.003, 0.002), 0.0008, hexc(0x5c646c), PLASTIC, R=B, arc=1)
    rbox(q(0, -0.029, 0.001), (0.052, 0.012, 0.006), 0.003, hexc(0x24282d), BLACK, R=B); rbox(q(0, 0.030, 0.003), (0.030, 0.030, 0.010), 0.004, hexc(0x2b3036), BLACK, R=B)
    # (on the post: an arm folded up, the slot with the balls, a line of words, a small plate)
    def at(z): return hit((0, 0.10, z * 0.5), A([0, 0.80, z]) - A([0, 0.10, z * 0.5]))
    m, n = at(0.012); Q = basis(n); rbox(m + n * 0.006, (0.036, 0.024, 0.016), 0.004, hexc(0x24282d), BLACK, R=Q); tube(A([m + n * 0.012 + Q[:, 0] * x + Q[:, 1] * y for x, y in ((-0.020, 0.004), (-0.012, -0.012), (0.012, -0.012), (0.020, 0.004))]), 0.0032, STEEL * 0.8, METAL, m=8)
    m, n = at(-0.024); Q = basis(n); rbox(m + n * 0.0005, (0.064, 0.019, 0.004), 0.0018, hexc(0x17191c), BLACK, R=Q)
    for x, c in ((-0.019, 0xc8401f), (0.0, 0xe9ebe6), (0.019, 0xc8401f)):
        b = m + n * (0.013 if c != 0xe9ebe6 else 0.022) + Q[:, 0] * x; loft([(0, 0, z, 2 * math.sqrt(max(0, 0.0055 ** 2 - z * z)) + 1e-4, 2 * math.sqrt(max(0, 0.0055 ** 2 - z * z)) + 1e-4, 2) for z in np.linspace(-0.0055, 0.0055, 9)], hexc(c), BLACK, at=b, m=16, fine=0.004); tube([m + Q[:, 0] * x, b], 0.0012, STEEL, METAL, m=6)
    m, n = at(-0.097); Q = basis(n); rbox(m + n * 0.0008, (0.036, 0.016, 0.003), 0.0012, hexc(0xa9b2ba), PLASTIC, R=Q, arc=2)
    part('static')
    # (the grab handles: flat black bows on the pillars)
    path = []; hn = A([-0.72, -0.66, 0.12]); hn /= np.linalg.norm(hn)
    for p, k in (((0.750, 0.330, 0.081), 0.0), ((0.760, 0.343, 0.060), 0.75), ((0.775, 0.363, 0.026), 1.0), ((0.797, 0.399, -0.029), 1.0), ((0.810, 0.424, -0.066), 0.75), ((0.816, 0.437, -0.085), 0.0)):
        path.append(A(p) + hn * (0.026 * k - 0.004))
    tube(bez(path, 8), 0.0088, hexc(0x1d2024), BLACK, m=14, flat=1.55)
    # (a visor's holder under the brow beside each)
    v = A([0.756, 0.334, 0.076]); R = rot("z", -40); rbox(v, (0.050, 0.026, 0.020), 0.006, hexc(0x1b1d20), BLACK, R=R)
    for x in (-0.016, 0.016): disc(v + R @ A([x, -0.013, -0.002]), 0.0045, 0.0028, STEEL * 0.55, METAL, R=R @ basis((0, -1, 0)), m=16)
    # (the slots in the light beams beside the overhead panel)
    f = A(W.on(0.424, 0.40, 0.0262)); decal('slots', f, nd, (1, 0, 0), 0.40, 0.042)
    # (a round cover in the ceiling with a dark ball lamp in it)
    e = A([0.45, -0.55, 0.0]); m, n = hit(e, A([0.835, -0.235, 0.317]) - e); Q = basis(n, (0, 1, 0)); c = sec(0.225, 0.225, 2, 56)
    rows = [np.stack([hit(m + n * 0.10 + Q[:, 0] * a_ * k + Q[:, 1] * b_ * k, -n)[0] + n * z for a_, b_ in c]) for k, z in ((1.0, 0.0002), (0.985, 0.0030), (0.955, 0.0032), (0.945, 0.0002))]
    grid(np.stack(rows), hexc(0x828f9c), PLASTIC, closed=(False, True), flip=True)
    disc(m - n * 0.002, 0.036, 0.0065, hexc(0x2a2d31), BLACK, R=Q, m=32); loft([(0, 0, z, 2 * math.sqrt(0.030 ** 2 - z * z), 2 * math.sqrt(0.030 ** 2 - z * z), 2) for z in np.linspace(0, 0.028, 8)], hexc(0x17191c), BLACK, R=Q, at=m + n * 0.002, m=28)


# ---------------------------------------------------------------- the tablet on its arm
TAB = dict(c=(1.120, 0.045, -0.575), w=0.268, h=0.192)


def tablet():
    part('static'); c, w, h = A(TAB['c']), TAB['w'], TAB['h']; n = A([EYE, 0.07, -0.05]) - c; n /= np.linalg.norm(n); B = basis(n)
    q = lambda x, y, z=0.0: c + B @ A([x, y, z], float)
    rbox(c, (w, h, 0.0085), 0.004, hexc(0x8f959c), METAL, R=B, arc=3)
    rbox(c + n * 0.0022, (w - 0.003, h - 0.003, 0.0060), 0.0025, hexc(0x08090b), BLACK, R=B, arc=2)
    # (a clip at each side, a ball joint behind, the arm down to the tray's rim)
    for sx in (-1, 1): rbox(q(sx * (w / 2 + 0.003), 0, -0.001), (0.012, 0.075, 0.020), 0.004, INK * 1.5, BLACK, R=B, arc=2)
    rbox(q(0, 0, -0.012), (0.11, 0.075, 0.014), 0.005, INK * 1.5, BLACK, R=B); g = q(0, 0, -0.034); loft([(0, 0, z, 2 * math.sqrt(max(0, 0.016 ** 2 - (z - 0.016) ** 2)) + 1e-4, 2 * math.sqrt(max(0, 0.016 ** 2 - (z - 0.016) ** 2)) + 1e-4, 2) for z in np.linspace(0, 0.032, 11)], STEEL * 0.7, METAL, at=g - [0, 0, 0.016], m=24)
    p, wn = A([1.077, -0.030, TRAY]), A([0, 0, 1.0]); tube(bez([g, (g + p) / 2 + A([0.0, 0.0, -0.012]), p], 8), 0.0095, INK * 1.6, BLACK, m=14); disc(p - wn * 0.004, 0.030, 0.014, INK * 1.6, BLACK, R=basis(wn), m=30)
    # its screen, the right way round for each pilot
    b, sc = 0.0085, []
    part('screenR', mirror=False); a, d = w / 2 - b, h / 2 - b; z = 0.00545
    quad(q(-a, d, z), q(a, d, z), q(-a, -d, z), q(a, -d, z), (1, 1, 1), SCREEN, fine=9)
    part('screenL', mirror=False); m = A([-1, 1, 1]); quad(q(a, d, z) * m, q(-a, d, z) * m, q(a, -d, z) * m, q(-a, -d, z) * m, (1, 1, 1), SCREEN, fine=9)
    part('static')


def hatch():
    """the way out in the roof, right of the overhead panel, with its handle"""
    p, n = hit((0.62, -0.72, 0.1), (0, 0, 1)); part('fixed', mirror=False); B = basis(n, (0, 1, 0)); e = sec(0.50, 0.46, 6, 64)
    rows = [np.stack([hit(p + n * 0.25 + B[:, 0] * a * k + B[:, 1] * b * k, -n)[0] + n * z for a, b in e]) for k, z in ((1.02, 0.0005), (1.0, 0.007), (0.965, 0.007), (0.95, 0.0005))]
    grid(np.stack(rows), hexc(0x3a3f46), BLACK, closed=(False, True), flip=True)
    q = lambda x, y, z: p + B @ A([x, y, z], float)
    rbox(q(0, -0.12, 0.010), (0.15, 0.055, 0.016), 0.006, hexc(0x3a3f46), BLACK, R=B); tube(bez([q(-0.055, -0.12, 0.018), q(-0.045, -0.12, 0.045), q(0.045, -0.12, 0.045), q(0.055, -0.12, 0.018)], 7), 0.0085, hexc(0xc22a24), BLACK)
    decal('hatch', q(0, 0.02, 0.004), n, (0, 1, 0), 0.16, both=False)


# ---------------------------------------------------------------- the light, and the file
def panels_bin(path):
    """the plates of the 2-engined deck: their corners in the deck's frame, and which plate each belongs to"""
    b = open(path, 'rb').read(); L = struct.unpack_from('<3I', b, 8); z = gzip.decompress(b[20:20 + L[0]]); jl = struct.unpack_from('<I', z, 0)[0]
    J = json.loads(z[4:4 + jl]); v = np.frombuffer(z, dtype=np.dtype([('p', '<f4', 3), ('r', 'u1', 16)]), offset=4 + jl); return J, v['p']


def tone(x):
    """the light as it is painted: the shade opened up a little"""
    return np.clip(1.14 * np.maximum(x, 0) ** 0.55, 0.07, 1.12)


def main():
    if len(sys.argv) < 2: sys.exit(__doc__)
    out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, 'cockpits', 'A350-cabin.bin')
    make_decals(); shell(); dashboard(); (os.environ.get('BARE') or seat()); pedals(); sidestick(); pane = side_window(); consoles(); posts(); tablet(); hatch()
    J, pv = panels_bin(sys.argv[1])
    names = [n for n in parts if parts[n]['tris']]
    # what is drawn: each part's triangles, tagged with where they belong
    P, N, U, tag, fine, look = [], [], [], [], [], []
    for pi, name in enumerate(names):
        for p, n, u, col, mat, f in parts[name]['tris']:
            look.append((pi, mat, col)); P.append(p); N.append(n); U.append(u); tag.append(np.full(len(p), len(look) - 1)); fine.append(np.full(len(p), f))
    P, N, U, tag, fine = map(np.concatenate, (P, N, U, tag, fine))
    N = N / np.maximum(np.linalg.norm(N, axis=2, keepdims=True), 1e-9)
    solid = A([look[t][1] not in (GLASS, DECAL, SCREEN) for t in tag])
    fixed = A([not parts[names[look[t][0]]]['mirror'] for t in tag])
    # what stands in the light: all of it and its mirror image, and the plates with their buttons
    flip = A([-1, 1, 1.0]); own = P[solid & ~fixed]; walls = np.concatenate([own, own[:, ::-1] * flip, P[solid & fixed]])
    deck = [J['plates'][i] for i in J['decks']['2']]
    tri = np.concatenate([pv[q['verts'][0]:q['verts'][0] + q['verts'][1]] for q in deck]).reshape(-1, 3, 3)
    # (the plates' own light: without their buttons, levers and hand rests, which stand on them)
    low = []
    for q in deck:
        t3 = pv[q['verts'][0]:q['verts'][0] + q['verts'][1]].reshape(-1, 3, 3); inv = np.linalg.inv(A(q['m']).reshape(4, 4).T); low.append(t3[((t3 @ inv[:3, :3].T + inv[:3, 3])[..., 2] < 0.006).all(1)])
    block, bare = np.concatenate([walls, tri]), np.concatenate([walls] + low)
    probes = []
    for q in deck:
        m = A(q['m']).reshape(4, 4).T
        for j in range(7):
            for i in range(7):
                l = A([((i + 0.5) / 7 - 0.5) * q['w'] / 1000, (0.5 - (j + 0.5) / 7) * q['h'] / 1000, 0.008, 1]); probes.append(np.concatenate([(m @ l)[:3], m[:3, 2]]))
    probes = A(probes, np.float32)
    with tempfile.TemporaryDirectory() as t:
        exe = os.path.join(t, 'bake'); subprocess.check_call([os.environ.get('CC', 'cc'), '-O3', '-march=native', '-o', exe, os.path.join(HERE, 'bake_light.c'), '-lm', '-lpthread'], stderr=subprocess.DEVNULL)
        rec = np.zeros(len(P), dtype=[('c', '<f4', (3, 8)), ('t', '<u4'), ('f', '<f4')]); rec['c'][..., :3] = P; rec['c'][..., 3:6] = N; rec['c'][..., 6:] = U; rec['t'] = tag; rec['f'] = fine
        def bake(rec, block, probes):
            with open(f'{t}/in', 'wb') as f: f.write(struct.pack('<3I', len(rec), len(block), len(probes))); f.write(rec.tobytes()); f.write(block.astype('<f4').tobytes()); f.write(probes.tobytes())
            subprocess.check_call([exe, f'{t}/in', f'{t}/out', str(os.cpu_count())]); return open(f'{t}/out', 'rb').read()
        b = bake(rec, block, probes[:0]); lit = np.frombuffer(bake(rec[:0], bare, probes), '<f4', offset=4)
    n = struct.unpack_from('<I', b, 0)[0]; r = np.frombuffer(b, dtype=[('c', '<f4', (3, 9)), ('t', '<u4')], count=n, offset=4)
    mats = A([look[t][1] for t in r['t']]); pis = A([look[t][0] for t in r['t']]); cols = A([look[t][2] for t in r['t']]); L = r['c'][..., 8].copy()
    L[np.isin(mats, (GLASS, SCREEN))] = 1.0
    print('light: %.2f %.2f %.2f %.2f %.2f' % tuple(np.percentile(L, [2, 25, 50, 75, 98])))
    L = tone(L)
    lin = np.where(cols <= 0.04045, cols / 12.92, ((cols + 0.055) / 1.055) ** 2.4)[:, None] * L[..., None]; srgb = np.where(lin <= 0.0031308, lin * 12.92, 1.055 * np.maximum(lin, 1e-9) ** (1 / 2.4) - 0.055)
    v = np.zeros((n, 3), dtype=[('p', '<i2', 3), ('a', '<i2'), ('n', 'i1', 3), ('b', 'i1'), ('u', '<f2', 2), ('c', 'u1', 3), ('d', 'u1')])
    v['p'] = np.rint(r['c'][..., :3] * 10000).clip(-32767, 32767); v['n'] = np.rint(r['c'][..., 3:6] * 127); v['u'] = r['c'][..., 6:8]; v['c'] = np.rint(np.clip(srgb, 0, 1) * 255)
    order = np.lexsort((mats, pis)); v = v[order]; mats, pis = mats[order], pis[order]
    verts, idx = [], []; at = {}; base = 0; first = 0
    for pi, name in enumerate(names):
        at[name] = {}
        for m in np.unique(mats[pis == pi]):
            s = v[(pis == pi) & (mats == m)].reshape(-1); uq, inv = np.unique(s, return_inverse=True); verts.append(uq); idx.append(inv.reshape(-1).astype('<u4') + base); base += len(uq); at[name][int(m)] = [first, len(s) // 3]; first += len(s) // 3
    verts, idx = np.concatenate(verts), np.concatenate(idx)
    lit = lit.reshape(-1, 49); plates = {q['id']: [round(float(tone(x)), 3) for x in lit[i]] for i, q in enumerate(deck)}
    info = dict(mats=MATS, parts=[dict(name=n_, mirror=parts[n_]['mirror'], piv=[round(float(x), 5) for x in parts[n_]['piv']], at=at[n_]) for n_ in names], plates=plates, pane=pane, nv=len(verts), nt=len(idx) // 3)
    js = json.dumps(info, separators=(',', ':')).encode(); js += b' ' * (-len(js) % 4); body = gzip.compress(struct.pack('<I', len(js)) + js + verts.tobytes() + idx.tobytes(), 9, mtime=0)
    cloth, clothn = seat_cloth(); grain, carpet, cn, rib = tiles()

    def pic(a, q, size=None):
        i = Image.fromarray(a) if isinstance(a, np.ndarray) else a
        f = io.BytesIO(); i.save(f, 'WEBP', quality=q, method=6, **({'lossless': True} if q == 100 else {})); return f.getvalue()
    pics = [pic(cloth, 84), pic(clothn, 86), pic(grain, 88), pic(carpet, 82), pic(cn, 82), pic(decals, 100), pic(rib, 88)]
    with open(out, 'wb') as f:
        f.write(b'A35C' + struct.pack('<III', 1, len(pics), len(body)) + b''.join(struct.pack('<I', len(p)) for p in pics) + body + b''.join(pics))
    print(f'{out}: {len(idx) // 3} triangles, {len(verts)} corners, {os.path.getsize(out) // 1024} kB (shapes {len(body) // 1024}, pictures {[len(p) // 1024 for p in pics]})')


if __name__ == '__main__':
    main()
