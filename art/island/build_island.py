"""BloxReel hero island, a square Roblox-simulator map: models everything, bakes AO into vertex colours, writes island.glb, checks it, renders it.

blender -b --factory-startup --python-exit-code 1 --python build_island.py              build + check + renders
blender -b --factory-startup --python-exit-code 1 --python build_island.py -- norender  build + check
blender -b --factory-startup --python-exit-code 1 --python build_island.py -- renderonly a_hero

All coordinates are three.js ones (Y up, +Z to the viewer). The GLB is written here and not by Blender's exporter:
byte normals and an outline that is positions only are what keep it small. Positions below that IslandScene.tsx
repeats (PADS, TREES, LAMPS, EGGS, RING_C) must stay the same in both files.
The round island it replaced: island_round.glb, and this script in git before 2026-12-28.
"""
import json
import math
import os
import struct
import sys

import bpy
import numpy as np
import openvdb
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(HERE, "..", "..", "apps", "web", "public", "models")
OUT = os.path.join(WEB, "island.glb")
RENDERS = os.path.join(HERE, "renders")
FONT = os.path.join(HERE, "..", "..", "assets", "fonts", "font.ttf")
ARGS = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []

INK_T = 0.05
HALF, CORNER = 5.0, 1.0  # the island is a rounded square
RING_C, RING_IN, RING_OUT = np.array([-0.6, -0.2]), 2.3, 3.5  # the avatar laps at 2.9
PATH_Y, BOSS_Y = 0.07, 0.22
LAMPS = [(0, 4.3), (-4.45, 0.8), (-1.7, -4.4)]
TREES = {"Tree1": (-3.75, 0, -3.75), "Tree2": (3.75, 0, -3.75), "Tree3": (-3.75, 0, 3.75)}
PADS = [(6.2, 0.1, 1.9), (6.9, 0.6, 0.4), (7.5, 1.15, -1.2), (6.9, 1.8, -2.7)]
SPAWN, EGGS, EGG_DZ = (3.65, 3.65), (3.95, -0.65), 0.8
rng = np.random.default_rng(7)

# ---------------------------------------------------------------- colour (sRGB floats, made linear on export)
def H(h):
    return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)]) / 255


def lin(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def mix(a, b, t):
    return a + (b - a) * np.asarray(t)[..., None]


def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def grad3(t, dark, base, light):
    t = np.clip(t, 0, 1)
    return np.where(t[:, None] < 0.5, mix(H(dark), H(base), t * 2), mix(H(base), H(light), t * 2 - 1))


def painted(dark, base, light, up=0.55):
    """Light on top, dark below: `up` = how much of it comes from the normal, the rest from the height."""
    def f(v, n):
        y = v[:, 1]
        h = (y - y.min()) / max(np.ptp(y), 1e-6)
        return grad3(up * (n[:, 1] * 0.5 + 0.5) + (1 - up) * h, dark, base, light)
    return f


# ---------------------------------------------------------------- mesh parts
class Part:
    low = None  # a coarser twin for the outline

    def __init__(self, v, f, mat="Paint", col=None, n=None):
        self.v, self.f, self.mat = np.asarray(v, float), np.asarray(f, int), mat
        self.n = vnormals(self.v, self.f) if n is None else np.asarray(n, float)
        self.c = np.ones((len(self.v), 4))
        if col is not None:
            self.c[:, :3] = H(col) if isinstance(col, str) else col(self.v, self.n)

    def move(self, t=(0, 0, 0), m=None):
        if m is not None:
            self.v, self.n = self.v @ np.asarray(m).T, self.n @ np.asarray(m).T
            self.n /= np.maximum(np.linalg.norm(self.n, axis=1, keepdims=True), 1e-9)
        self.v = self.v + np.asarray(t, float)
        if self.low:
            self.low.move(t, m)
        return self

    def keep(self, faces):
        self.f = self.f[faces]
        used, inv = np.unique(self.f, return_inverse=True)
        self.f = inv.reshape(-1, 3)
        self.v, self.n, self.c = self.v[used], self.n[used], self.c[used]
        return self

    def cull(self, inside, margin=0.04):
        """Drop what is hidden inside another solid."""
        hid = inside(self.v) < -margin
        return self.keep(~hid[self.f].all(1))


def vnormals(v, f):
    a, b, c = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]
    fn = np.cross(b - a, c - a)
    n = np.zeros_like(v)
    for i in range(3):
        np.add.at(n, f[:, i], fn)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


def ink(p, t=INK_T):
    return Part(p.v + p.n * t, p.f[:, ::-1], "Ink", n=-p.n)


def skirt(o, t):
    """Flat ink under something that stands on the ground, `o` = its footprint (x, z): closes the outline at the front."""
    p = slab(o, [(-t, 0.006)], cap0=False, mat="Ink")
    return p if p.n[0, 1] > 0 else Part(p.v, p.f[:, ::-1], "Ink")


def disc(r, k=20):
    a = np.linspace(0, 2 * np.pi, k, endpoint=False)
    return np.stack([r * np.cos(a), r * np.sin(a)], 1)


def rot(axis, deg):
    return np.array(Matrix.Rotation(math.radians(deg), 3, axis))


# ---------------------------------------------------------------- soft shapes: distance fields, meshed with OpenVDB
def norm(p):
    return np.sqrt((p * p).sum(-1))


def ell(c, r, m=None):
    c, r = np.asarray(c, float), np.asarray(r, float) * np.ones(3)

    def f(p):
        q = p - c
        if m is not None:
            q = q @ m  # inverse rotation
        k1 = norm(q / r)
        return np.where(k1 < 1e-6, -r.min(), k1 * (k1 - 1) / np.maximum(norm(q / (r * r)), 1e-9))
    return f


def smin(a, b, k):
    h = np.maximum(k - np.abs(a - b), 0) / k
    return np.minimum(a, b) - h * h * k / 4


def union(fs, k):
    def f(p):
        d = fs[0](p)
        for g in fs[1:]:
            d = smin(d, g(p), k)
        return d
    return f


def gradient(f, p, e=0.004):
    g = np.stack([f(p + e * d) - f(p - e * d) for d in np.eye(3)], -1) / (2 * e)
    return g


def soft(f, lo, hi, h, col=None, mat="Paint"):
    lo, hi = np.asarray(lo, float), np.asarray(hi, float)
    ax = [np.arange(lo[i], hi[i] + h, h) for i in range(3)]
    d = f(np.stack(np.meshgrid(*ax, indexing="ij"), -1)).astype(np.float32)
    grid = openvdb.FloatGrid(3.0)
    grid.copyFromArray(d)
    pts, _, quads = grid.convertToPolygons(0.0, 0.0)
    v = lo + pts.astype(float) * h
    for _ in range(4):  # settle on the true surface
        g = gradient(f, v)
        v = v - np.clip(f(v)[:, None] * g / np.maximum((g * g).sum(1, keepdims=True), 0.05), -h, h)
    n = gradient(f, v, 0.012)
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
    q = quads.astype(int)
    short = norm(v[q[:, 0]] - v[q[:, 2]]) <= norm(v[q[:, 1]] - v[q[:, 3]])
    t = np.where(short[:, None], q[:, [0, 1, 2, 0, 2, 3]], q[:, [0, 1, 3, 1, 2, 3]]).reshape(-1, 3)
    fn = np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]])
    if (fn * n[t].mean(1)).sum() < 0:
        t = t[:, ::-1]
    fv = vnormals(v, t)  # a point that settled in a crease can get a wild gradient: take the mesh's word there
    n = np.where((n * fv).sum(1, keepdims=True) < 0.5, fv, n)
    return Part(v, t, mat, col, n)


# ---------------------------------------------------------------- made shapes: rings of points
def loft(rings, cap0=True, cap1=True, col=None, mat="Paint"):
    rings = np.asarray(rings, float)
    m, k = rings.shape[:2]
    v = list(rings.reshape(-1, 3))
    i, j = np.meshgrid(np.arange(m - 1), np.arange(k), indexing="ij")
    a, b = (i * k + j).ravel(), (i * k + (j + 1) % k).ravel()
    f = np.concatenate([np.stack([a, b, b + k], 1), np.stack([a, b + k, a + k], 1)])
    for on, r, flip in ((cap0, 0, True), (cap1, m - 1, False)):
        if on:
            c = len(v)
            v.append(rings[r].mean(0))
            e = r * k + np.arange(k)
            e2 = r * k + (np.arange(k) + 1) % k
            f = np.concatenate([f, np.stack([np.full(k, c)] + ([e2, e] if flip else [e, e2]), 1)])
    v = np.array(v)
    if (np.cross(v[f[:, 0]], v[f[:, 1]]) * v[f[:, 2]]).sum() < 0:
        f = f[:, ::-1]
    return Part(v, f, mat, col)


def lathe(prof, k=24, **kw):
    a = np.linspace(0, 2 * np.pi, k, endpoint=False)
    return loft([np.stack([r * np.cos(a), np.full(k, y), r * np.sin(a)], 1) for r, y in prof], **kw)


def ball(c, r, k=16, m=9, **kw):
    t = np.linspace(0, np.pi, m + 1)[1:-1]
    p = lathe([(math.sin(x), -math.cos(x)) for x in t], k)
    r = np.asarray(r, float) * np.ones(3)
    kwc = kw.pop("col", None)
    n = p.v / r
    return Part(p.v * r + np.asarray(c, float), p.f, kw.get("mat", "Paint"), kwc, n / np.linalg.norm(n, axis=1, keepdims=True))


def rounded(poly, n, sig):
    """Closed 2D outline sampled evenly with its corners melted by `sig`"""
    p = np.asarray(poly, float)
    q = np.vstack([p, p[:1]])
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1))])
    t = np.linspace(0, s[-1], 512, endpoint=False)
    z = np.interp(t, s, q[:, 0]) + 1j * np.interp(t, s, q[:, 1])
    fr = np.fft.fftfreq(512, s[-1] / 512)
    z = np.fft.ifft(np.fft.fft(z) * np.exp(-2 * (np.pi * fr * sig) ** 2))
    z = z[(np.arange(n) * 512 / n).astype(int)]
    return np.stack([z.real, z.imag], 1)


def onormal(o):
    d = np.roll(o, -1, 0) - np.roll(o, 1, 0)
    n = np.stack([d[:, 1], -d[:, 0]], 1)
    n /= np.linalg.norm(n, axis=1, keepdims=True)
    return n if (n * (o - o.mean(0))).sum() > 0 else -n


def slab(o, prof, inner=(), plane="xz", shrink=False, **kw):
    """Outline `o` pulled in by each (inset, height) of prof; `inner` = extra rings scaled to the middle of the last one."""
    n = onormal(o)
    if shrink:  # wide insets on tight corners: scale instead of offset, or the outline crosses itself
        n = o / np.linalg.norm(o, axis=1).mean()
    rings = [(o - n * i, h) for i, h in prof]
    last, h = rings[-1]
    c = last.mean(0)
    rings += [(c + (last - c) * s, h) for s in inner]
    if plane == "xz":
        r3 = [np.stack([r[:, 0], np.full(len(r), h), r[:, 1]], 1) for r, h in rings]
    else:
        r3 = [np.stack([r[:, 0], r[:, 1], np.full(len(r), h)], 1) for r, h in rings]
    return loft(r3, **kw)


def rbox(half, r, k=3, **kw):
    half = np.asarray(half, float)
    verts, faces = [], []
    for ax in range(3):
        u, w = (ax + 1) % 3, (ax + 2) % 3

        def line(b):
            e = r * (1 - np.tan(np.linspace(np.pi / 4, 0, k + 1)))
            return np.concatenate([-b + e, b - e[::-1]])
        lu, lw = line(half[u]), line(half[w])
        for s in (-1, 1):
            base = sum(len(x) for x in verts)
            U, W = np.meshgrid(lu, lw, indexing="ij")
            q = np.zeros(U.shape + (3,))
            q[..., u], q[..., w], q[..., ax] = U, W, s * half[ax]
            verts.append(q.reshape(-1, 3))
            i, j = np.meshgrid(np.arange(len(lu) - 1), np.arange(len(lw) - 1), indexing="ij")
            a = (base + i * len(lw) + j).ravel()
            b, c, d = a + len(lw), a + len(lw) + 1, a + 1
            t = np.concatenate([np.stack([a, b, c], 1), np.stack([a, c, d], 1)])
            faces.append(t if s > 0 else t[:, ::-1])
    q, f = np.vstack(verts), np.vstack(faces)
    core = np.clip(q, -(half - r), half - r)
    d = q - core
    n = d / np.linalg.norm(d, axis=1, keepdims=True)
    v = core + n * r
    _, idx, inv = np.unique(np.round(v, 5), axis=0, return_index=True, return_inverse=True)
    f = inv.reshape(-1)[f]
    f = f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])]
    return Part(v[idx], f, kw.get("mat", "Paint"), kw.get("col"), n[idx])


def star(r, inner=0.5, n=50, sig=0.03, turn=90):
    a = np.radians(turn) + np.arange(10) * np.pi / 5
    rr = np.where(np.arange(10) % 2 == 0, r, r * inner)
    return rounded(np.stack([np.cos(a) * rr, np.sin(a) * rr], 1), n, sig * r / 0.3)


def sq(h, r=0.0, k=5, m=1, hz=None):
    """Rounded square (x, z): `k` steps round a corner, `m` pieces along a side; the point count depends on k and m only"""
    size = np.array([h, h if hz is None else hz]) - r
    sign = np.array([(1, 1), (-1, 1), (-1, -1), (1, -1)])
    out = []
    for q in range(4):
        a = np.pi / 2 * (q + np.linspace(0, 1, k + 1))
        arc = sign[q] * size + r * np.stack([np.cos(a), np.sin(a)], 1)
        nxt = sign[(q + 1) % 4] * size + r * np.array([np.cos(a[-1]), np.sin(a[-1])])
        out += [arc, arc[-1] + (nxt - arc[-1]) * (np.arange(1, m) / m)[:, None]]
    return np.vstack(out)


def clip_corners(poly, c):
    poly = np.asarray(poly, float)
    out = []
    for p, a, b in zip(poly, np.roll(poly, 1, 0), np.roll(poly, -1, 0)):
        out += [p + (a - p) / np.linalg.norm(a - p) * c, p + (b - p) / np.linalg.norm(b - p) * c]
    return np.array(out)


def plate(poly, y0, y1, bev=0.03, c=0.06, col=None, mat="Paint"):
    """A flat slab with a small bevel, lying on y0"""
    return slab(clip_corners(poly, c), [(0, y0), (0, y1 - bev), (bev, y1)], (0.93,), cap0=False, col=col, mat=mat)


def box(c, half, r=0.06, k=1, col=None, mat="Paint", m=None):
    """Rounded box round its middle `c`"""
    p = rbox(half, r, k, col=col, mat=mat)
    p.low = rbox(half, r, 1) if k > 1 else None
    return p.move((0, 0, 0), m).move(c)


def inked(parts, t=INK_T):
    return parts + [ink(p.low or p, t) for p in parts if p.mat in ("Paint", "Gold", "Neon")]


def shades(c, lo=0.72, hi=1.18):
    """painted() from one colour: cooler and darker below, lighter on top"""
    b = H(c)
    h = lambda x: "%02X%02X%02X" % tuple(int(255 * v) for v in np.clip(x, 0, 1))
    return painted(h(b * lo * [0.96, 0.94, 1.06]), c, h(b * hi + 0.05))


GOLD = painted("D98A17", "FFC53D", "FFE487", 0.5)
NAVY = shades("24407E")
WHITE = painted("C3CEE6", "F4F7FF", "FFFFFF")


# ---------------------------------------------------------------- floating text: the site keeps it turned to the camera
def text(s, h, dark, light, t=0.075):
    """Bold letters `h` tall in the xy plane, middle at 0, facing +z, with a thick black edge that is heavier below"""
    cu = bpy.data.curves.new("t", "FONT")
    cu.body, cu.font, cu.resolution_u = s, bpy.data.fonts.load(FONT, check_existing=True), 1
    ob = bpy.data.objects.new("t", cu)
    bpy.context.scene.collection.objects.link(ob)
    me = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    me.calc_loop_triangles()
    v = np.array([x.co[:] for x in me.vertices])
    f = np.array([x.vertices[:] for x in me.loop_triangles])
    bpy.data.objects.remove(ob)
    lo, hi = v.min(0), v.max(0)
    v = (v - (lo + hi) / 2) * h / (hi[1] - lo[1])
    v[:, 2] = 0
    fn = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])[:, 2]
    f[fn < 0] = f[fn < 0][:, ::-1]
    n = np.tile([0.0, 0, 1], (len(v), 1))
    face = Part(v + [0, 0, 0.02], f, "Neon", lambda v, n: mix(H(dark), H(light), ss(-h * 0.45, h * 0.3, v[:, 1])), n)
    return [face] + [Part(v + [t * math.cos(a), t * math.sin(a) - d, 0], f, "Ink", n=n) for d in (0, t * 0.9) for a in np.arange(12) * np.pi / 6]


# ---------------------------------------------------------------- the island: stacked square slabs
def build_ground():
    n, cell, s = 8, 1.1, 4
    edge = n * cell / 2
    rings = [(sq(HALF - i, CORNER - i, 5, 16), y) for i, y in ((0, -0.44), (0, -0.10), (0.03, -0.03), (0.10, 0), (0.16, 0))] + [(sq(edge, 0, 5, 16), 0)]
    k = len(rings[0][0])
    rim = loft([np.stack([r[:, 0], np.full(k, y), r[:, 1]], 1) for r, y in rings], False, False, col=painted("2E9A48", "49BE56", "7BE26E", 0.35))
    if rim.n[k * 4, 1] < 0:
        rim.f, rim.n = rim.f[:, ::-1], -rim.n
    rim.n[k * 4:] = [0, 1, 0]
    rim.c[k * 3:, :3] = H("8BE874")
    rim.f = rim.f[np.linalg.norm(np.cross(rim.v[rim.f[:, 1]] - rim.v[rim.f[:, 0]], rim.v[rim.f[:, 2]] - rim.v[rim.f[:, 0]]), axis=1) > 1e-6]
    out = [rim]
    g = np.linspace(0, cell, s + 1)
    a, b = np.meshgrid(np.arange(s), np.arange(s), indexing="ij")
    a = (a * (s + 1) + b).ravel()
    f = np.concatenate([np.stack([a, a + 1, a + s + 2], 1), np.stack([a, a + s + 2, a + s + 1], 1)])
    for i in range(n):
        for j in range(n):
            x, z = np.meshgrid(g - edge + i * cell, g - edge + j * cell, indexing="ij")
            v = np.stack([x.ravel(), 0 * x.ravel(), z.ravel()], 1)
            out.append(Part(v, f, col="8FEE72" if (i + j) % 2 else "54BF50", n=np.tile([0.0, 1, 0], (len(v), 1))))
    # square grass teeth that hang over the dirt
    loop = sq(HALF - 0.02, CORNER - 0.02, 8, 48)
    loop = np.vstack([loop, loop[:1]])
    seg = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(loop, axis=0), axis=1))])
    at = lambda t: np.array([np.interp(t % seg[-1], seg, loop[:, d]) for d in (0, 1)])
    drop = (0.28, 0.62, 0.40, 0.82, 0.30, 0.55, 0.92, 0.36, 0.70, 0.26, 0.50, 0.78, 0.34)
    nt = 52
    w = seg[-1] / nt
    for i in range(nt):
        y0 = -0.42
        y1 = y0 - drop[i % 13]
        rs = []
        for t in np.linspace(i * w + 0.004, (i + 1) * w - 0.004, 3):
            p, d = at(t), at(t + 0.02) - at(t - 0.02)
            nn = np.array([d[1], -d[0]]) / np.linalg.norm(d)
            nn *= np.sign(nn @ p)
            rs.append([(p[0] + nn[0] * q, y, p[1] + nn[1] * q) for q, y in ((-0.22, y0), (0, y0), (0, y1 + 0.07), (-0.05, y1), (-0.22, y1))])
        c = np.mean(rs, axis=(0, 1))
        tooth = loft(np.array(rs) - c, col=lambda v, n: grad3(ss(-1.35, -0.45, v[:, 1] + c[1]), "2B9046", "3BAE50", "49BE56"))
        out += [tooth.move(c), ink(tooth, 0.055)]
    return out


EARTH = ((4.72, 0.9, -0.44, -1.62, "C08047"), (3.95, 0.8, -1.62, -2.62, "A4643B"), (2.95, 0.7, -2.62, -3.38, "864A34"), (1.75, 0.5, -3.38, -3.95, "6B3A34"))  # half size, corner, top, bottom


def build_earth():
    out = []
    for h, r, y0, y1, c in EARTH:
        out.append(slab(sq(h, r, 4, 8), [(0.12, y1), (0.02, y1 + 0.05), (0, y1 + 0.14), (0, y0 - 0.12), (0.04, y0 - 0.03), (0.13, y0)], (0.8,), col=shades(c, 0.70, 1.16)))
        g = np.random.default_rng(int(h * 100))
        for s in range(4):  # bricks that stick out, a little lighter or darker
            for x in np.arange(-h + r + 0.35, h - r - 0.3, 1.15):
                hw, hh = g.uniform(0.26, 0.46), g.uniform(0.11, 0.17)
                y = g.uniform(*sorted((y1 + hh + 0.16, y0 - hh - (0.5 if h > 4.5 else 0.16))))
                if g.random() < 0.5:
                    b = np.clip(H(c) * (1.17 if g.random() < 0.6 else 0.82), 0, 1)
                    out.append(box((x + g.uniform(-0.15, 0.15), y, h + 0.03), (hw, hh, 0.07), 0.04, 1, lambda v, n: np.tile(b, (len(v), 1))).move((0, 0, 0), rot("Y", 90 * s)))
                    out[-1].cull(lambda q: np.abs(q[:, [0, 2]]).max(1) - h, 0.02)
    # gems and gold in the dirt
    for s, x, y, h, c in ((0, -2.7, -1.25, 4.72, "35D0FF"), (0, 2.1, -2.15, 3.95, "FFC93A"), (1, 1.4, -1.28, 4.72, "FFC93A"), (1, -1.9, -2.1, 3.95, "C07BFF"), (2, 0.4, -1.25, 4.72, "35D0FF"), (3, -1.2, -1.28, 4.72, "C07BFF"), (3, 1.9, -2.1, 3.95, "35D0FF")):
        for dx, dy, q in ((0, 0, 0.17), (0.30, -0.10, 0.11), (-0.26, 0.10, 0.10)):
            out.append(box((x + dx, y + dy, h + 0.05), (q, q, 0.10), 0.04, 1, shades(c, 0.8, 1.25)).move((0, 0, 0), rot("Y", 90 * s)).cull(lambda q: np.abs(q[:, [0, 2]]).max(1) - h, 0.02))
    return out


def octo(a):
    """Octagon with flats `a` from the middle of the ring"""
    t = np.radians(22.5 + 45 * np.arange(8))
    return RING_C + a / math.cos(np.pi / 8) * np.stack([np.cos(t), np.sin(t)], 1)


SAND = [shades("F3CF8A", 0.74, 1.04), shades("E8BC72", 0.74, 1.04)]


def build_path():
    bed = loft([np.stack([o[:, 0], np.full(8, y), o[:, 1]], 1) for o, y in ((octo(RING_OUT + 0.10), 0), (octo(RING_OUT + 0.08), 0.025), (octo(RING_IN - 0.08), 0.025), (octo(RING_IN - 0.10), 0))], False, False, col="B07C45")
    if bed.n[8, 1] < 0:
        bed.f, bed.n = bed.f[:, ::-1], -bed.n
    out = [bed]
    I, O = octo(RING_IN), octo(RING_OUT)
    for i in range(8):
        j = (i + 1) % 8
        for q, (u0, u1) in enumerate(((0, 0.5), (0.5, 1))):
            pts = np.array([I[i] + (I[j] - I[i]) * u0, I[i] + (I[j] - I[i]) * u1, O[i] + (O[j] - O[i]) * u1, O[i] + (O[j] - O[i]) * u0])
            c = pts.mean(0)
            pts = c + (pts - c) * (1 - 0.05 / np.linalg.norm(pts - c, axis=1, keepdims=True))
            out.append(plate(pts, 0.02, PATH_Y, 0.03, 0.09, SAND[q]))
    # stepping stones to the spawn and to the jump blocks
    for i, (p, a, b, t) in enumerate(((RING_C + 3.93 * math.sqrt(0.5), 0.30, 0.5, 45), ((3.36, 1.9), 0.42, 0.44, 0), ((4.32, 1.9), 0.46, 0.44, 0))):
        t = math.radians(t)
        q = np.array([(-a, -b), (a, -b), (a, b), (-a, b)]) @ np.array([[math.cos(t), math.sin(t)], [-math.sin(t), math.cos(t)]])
        out.append(plate(q + np.asarray(p), 0, PATH_Y, 0.03, 0.09, SAND[i % 2]))
    return out


def ring_of(h, r, w, y0, y1, col, mat="Paint"):
    """A square frame, `w` wide"""
    o = lambda a: sq(h - a, max(r - a, 0.02), 4)
    p = loft([np.stack([o(a)[:, 0], np.full(20, y), o(a)[:, 1]], 1) for a, y in ((0, y0), (0, y1 - 0.03), (0.03, y1), (w - 0.03, y1), (w, y1 - 0.03), (w, y0))], False, False, mat=mat, col=col)
    if p.n[40:60, 1].mean() < 0:
        p.f, p.n = p.f[:, ::-1], -p.n
    return p


def build_spawn():
    h = 0.98
    base = slab(sq(h, 0.2, 4), [(0, 0), (0, 0.15), (0.04, 0.2)], (0.5,), cap0=False, col=NAVY)
    out = [base, ring_of(h - 0.10, 0.14, 0.13, 0.19, 0.25, "4FE3FF", "Neon")]
    out.append(slab(sq(h - 0.28, 0.08, 4), [(0, 0.19), (0, 0.23), (0.03, 0.26)], (0.5,), cap0=False, col="3E7BEB"))
    for i in range(8):
        a = i * math.pi / 4
        c, s = np.array([math.cos(a), math.sin(a)]), np.array([-math.sin(a), math.cos(a)])
        out.append(slab(np.array([c * 0.27 - s * 0.055, c * 0.6 - s * 0.135, c * 0.6 + s * 0.135, c * 0.27 + s * 0.055]), [(0, 0.255), (0, 0.275)], cap0=False, col="FFFFFF"))
    out.append(slab(disc(0.2, 16), [(0, 0.255), (0, 0.275)], cap0=False, col="FFFFFF"))
    # light that rises from the frame and fades out
    o = sq(h - 0.165, 0.09, 3)
    beam = loft([np.stack([o[:, 0], np.full(len(o), y), o[:, 1]], 1) for y in (0.25, 0.55, 1.25)], False, False, mat="Glow", col="5FE6FF")
    beam.c[:, 3] = np.repeat([0.55, 0.26, 0.0], len(o))
    return on_ground(out + [beam, ink(base), skirt(sq(h, 0.2, 4), INK_T)], *SPAWN)


EGG_H, EGG_R = 1.35, 0.50


def egg_r(y):
    """Radius of an egg that stands on 0"""
    q = np.clip(y / EGG_H * 2 - 1, -1, 1)
    return np.sqrt(1 - q * q) * (1 - 0.17 * q) * EGG_R


def egg(col, spot):
    shell = lambda m, k: lathe([(egg_r(y), y) for y in EGG_H / 2 * (1 - np.cos(np.linspace(0.12, np.pi - 0.12, m)))], k, col=col)
    e = shell(15, 24)
    out = [e]
    for y, t, s in ((0.40, 0.5, 0.17), (0.80, 1.25, 0.14), (0.43, 2.1, 0.13), (0.92, 0.15, 0.12), (0.76, 2.75, 0.16), (0.37, 3.5, 0.17), (0.86, 4.1, 0.14), (0.46, 4.9, 0.15), (0.83, 5.45, 0.15), (1.19, 1.0, 0.11), (1.19, 3.3, 0.12), (1.21, 5.0, 0.09)):
        side = np.array([-math.sin(t), 0, math.cos(t)])
        c = np.array([egg_r(y) * math.cos(t), y, egg_r(y) * math.sin(t)])
        up = np.array([(egg_r(y + 0.01) - egg_r(y)) * math.cos(t), 0.01, (egg_r(y + 0.01) - egg_r(y)) * math.sin(t)])
        up /= np.linalg.norm(up)
        n = np.cross(up, side)
        n *= np.sign(n @ [math.cos(t), 0, math.sin(t)])
        rings = []
        for q in (1.0, 0.55):
            x = c + s * q * (np.cos(a := np.linspace(0, 2 * np.pi, 14, endpoint=False))[:, None] * up + np.sin(a)[:, None] * side)
            x[:, [0, 2]] *= (egg_r(x[:, 1]) / np.hypot(x[:, 0], x[:, 2]))[:, None]  # back onto the shell
            rings.append(x + n * 0.014)
        d = loft(rings, False, True, col=spot)
        if d.n.mean(0) @ n < 0:
            d.f, d.n = d.f[:, ::-1], -d.n
        out.append(d)
    return out + [ink(shell(10, 18), 0.055)]


def build_eggs():
    base = box((0, 0.11, 0), (0.82, 0.11, 1.62), 0.05, 1, NAVY)
    out = [base, box((0, 0.245, 0), (0.70, 0.025, 1.50), 0.02, 1, "FFD23F", "Gold"), ink(base), skirt(sq(0.80, 0.05, 1, 1, 1.60), INK_T)]
    for s, shell, spot, stand in ((1, painted("9FB6E8", "EAF1FF", "FFFFFF"), "3FA2FF", "3E7BEB"), (-1, painted("C93A7E", "FF6FB1", "FFB6D9"), "FFF06B", "8E5BFF")):
        z, up = s * EGG_DZ, 0.0 if s > 0 else 0.25  # the rare egg stands higher
        out += inked([box((0, 0.44 + up, z), (0.52, 0.17 + up, 0.52), 0.05, 1, shades(stand)), box((0, 0.67 + 2 * up, z), (0.60, 0.06, 0.60), 0.04, 1, WHITE)])
        out.append(ring_of(0.40, 0.12, 0.14, 0.72, 0.86, GOLD, "Gold").move((0, 2 * up, z)))
        out += [p.move((0, 0.76 + 2 * up, z)) for p in egg(shell, spot)]
        for q in (1, -1):  # a coin on the stand: eggs are for sale
            out.append(lathe([(0.13, 0), (0.13, 0.035), (0.09, 0.05)], 14, cap0=False, mat="Gold", col=GOLD).move((q * 0.52, 0.44 + up, z), rot("Z", -90 * q)))
    return on_ground(out, *EGGS)


def build_board():
    solid = [box((0, 1.42, 0), (0.88, 0.86, 0.09), 0.04, 1, shades("1B2C5C", 0.9, 1.1))]
    for s in (-1, 1):
        solid += [box((s, 1.24, 0), (0.12, 1.06, 0.12), 0.04, 1, NAVY), box((s, 2.40, 0), (0.17, 0.10, 0.17), 0.05, 1, GOLD, "Gold"), box((s, 0.09, 0), (0.22, 0.09, 0.20), 0.04, 1, shades("5A6C9E"))]
    solid += [lathe([(0.14, 2.28), (0.14, 2.34), (0.05, 2.38), (0.05, 2.48), (0.16, 2.56), (0.23, 2.72), (0.24, 2.90), (0.19, 2.90), (0.16, 2.74)], 16, mat="Gold", col=GOLD)]
    solid += [box((s * 0.29, 2.76, 0), (0.05, 0.09, 0.05), 0.03, 1, GOLD, "Gold") for s in (-1, 1)]
    out = inked(solid) + [box((0, 2.08, s * 0.11), (0.82, 0.15, 0.02), 0.015, 1, "FFD23F", "Gold") for s in (-1, 1)]
    for i, (c, w) in enumerate((("FFD23F", 0.52), ("DDE6F7", 0.42), ("E8955A", 0.33), ("58B7FF", 0.22), ("58B7FF", 0.15))):
        y = 1.76 - i * 0.255
        out += [box((-0.67, y, 0.105), (0.10, 0.085, 0.015), 0.012, 1, c), box((-0.46 + w, y, 0.105), (w, 0.07, 0.015), 0.012, 1, "FFFFFF" if i else "FFE89A")]
    out.append(text("TOP", 0.2, "1B2C5C", "1B2C5C")[0].move((0, 2.08, 0.115)))
    return on_ground(out, 1.05, -4.42, 12)


def crystal(h, r):
    p = lathe([(r * 0.75, 0), (r, h * 0.55), (r * 0.98, h * 0.6), (0.03, h)], 6, cap0=False)
    q = Part(p.v[p.f].reshape(-1, 3), np.arange(len(p.f) * 3).reshape(-1, 3))  # flat facets
    q.c[:, :3] = mix(grad3(ss(0, h, q.v[:, 1]), "1C86E8", "35C8FF", "B8F4FF"), H("FFFFFF"), 0.35 * np.clip(q.n @ np.array([0.5, 0.6, 0.6]), 0, 1))
    return [q, ink(p, 0.04)]


def build_gems():
    out = []
    for x, z, h, r, lean in ((0, 0, 1.05, 0.26, 0), (0.42, 0.10, 0.66, 0.19, -16), (-0.40, 0.06, 0.56, 0.18, 18)):
        out += [p.move((x, -0.03, z), rot("Z", lean)) for p in crystal(h, r)]
    return on_ground(out, 1.35, 4.25)


def bush(x, z, s, t):
    b = [box((0, 0.20, 0), (0.34, 0.20, 0.28), 0.08, 2), box((0.08, 0.51, 0.02), (0.20, 0.11, 0.18), 0.07, 2), box((-0.48, 0.14, 0.04), (0.14, 0.14, 0.17), 0.06, 1)]
    for p in b:
        p.c[:, :3] = grad3(0.6 * (p.n[:, 1] * 0.5 + 0.5) + 0.7 * p.v[:, 1], "23894B", "3DB85A", "8CEB72")
    return on_ground(inked(b, 0.04), x, z, t, s)


def rock(x, z, s, t):
    return on_ground(inked([box((0, 0.17, 0), (0.30, 0.17, 0.24), 0.07, 2, shades("AEB7CC")), box((0.41, 0.10, 0.05), (0.11, 0.10, 0.13), 0.05, 1, shades("9AA4BC"))], 0.04), x, z, t, s)


def flower(x, z, c, t):
    a, b = 0.06, 0.16
    plus = np.array([(b, -a), (b, a), (a, a), (a, b), (-a, b), (-a, a), (-b, a), (-b, -a), (-a, -a), (-a, -b), (a, -b), (a, -a)])
    head = slab(plus, [(0, 0.20), (0, 0.245)], (0.4,), col=shades(c))
    stem = slab(sq(0.025, 0.01, 1), [(0, 0), (0, 0.20)], cap0=False, cap1=False, col="2F9A4A")
    return on_ground([stem, head, slab(sq(0.04, 0.01, 1), [(0, 0.24), (0, 0.285)], cap0=False, col="FFC93C")], x, z, t, 1.25)


def build_island():
    hull = [slab(sq(HALF, CORNER, 5, 4), [(0, -0.44), (0, -0.10), (0.10, 0)], cap0=False, cap1=False)]
    hull += [slab(sq(h, r, 4), [(0.12, y1), (0, y1 + 0.14), (0, y0)], cap1=False) for h, r, y0, y1, _ in EARTH]
    extra = build_path() + build_spawn() + build_eggs() + build_board() + build_chest() + build_gems()
    for a in ((-2.55, -4.45, 1.0, 10), (-4.5, -1.9, 0.9, 95), (-2.35, 4.45, 0.85, -12)):
        extra += bush(*a)
    for a in ((2.75, -4.5, 0.8, 20), (-4.5, 2.1, 0.85, 80), (4.5, -2.75, 0.7, 40)):
        extra += rock(*a)
    for i, (x, z, c) in enumerate(((2.2, 4.6, "FF8FC0"), (4.65, 1.2, "FFFFFF"), (-2.62, -3.4, "FFFFFF"), (-2.75, 2.95, "FFE066"), (-4.6, -0.6, "FF8FC0"), (2.6, -3.3, "FFE066"), (-0.75, -4.6, "FF8FC0"))):
        extra += flower(x, z, c, i * 25)
    return build_ground(), build_earth(), extra, [ink(h, 0.055) for h in hull]


# ---------------------------------------------------------------- trees: stacked chunky boxes on a square trunk
def build_tree(trunk_h, w, boxes, col, r=0.2, fruit=()):
    bark = painted("6E4028", "A86B40", "C98A55", 0.3)
    out = [box((0, trunk_h / 2, 0), (w, trunk_h / 2, w), 0.07, 2, bark)]
    for a, q in ((0, 0.24), (90, 0.17), (180, 0.20), (270, 0.26)):  # roots
        out.append(box((w + 0.09, q, 0), (0.09, q, w * 0.62), 0.05, 1, bark).move((0, 0, 0), rot("Y", a)))
    lo, hi = min(c[1] - h[1] for c, h in boxes), max(c[1] + h[1] for c, h in boxes)
    for c, h in boxes:
        p = box((c[0], c[1] - 0.02, c[2]), h, min(r, min(h) * 0.6), 2)  # sunk a hair, or the seam shows dots
        own = (p.v[:, 1] - c[1] + h[1]) / (2 * h[1])
        p.c[:, :3] = grad3(0.42 * (p.n[:, 1] * 0.5 + 0.5) + 0.33 * (p.v[:, 1] - lo) / (hi - lo) + 0.30 * own, *col)
        out.append(p)
    out += [box(p, (0.13, 0.13, 0.13), 0.06, 1, shades("FF4B55")) for p in fruit]
    return inked(out) + [skirt(sq(w, 0.05, 1), INK_T)]


def build_trees():
    return {
        "Tree1": build_tree(1.3, 0.26, [((0, 1.72, 0), (1.12, 0.42, 1.12)), ((0, 2.52, 0), (0.86, 0.38, 0.86)), ((0, 3.20, 0), (0.54, 0.30, 0.54))], ("1F8E50", "3FC267", "A5F285"),
                            fruit=[(1.25, 1.62, 0.45), (0.35, 1.55, 1.25), (0.99, 2.45, -0.3), (-0.4, 2.5, 0.99)]),
        "Tree2": build_tree(0.95, 0.25, [((0, 1.27, 0), (1.10, 0.32, 1.10)), ((0, 1.89, 0), (0.88, 0.30, 0.88)), ((0, 2.48, 0), (0.65, 0.29, 0.65)), ((0, 3.04, 0), (0.42, 0.27, 0.42)), ((0, 3.49, 0), (0.20, 0.18, 0.20))], ("12806A", "2BB98A", "8FF0B4"), 0.14),
        "Tree3": build_tree(1.45, 0.27, [((0, 2.18, 0), (0.92, 0.73, 0.92)), ((1.24, 1.95, 0.15), (0.32, 0.34, 0.42)), ((-0.15, 2.0, 1.20), (0.44, 0.38, 0.28)), ((-0.1, 3.14, -0.05), (0.58, 0.23, 0.58))], ("2F9E4A", "62CE58", "C2F58A")),
    }


# ---------------------------------------------------------------- the boss: a boxy king on a square arena pad
def build_bosspad():
    h = 1.42
    base = slab(sq(h, 0.16, 3, 4), [(0, 0), (0, 0.13), (0.04, 0.17)], (0.5,), cap0=False, col=NAVY)
    rim = ring_of(h - 0.07, 0.12, 0.17, 0.16, 0.25, GOLD, "Gold")
    mid = slab(sq(h - 0.26, 0.05, 3, 4), [(0, 0.16), (0, 0.20), (0.02, 0.22)], (0.66, 0.64, 0.4), cap0=False, col="E5484F")
    mid.c[np.abs(mid.v[:, [0, 2]]).max(1) < 0.74, :3] = H("B92F47")
    out = [base, rim, mid, ink(base), skirt(sq(h, 0.16, 3), INK_T)]
    q = h - 0.155
    for x, z in ((-q, -q), (-q, q), (q, -q), (q, q)):
        out += inked([box((x, 0.41, z), (0.13, 0.16, 0.13), 0.04, 1, NAVY)], 0.04) + [box((x, 0.66, z), (0.09, 0.09, 0.09), 0.03, 1, "FF7A3D", "Neon")]
    return out


def build_boss():
    """Feet on 0. The right arm with the hammer is its own node (pivot in the shoulder), so the site can swing it."""
    red, dark, skin = shades("E33B47"), shades("4A2347"), shades("F2545B")
    b = [box((s * 0.36, 0.24, 0), (0.30, 0.24, 0.34), 0.07, 2, dark) for s in (-1, 1)]
    b += [box((0, 0.58, 0), (0.78, 0.10, 0.42), 0.05, 1, GOLD, "Gold"), box((0, 1.10, 0), (0.80, 0.42, 0.44), 0.09, 2, red), box((0, 2.01, 0.04), (0.62, 0.49, 0.52), 0.12, 2, skin)]
    b += [box((-1.03, 1.02, 0.04), (0.23, 0.46, 0.27), 0.08, 2, skin), box((-1.03, 1.60, 0.04), (0.29, 0.12, 0.33), 0.05, 1, GOLD, "Gold")]
    crown = [box((0, 2.59, 0.04), (0.50, 0.09, 0.42), 0.04, 1, GOLD, "Gold")]
    crown += [box((x * 0.40, 2.68 + h, 0.04 + z * 0.32), (0.10, h, 0.10), 0.04, 1, GOLD, "Gold") for x in (-1, 0, 1) for z in (-1, 1) for h in (0.13 if x else 0.17,)]
    out = inked(b) + inked(crown, 0.04)
    f = 0.56  # front of the face
    for s in (-1, 1):
        out.append(box((s * 0.27, 2.09, f + 0.01), (0.17, 0.15, 0.03), 0.03, 1, "FFFFFF"))
        out.append(box((s * 0.23, 2.05, f + 0.045), (0.08, 0.10, 0.012), 0.012, 1, "1B1626"))
        out.append(box((s * 0.25, 2.27, f + 0.03), (0.23, 0.055, 0.05), 0.03, 1, "2B1024", m=rot("Z", s * 17)))
    out.append(box((0, 1.74, f + 0.01), (0.33, 0.13, 0.025), 0.02, 1, "3A0A22"))
    out += [box((x, 1.82, f + 0.04), (0.055, 0.045, 0.012), 0.012, 1, "FFFFFF") for x in (-0.21, -0.07, 0.07, 0.21)]
    out += [box((x, 1.665, f + 0.04), (0.055, 0.04, 0.012), 0.012, 1, "FFFFFF") for x in (-0.14, 0.14)]
    out.append(box((0, 2.59, 0.47), (0.09, 0.06, 0.02), 0.02, 1, "35C8FF"))  # crown gem
    out.append(box((0, 0.58, 0.43), (0.15, 0.08, 0.025), 0.02, 1, "FFF3B8"))  # buckle
    out.append(box((0, 1.14, 0.45), (0.42, 0.24, 0.02), 0.02, 1, "B92F47"))
    a = [box((0.24, -0.02, 0.30), (0.23, 0.23, 0.52), 0.08, 2, skin), box((0.24, 0, -0.26), (0.27, 0.27, 0.04), 0.03, 1, GOLD, "Gold")]
    a += [box((0.24, 0.50, 0.58), (0.07, 0.29, 0.07), 0.03, 1, shades("A86B40")), box((0.24, 1.06, 0.58), (0.30, 0.27, 0.48), 0.07, 2, shades("6F7AA6"))]
    a += [box((0.24, 1.06, 0.58 + s * 0.52), (0.33, 0.30, 0.04), 0.03, 1, shades("D3DAEE")) for s in (-1, 1)]
    return out, inked(a)


def build_bar():
    """The boss's health bar"""
    p = [box((0, 0, -0.03), (0.95, 0.17, 0.02), 0.02, 1, None, "Ink"), box((0, 0, 0), (0.88, 0.10, 0.012), 0.01, 1, "4A1424", "Neon"), box((-0.24, 0, 0.025), (0.64, 0.10, 0.012), 0.01, 1, "FF3B45", "Neon"), box((-0.24, 0.05, 0.045), (0.61, 0.025, 0.005), 0.004, 1, "FF8C8F", "Neon")]
    return p + [t.move((0, 0.44, 0)) for t in text("BOSS", 0.36, "FF5A3C", "FFD23F", 0.06)]


# ---------------------------------------------------------------- jump blocks
def build_pad(c, h=0.64, hx=0.64):
    top = box((0, 0.02, 0), (hx, 0.15, h), 0.05, 2, shades(c, 0.78, 1.1))
    low = box((0, -0.25, 0), (hx - 0.10, 0.12, h - 0.10), 0.05, 1, shades(c, 0.45, 0.62))
    return inked([top, low]) + [slab(sq(hx - 0.13, 0.05, 2, 1, h - 0.13), [(0, 0.16), (0, 0.18), (0.015, 0.19)], (0.6,), cap0=False, col=shades(c, 1.0, 1.22))]


def build_kill():
    return build_pad("37C871", 0.64, 0.86) + inked([box((0.46, 0.39, 0), (0.24, 0.20, 0.50), 0.05, 1, painted("D9102A", "FF2436", "FF7A6B", 0.5), "Neon")])


def build_checkpoint():
    out = build_pad("8E5BFF", 0.80, 0.80) + [ring_of(0.62, 0.05, 0.10, 0.185, 0.22, "7CFFB0", "Neon")]
    flag = [box((0.36, 0.99, -0.36), (0.05, 0.80, 0.05), 0.02, 1, WHITE), box((0.36, 1.87, -0.36), (0.09, 0.08, 0.09), 0.03, 1, GOLD, "Gold")]
    flag += [box((0.14 - i * 0.34, 1.46, -0.36 + z), (0.17, 0.26, 0.04), 0.02, 1, shades(c)) for i, (z, c) in enumerate(((0, "2FD468"), (0.03, "49E27E"), (0, "2FD468")))]
    return out + inked(flag, 0.04)


# ---------------------------------------------------------------- pet, lamp, clouds
def build_pet():
    """A boxy cat, feet on 0, looks to +z"""
    fur = shades("9A63FF", 0.74, 1.15)
    b = [box((0, 0.32, -0.16), (0.25, 0.19, 0.30), 0.08, 2, fur), box((0, 0.58, 0.36), (0.36, 0.30, 0.22), 0.10, 2, fur)]
    b += [box((x * 0.15, 0.065, -0.16 + z * 0.19), (0.08, 0.065, 0.08), 0.03, 1, WHITE) for x in (-1, 1) for z in (-1, 1)]
    b += [box((x * 0.24, 0.96, 0.36), (0.10, 0.08, 0.07), 0.04, 1, fur) for x in (-1, 1)]
    b += [box((0, 0.63, -0.36), (0.07, 0.12, 0.07), 0.03, 1, fur), box((0, 0.82, -0.36), (0.08, 0.07, 0.08), 0.03, 1, WHITE)]
    out = inked(b, 0.04)
    f = 0.58
    for x in (-1, 1):
        out += [box((x * 0.17, 0.62, f + 0.005), (0.075, 0.10, 0.015), 0.014, 1, "1B1626"), box((x * 0.17 + 0.025, 0.66, f + 0.024), (0.028, 0.032, 0.006), 0.005, 1, "FFFFFF")]
        out += [box((x * 0.27, 0.48, f + 0.003), (0.05, 0.03, 0.01), 0.009, 1, "FF9AC8"), box((x * 0.24, 0.95, 0.432), (0.055, 0.045, 0.006), 0.005, 1, "FFB3D6")]
    return out + [box((0, 0.46, f + 0.01), (0.12, 0.07, 0.02), 0.018, 1, "FFFFFF"), box((0, 0.50, f + 0.035), (0.035, 0.022, 0.01), 0.009, 1, "FF6FA8")]


def build_lamp():
    d = shades("2B2F52", 0.8, 1.3)
    b = [box((0, 0.08, 0), (0.20, 0.08, 0.20), 0.04, 1, d), box((0, 0.56, 0), (0.065, 0.40, 0.065), 0.02, 1, d), box((0, 1.00, 0), (0.18, 0.04, 0.18), 0.03, 1, GOLD, "Gold"), box((0, 1.50, 0), (0.24, 0.05, 0.24), 0.03, 1, d), box((0, 1.59, 0), (0.11, 0.04, 0.11), 0.03, 1, GOLD, "Gold")]
    return inked(b, 0.04) + [skirt(sq(0.19, 0.03, 1), 0.04)]


def build_cloud(boxes):
    def rounded_box(c, h, r=0.16):
        c, h = np.array(c), np.array(h) - r
        return lambda p: norm(np.maximum(np.abs(p - c) - h, 0)) + np.minimum((np.abs(p - c) - h).max(-1), 0) - r
    f = union([rounded_box(c, h) for c, h in boxes], 0.06)
    return [soft(f, (-1.95, -0.95, -1.2), (1.95, 1.05, 1.2), 0.17, lambda v, n: mix(H("B4D2FA"), H("F8FBFF"), ss(-0.8, 0.3, 0.75 * n[:, 1] + 0.25 * v[:, 1])), "Cloud")]


def on_ground(parts, x, z, turn=0, s=1.0):
    return [p.move((x, 0, z), rot("Y", turn) * s) for p in parts]


def dish(r=0.13):
    """a loose gold coin"""
    return lathe([(r * 0.85, -0.02), (r, 0.004), (r * 0.82, 0.022)], 11, mat="Gold", col=lambda v, n: mix(H("F2A51E"), H("FFD95A"), ss(0.6, 0.9, np.hypot(v[:, 0], v[:, 2]) / r)))


def build_chest():
    wood = painted("7E4426", "B96C38", "E0954F", 0.4)
    gold = painted("D98A17", "FFC53D", "FFE487", 0.5)
    hx, hy, hz = 0.52, 0.27, 0.35
    solid = []
    solid.append(rbox((hx, hy, hz), 0.09, 2, col=wood).move((0, hy, 0)))
    straps = [rbox((0.075, hy + 0.02, hz + 0.03), 0.05, 1, col=gold, mat="Gold").move((s * 0.33, hy, 0)) for s in (-1, 1)]
    # lid: a half barrel, turned open on its back edge
    a = np.linspace(0, np.pi, 24)
    D = np.stack([-np.cos(a) * hz, np.sin(a) * hz * 0.82], 1)  # (z, y), flat side down
    o = rounded(D, 26, 0.03)

    def barrel(x0, x1, grow, bev, col, mat):
        n = onormal(o)
        c = o.mean(0)
        rs = []
        for x, i in ((x0, bev), (x0 + bev * 0.7, 0), (x1 - bev * 0.7, 0), (x1, bev)):
            q = o + n * (grow - i)
            rs.append(np.stack([np.full(len(q), x), q[:, 1], q[:, 0]], 1))
        return loft(rs, col=col, mat=mat)
    lid = [barrel(-hx, hx, 0, 0.07, wood, "Paint")] + [barrel(s * 0.33 - 0.075, s * 0.33 + 0.075, 0.028, 0.035, gold, "Gold") for s in (-1, 1)]
    inside = slab(rounded([(-hx + 0.1, -hz + 0.09), (hx - 0.1, -hz + 0.09), (hx - 0.1, hz - 0.09), (-hx + 0.1, hz - 0.09)], 24, 0.03), [(0, 0.03), (0.0, -0.035)], cap0=False, col="4A2230")
    lid.append(inside)
    inks = [ink(p, 0.04) for p in solid + lid[:1]] + [ink(p, 0.03) for p in straps + lid[1:3]]
    li = [inks[1]] + inks[4:6]
    m = rot("X", -112)
    for p in lid + li:
        p.move((0, 0.0, hz), None).move((0, 2 * hy + 0.02, -hz + 0.02), m)
    # gold heap with loose coins
    heap = soft(union([ell((0, 0.50, 0), (0.44, 0.20, 0.27)), ell((-0.15, 0.56, 0.02), (0.2, 0.16, 0.18)), ell((0.18, 0.54, -0.03), (0.2, 0.15, 0.17))], 0.1), (-0.5, 0.25, -0.35), (0.5, 0.8, 0.35), 0.10, painted("D88A14", "FFBE32", "FFE27A", 0.7), "Gold")
    heap.keep(~(heap.v[heap.f][:, :, 1] < 0.5).all(1))
    coins = []
    r = np.random.default_rng(3)
    for x, y, z in ((-0.30, 0.64, 0.12), (-0.05, 0.71, 0.10), (0.20, 0.69, 0.12), (0.36, 0.60, 0.05), (-0.18, 0.73, -0.06), (0.10, 0.70, -0.1), (0.05, 0.62, 0.24)):
        coins.append(dish().move((x, y, z), rot("X", r.uniform(5, 45)) @ rot("Z", r.uniform(-35, 35))))
    for x, z, t in ((0.28, 0.58, 0), (-0.2, 0.62, 0)):
        coins.append(dish().move((x, 0.028, z)))
    loose = [skirt(disc(0.13, 14), 0.02).move((x, 0, z)) for x, z in ((0.28, 0.58), (-0.2, 0.62))]
    # lock
    lock = slab(rounded([(-0.1, 0.12), (0.1, 0.12), (0.1, -0.06), (0, -0.15), (-0.1, -0.06)], 24, 0.02), [(0.0, -0.05), (0, 0.03), (0.025, 0.05)], plane="xy", mat="Gold", col=gold).move((0, 0.40, hz))
    hole = ball((0, 0.41, hz + 0.052), (0.032, 0.04, 0.012), 10, 6, col="3A2028")
    parts = solid + straps + lid + [heap] + coins + [lock, hole] + inks + [ink(lock, 0.03), skirt(rounded([(-hx, -hz), (hx, -hz), (hx, hz), (-hx, hz)], 32, 0.04), 0.04)] + [ink(c, 0.018) for c in coins[:-2]] + loose
    return on_ground(parts, -1.25, 4.15, 12, 0.9)


def build_coin():
    r, h = 0.34, 0.07
    gold = lambda v, n: np.where((np.hypot(v[:, 0], v[:, 1]) > 0.262)[:, None], grad3(0.5 + 0.35 * v[:, 1] / r + 0.25 * np.abs(n[:, 2]), "E08A12", "FFC02E", "FFE070"), grad3(0.5 + 0.5 * v[:, 1] / r, "D97F10", "F0A01E", "F8B434"))
    a = np.linspace(0, 2 * np.pi, 28, endpoint=False)
    o = np.stack([np.cos(a), np.sin(a)], 1)
    half = [(0.240, 0.028), (0.262, h - 0.012), (0.28, h), (0.318, h), (r, h - 0.03)]
    prof = [(q, -z) for q, z in half] + [(q, z) for q, z in half[::-1]]
    c = loft([np.stack([o[:, 0] * q, o[:, 1] * q, np.full(28, z)], 1) for q, z in prof], mat="Gold", col=gold)
    hull = lathe([(r - 0.05, -h), (r, -h + 0.03), (r, h - 0.03), (r - 0.05, h)], 28).move((0, 0, 0), rot("X", 90))
    out = [c, ink(hull, 0.045)]
    s0 = star(0.215, 0.52, 40, 0.03)
    for sgn in (1, -1):
        s = slab(s0, [(0, 0.02), (0, 0.055), (0.012, 0.07)], cap0=False, plane="xy", mat="Gold", col=painted("FFCB45", "FFE27A", "FFF3B8", 0.3))
        out.append(s if sgn > 0 else s.move((0, 0, 0), rot("Y", 180)))
    return out


# ---------------------------------------------------------------- ambient occlusion into the vertex colours
i_ = np.arange(110) + 0.5
DIRS = np.stack([np.sqrt(1 - (1 - 2 * i_ / 110) ** 2) * np.cos(i_ * 2.39996), 1 - 2 * i_ / 110, np.sqrt(1 - (1 - 2 * i_ / 110) ** 2) * np.sin(i_ * 2.39996)], 1)


def bake(parts, dist, strength, others=(), floor=None, tint=(0.42, 0.34, 0.55), smooth=2):
    solid = [p for p in parts if p.mat in ("Paint", "Gold", "Cloud")] + list(others)
    v, f, b = [], [], 0
    for p in solid:
        v.append(p.v)
        f.append(p.f + b)
        b += len(p.v)
    if floor is not None:
        v.append(np.array([(-9, floor, -9), (9, floor, -9), (9, floor, 9), (-9, floor, 9)], float))
        f.append(np.array([(0, 1, 2), (0, 2, 3)]) + b)
    tree = BVHTree.FromPolygons(np.vstack(v).tolist(), np.vstack(f).tolist())
    for p in parts:
        if p.mat not in ("Paint", "Gold", "Cloud"):
            continue
        ao = np.ones(len(p.v))
        for i, (q, n) in enumerate(zip(p.v, p.n)):
            w = DIRS @ n
            hit = tot = 0.0
            o = Vector(q + n * 0.012)
            for j in np.nonzero(w > 0.05)[0]:
                tot += w[j]
                d = tree.ray_cast(o, Vector(DIRS[j]), dist)[3]
                if d is not None:
                    hit += w[j] * (1 - (d / dist) ** 1.5)
            ao[i] = 1 - hit / tot
        for _ in range(smooth):  # settle single dark points
            s, c = np.zeros(len(ao)), np.zeros(len(ao))
            for x, y in ((0, 1), (1, 2), (2, 0)):
                np.add.at(s, p.f[:, x], ao[p.f[:, y]])
                np.add.at(s, p.f[:, y], ao[p.f[:, x]])
                np.add.at(c, p.f[:, x], 1)
                np.add.at(c, p.f[:, y], 1)
            ao = 0.5 * ao + 0.5 * s / np.maximum(c, 1)
        k = np.clip((1 - ao) * strength, 0, 0.85)[:, None]
        p.c[:, :3] *= 1 - k + k * np.array(tint)


# ---------------------------------------------------------------- GLB
MATS = {
    "Paint": {"pbrMetallicRoughness": {"metallicFactor": 0, "roughnessFactor": 0.6}},
    "Gold": {"pbrMetallicRoughness": {"metallicFactor": 0, "roughnessFactor": 0.32}, "emissiveFactor": [0.16, 0.075, 0.0]},
    "Neon": {"pbrMetallicRoughness": {"metallicFactor": 0, "roughnessFactor": 1}, "extensions": {"KHR_materials_unlit": {}}},
    "Glow": {"pbrMetallicRoughness": {"metallicFactor": 0, "roughnessFactor": 1}, "alphaMode": "BLEND", "doubleSided": True, "extensions": {"KHR_materials_unlit": {}}},
    "Ink": {"pbrMetallicRoughness": {"baseColorFactor": [*lin(np.array([18, 14, 24]) / 255).tolist(), 1], "metallicFactor": 0, "roughnessFactor": 1}, "extensions": {"KHR_materials_unlit": {}}},
    "Bulb": {"pbrMetallicRoughness": {"baseColorFactor": [*lin(H("FFD9A0")).tolist(), 1], "metallicFactor": 0, "roughnessFactor": 0.5}, "emissiveFactor": lin(H("FFB347")).tolist(), "extensions": {"KHR_materials_emissive_strength": {"emissiveStrength": 2.2}}},
    "Cloud": {"pbrMetallicRoughness": {"metallicFactor": 0, "roughnessFactor": 1}},
}


def write_glb(nodes, children, path):
    names = list(MATS)  # the scene itself stays unnamed: three's getObjectByName("Island") would find it before the node
    blob, views, acc, meshes, gn = bytearray(), [], [], [], []

    def put(arr, target, typ, ct, normalized=False, stride=None, minmax=False):
        while len(blob) % 4:
            blob.append(0)
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": arr.nbytes, "target": target, **({"byteStride": stride} if stride else {})})
        blob.extend(arr.tobytes())
        a = {"bufferView": len(views) - 1, "componentType": ct, "count": len(arr) if typ != "SCALAR" else arr.size, "type": typ}
        if normalized:
            a["normalized"] = True
        if minmax:
            a["min"], a["max"] = arr.min(0).tolist(), arr.max(0).tolist()
        acc.append(a)
        return len(acc) - 1

    def mesh(name, parts):
        prims = []
        for m in names:
            ps = [p for p in parts if p.mat == m]
            if not ps:
                continue
            f, b = [], 0
            for p in ps:
                f.append(p.f + b)
                b += len(p.v)
            f = np.vstack(f)
            at = {"POSITION": put(np.vstack([p.v for p in ps]).astype("<f4"), 34962, "VEC3", 5126, minmax=True)}
            if m != "Ink":
                n = np.zeros((b, 4), "i1")
                n[:, :3] = np.round(np.clip(np.vstack([p.n for p in ps]), -1, 1) * 127)
                at["NORMAL"] = put(n, 34962, "VEC3", 5120, True, 4)
                if m != "Bulb":
                    c = np.vstack([p.c for p in ps])
                    c = np.concatenate([lin(c[:, :3]), c[:, 3:]], 1)
                    at["COLOR_0"] = put(np.round(np.clip(c, 0, 1) * 255).astype("u1"), 34962, "VEC4", 5121, True)
            prims.append({"attributes": at, "indices": put(f.astype("<u2" if b < 65535 else "<u4").ravel(), 34963, "SCALAR", 5123 if b < 65535 else 5125), "material": names.index(m)})
        meshes.append({"name": name, "primitives": prims})
        return len(meshes) - 1
    roots = []
    for name, parts in nodes.items():
        gn.append({"name": name, "mesh": mesh(name, parts)})
        me = gn[-1]
        roots.append(len(gn) - 1)
        for cn, (cp, pos) in children.get(name, {}).items():
            gn.append({"name": cn, "mesh": mesh(cn, cp), "translation": list(pos)})
            me["children"] = [len(gn) - 1]
    while len(blob) % 4:
        blob.append(0)
    js = {"asset": {"version": "2.0", "generator": "build_island.py"}, "scene": 0, "scenes": [{"nodes": roots}], "nodes": gn, "meshes": meshes,
          "materials": [{"name": k, **v} for k, v in MATS.items()], "accessors": acc, "bufferViews": views, "buffers": [{"byteLength": len(blob)}],
          "extensionsUsed": ["KHR_mesh_quantization", "KHR_materials_unlit", "KHR_materials_emissive_strength"], "extensionsRequired": ["KHR_mesh_quantization"]}
    j = json.dumps(js, separators=(",", ":")).encode()
    j += b" " * (-len(j) % 4)
    with open(path, "wb") as fh:
        fh.write(struct.pack("<4sII", b"glTF", 2, 28 + len(j) + len(blob)) + struct.pack("<I4s", len(j), b"JSON") + j + struct.pack("<I4s", len(blob), b"BIN\0") + blob)


# ---------------------------------------------------------------- build + check
def placed(n, name, pos):
    return [Part(p.v + np.array(pos), p.f, p.mat, n=p.n) for p in n[name] if p.mat in ("Paint", "Gold")]


def build():
    n = build_trees()
    n["BossPad"] = build_bosspad()
    n["Boss"], arm = build_boss()
    n["BossBar"] = build_bar()
    n["Coin"] = build_coin()
    n["Pad1"], n["Pad2"], n["Pad3"], n["Pad4"] = build_pad("2F9BFF"), build_pad("FFC928"), build_kill(), build_checkpoint()
    n["Lamp"] = build_lamp()
    n["Pet"] = build_pet()
    n["Plus1"] = text("+1", 0.62, "FFB300", "FFF27A")
    n["EggSign1"] = text("x2", 0.46, "FFB300", "FFF27A")
    n["EggSign2"] = text("x10", 0.54, "FF4FA0", "FFC1E2")
    n["Cloud1"] = build_cloud([((-1.05, -0.25, 0), (0.55, 0.30, 0.50)), ((-0.15, 0.0, 0.0), (0.72, 0.56, 0.66)), ((0.95, -0.18, 0.05), (0.62, 0.38, 0.54))])
    n["Cloud2"] = build_cloud([((-0.95, -0.24, 0.05), (0.66, 0.32, 0.52)), ((0.30, -0.02, 0.0), (0.74, 0.54, 0.66)), ((1.25, -0.32, 0.0), (0.44, 0.24, 0.46))])

    scenery = sum([placed(n, t, p) for t, p in TREES.items()], []) + placed(n, "BossPad", (RING_C[0], 0, RING_C[1]))
    ground, earth, extra, hull = build_island()
    for name, parts in n.items():
        if name.startswith("Tree"):
            bake(parts, 1.0, 0.8, floor=0)
        elif name.startswith("Cloud"):
            bake(parts, 0.7, 0.4, tint=(0.62, 0.74, 0.95))
        elif name == "BossPad":
            bake(parts, 1.0, 0.7, placed(n, "Boss", (0, BOSS_Y, 0)), 0)
        elif name == "Boss":
            bake(parts, 0.7, 0.75)
            bake(arm, 0.7, 0.75)
        elif any(p.mat == "Paint" for p in parts):  # floating text has no shade
            bake(parts, 0.45, 0.8)
    solid = [p for p in extra if p.mat in ("Paint", "Gold")]
    bake(ground, 1.6, 0.95, scenery + solid, tint=(0.24, 0.50, 0.42))
    bake(earth, 0.9, 0.9, ground, tint=(0.45, 0.32, 0.42))
    bake(extra, 0.8, 0.9, scenery + ground)
    n = {"Island": ground + earth + extra + hull, **n}
    print("TRIS", {k: sum(len(p.f) for p in v) for k, v in dict(ground=ground, earth=earth, path=build_path(), spawn=build_spawn(), eggs=build_eggs(), board=build_board(), chest=build_chest(), gems=build_gems()).items()})
    write_glb(n, {"Lamp": {"LampBulb": ([box((0, 0, 0), (0.15, 0.20, 0.15), 0.03, 1, mat="Bulb")], (0, 1.245, 0))}, "Boss": {"BossArm": (arm, (0.80, 1.28, 0.04))}}, OUT)


def read_glb(path):
    b = open(path, "rb").read()
    jl = struct.unpack("<I", b[12:16])[0]
    js, body = json.loads(b[20:20 + jl]), b[28 + jl:]

    def get(i):
        a = js["accessors"][i]
        vw = js["bufferViews"][a["bufferView"]]
        dt = {5126: "<f4", 5120: "i1", 5121: "u1", 5123: "<u2", 5125: "<u4"}[a["componentType"]]
        raw = np.frombuffer(body, dt, vw["byteLength"] // np.dtype(dt).itemsize, vw["byteOffset"])
        return raw.reshape(a["count"], -1)
    return js, get, len(b)


def check():
    js, get, size = read_glb(OUT)
    total, bounds = 0, {}
    mat = lambda p: js["materials"][p["material"]]["name"]
    for nd in js["nodes"]:
        ps = js["meshes"][nd["mesh"]]["primitives"]
        solid = np.vstack([get(p["attributes"]["POSITION"]) for p in ps if mat(p) != "Ink"]) + np.array(nd.get("translation", (0, 0, 0)))
        t = sum(js["accessors"][p["indices"]]["count"] // 3 for p in ps)
        total += t
        bounds[nd["name"]] = solid.min(0), solid.max(0)
        print(f"NODE {nd['name']:9s} {t:6d} tris  min {np.round(solid.min(0), 2).tolist()} max {np.round(solid.max(0), 2).tolist()}")
        for p in ps:  # faces must look the way their normals do
            if "NORMAL" in p["attributes"] and mat(p) != "Glow":
                pv, pn, pf = get(p["attributes"]["POSITION"]).astype(float), get(p["attributes"]["NORMAL"])[:, :3] / 127, get(p["indices"]).reshape(-1, 3)
                fn = np.cross(pv[pf[:, 1]] - pv[pf[:, 0]], pv[pf[:, 2]] - pv[pf[:, 0]])
                ar = np.linalg.norm(fn, axis=1)
                bad = ((fn * pn[pf].mean(1)).sum(1) < -0.1 * ar) & (ar > 1e-5)
                assert bad.mean() < 0.004, (nd["name"], mat(p), int(bad.sum()))
    print(f"TOTAL {total} tris, {size / 1000:.0f} KB")
    want = {"Island", "Tree1", "Tree2", "Tree3", "BossPad", "Boss", "BossArm", "BossBar", "Coin", "Pad1", "Pad2", "Pad3", "Pad4", "Lamp", "LampBulb", "Pet", "Plus1", "EggSign1", "EggSign2", "Cloud1", "Cloud2"}
    assert {x["name"] for x in js["nodes"]} == want
    assert total < 90000 and size < 1_200_000, (total, size)
    v = np.vstack([get(p["attributes"]["POSITION"]) for p in js["meshes"][0]["primitives"]])
    assert v[:, 1].min() >= -4.05, v[:, 1].min()
    above = v[v[:, 1] > PATH_Y + 0.02]
    r = np.hypot(above[:, 0] - RING_C[0], above[:, 2] - RING_C[1])
    assert not ((r > RING_IN) & (r < RING_OUT)).any(), above[(r > RING_IN) & (r < RING_OUT)][:5]
    for x, z in LAMPS:
        assert np.hypot(above[:, 0] - x, above[:, 2] - z).min() > 0.35, (x, z)
    # nothing that stands on the island may reach into something else, or off the edge
    boxes = {}
    for name, ps in (("spawn", build_spawn()), ("eggs", build_eggs()), ("board", build_board()), ("chest", build_chest()), ("gems", build_gems())):
        q = np.vstack([p.v for p in ps if p.mat in ("Paint", "Gold", "Neon")])
        boxes[name] = q.min(0), q.max(0)
    at = {**TREES, **{f"Pad{i + 1}": p for i, p in enumerate(PADS)}}
    boxes.update({t: (bounds[t][0] + p, bounds[t][1] + p) for t, p in at.items()})
    boxes.update({f"lamp{i}": (bounds["Lamp"][0] + [x, 0, z], bounds["Lamp"][1] + [x, 0, z]) for i, (x, z) in enumerate(LAMPS)})
    k = list(boxes)
    for i, a in enumerate(k):
        assert np.abs(np.array(boxes[a])[:, [0, 2]]).max() < HALF + 0.3 * a.startswith("Tree") or a.startswith("Pad"), (a, boxes[a])
        for b in k[i + 1:]:
            assert (boxes[a][1] < boxes[b][0]).any() or (boxes[b][1] < boxes[a][0]).any(), ("touching", a, b)
    print("CHECK ok")


# ---------------------------------------------------------------- renders: the real GLB in a clean scene, lit like the site (no shadows, same lights and tone mapping)
def render(only):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    y_up = lambda p: Vector((p[0], -p[2], p[1]))
    bpy.ops.import_scene.gltf(filepath=OUT)
    src = {o.name: o for o in sc.objects}
    for m in bpy.data.materials:
        if m.name in ("Paint", "Gold", "Cloud", "Neon", "Glow"):
            nt = m.node_tree
            unlit = m.name in ("Neon", "Glow")
            if unlit:
                nt.nodes.clear()
                bs, tr, mx, mo = [nt.nodes.new(x) for x in ("ShaderNodeEmission", "ShaderNodeBsdfTransparent", "ShaderNodeMixShader", "ShaderNodeOutputMaterial")]
                nt.links.new(tr.outputs[0], mx.inputs[1])
                nt.links.new(bs.outputs[0], mx.inputs[2])
                nt.links.new(mx.outputs[0], mo.inputs[0])
                mx.inputs[0].default_value = 1
            else:
                bs = next(x for x in nt.nodes if x.type == "BSDF_PRINCIPLED")
            at = nt.nodes.new("ShaderNodeVertexColor")
            at.layer_name = src["Island"].data.color_attributes[0].name
            nt.links.new(at.outputs["Color"], bs.inputs["Color" if unlit else "Base Color"])
            if m.name == "Glow":
                nt.links.new(at.outputs["Alpha"], mx.inputs[0])
                m.surface_render_method = "BLENDED"

    def place(name, pos, ry=0.0, s=1.0):
        o = src[name].copy()
        sc.collection.objects.link(o)
        o.rotation_mode = "XYZ"
        o.location, o.rotation_euler, o.scale = y_up(pos), (0, 0, ry), (s, s, s)
        for ch in src[name].children:
            c = ch.copy()
            sc.collection.objects.link(c)
            c.parent, c.matrix_parent_inverse = o, Matrix()
        return o
    for t, p in TREES.items():
        place(t, p)
    place("Island", (0, 0, 0))
    place("BossPad", (RING_C[0], 0, RING_C[1]))
    place("Boss", (RING_C[0], BOSS_Y, RING_C[1]), 0.65)
    walk = lambda a, y=0.0: (RING_C[0] + math.sin(a) * 2.9, y, RING_C[1] + math.cos(a) * 2.9)
    for i in range(7):
        a = i / 7 * 2 * math.pi + 0.5
        place("Coin", walk(a, 0.95), i)
    place("Pet", walk(-0.5, PATH_Y), 0.65)
    for i, p in enumerate(PADS):
        place(f"Pad{i + 1}", p)
    signs = [place("BossBar", (RING_C[0], 3.55, RING_C[1])), place("EggSign1", (EGGS[0], 2.45, EGGS[1] + EGG_DZ)), place("EggSign2", (EGGS[0], 3.1, EGGS[1] - EGG_DZ)), place("Plus1", walk(0.5, 1.9))]
    lamps = [place("Lamp", (x, 0, z)) for x, z in LAMPS]
    clouds = [place(k, (0, 0, 0), s=s) for k, s in (("Cloud1", 1), ("Cloud2", 1.25), ("Cloud1", 0.8))]
    for o in src.values():
        o.hide_render = True
    old = set(sc.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(WEB, "bacon.glb"))
    new = [o for o in sc.objects if o not in old]
    e = bpy.data.objects.new("bacon", None)
    sc.collection.objects.link(e)
    for o in new:
        if o.parent is None:
            o.parent = e
    e.scale, e.location, e.rotation_euler = (0.45,) * 3, y_up(walk(0, PATH_Y)), (0, 0, 0.65)

    w = bpy.data.worlds.new("w")
    sc.world = w
    w.use_nodes = True
    nt = w.node_tree
    nt.nodes.clear()
    N = nt.nodes.new
    geo, sep, step, light, cam, lp, out = N("ShaderNodeTexCoord"), N("ShaderNodeSeparateXYZ"), N("ShaderNodeMath"), N("ShaderNodeMix"), N("ShaderNodeMix"), N("ShaderNodeLightPath"), N("ShaderNodeOutputWorld")
    bg = N("ShaderNodeBackground")
    light.data_type = cam.data_type = "RGBA"
    step.operation = "GREATER_THAN"
    step.inputs[1].default_value = 0
    nt.links.new(geo.outputs["Generated"], sep.inputs[0])
    nt.links.new(sep.outputs["Z"], step.inputs[0])
    nt.links.new(step.outputs[0], light.inputs[0])
    sky, gnd = lin(H("E8F0FF")) * 1.1 / math.pi + 0.55 / math.pi, lin(H("3A2A1F")) * 1.1 / math.pi + 0.55 / math.pi
    light.inputs["A"].default_value, light.inputs["B"].default_value = (*gnd, 1), (*sky, 1)
    nt.links.new(lp.outputs["Is Camera Ray"], cam.inputs[0])
    nt.links.new(light.outputs["Result"], cam.inputs["A"])
    cam.inputs["B"].default_value = (*lin(H("B4DAFF")), 1)
    nt.links.new(cam.outputs["Result"], bg.inputs["Color"])
    nt.links.new(bg.outputs[0], out.inputs[0])
    for col, en, pos in (("FFF3E0", 2.6, (6, 12, 8)), ("8FB4FF", 0.9, (-8, 5, -8))):
        l = bpy.data.lights.new("sun", "SUN")
        l.color, l.energy, l.use_shadow, l.angle = lin(H(col)), en, False, 0
        o = bpy.data.objects.new("sun", l)
        o.rotation_euler = y_up(pos).to_track_quat("Z", "Y").to_euler()
        sc.collection.objects.link(o)
    sc.render.engine = "BLENDER_EEVEE"
    sc.eevee.taa_render_samples = 32
    sc.view_settings.view_transform = "Khronos PBR Neutral"
    cd = bpy.data.cameras.new("cam")
    cd.sensor_fit = "VERTICAL"
    co = bpy.data.objects.new("cam", cd)
    sc.collection.objects.link(co)
    sc.camera = co

    def shot(name, pos, look, fov=35, size=(1440, 900)):
        if only and not any(name.startswith(x) for x in only):
            return
        behind = math.atan2(pos[2], pos[0]) + math.pi
        for c, (off, y, r, i) in zip(clouds, ((-0.85, 4.5, 11, 0), (0.1, -1.5, 12.5, 1), (0.9, 2.5, 11.5, 2))):
            a = behind + off + math.sin(i * 2.1) * 0.4
            c.location = y_up((math.cos(a) * r, y + math.sin(i) * 0.2, math.sin(a) * r))
        p, l = y_up(pos), y_up(look)
        co.location, co.rotation_euler = p, (l - p).to_track_quat("-Z", "Y").to_euler()
        cd.angle_y = math.radians(fov)
        for g in signs:  # glTF import turns +z into -y: a quarter turn stands the sign up in the picture
            g.rotation_mode = "QUATERNION"
            g.rotation_quaternion = co.rotation_euler.to_quaternion() @ Matrix.Rotation(math.radians(-90), 3, "X").to_quaternion()
        sc.render.resolution_x, sc.render.resolution_y = size
        sc.render.filepath = os.path.join(RENDERS, name + ".png")
        bpy.ops.render.render(write_still=True)
    for l in lamps:
        for o in [l, *l.children]:
            o.hide_render = True  # the site shows them at night only
    A0 = math.atan2(9, 7)
    orb = lambda d: (23 * math.cos(A0 + math.radians(d)), 12, 23 * math.sin(A0 + math.radians(d)))
    shot("a_hero", (15, 11, 19), (-2.5, 0.5, 0))
    shot("b_scan", (17, 15, 21), (0, 0.5, 0))
    shot("c_orbit80", orb(80), (0, 1, 0))
    shot("d_boss", (2.6, 3.4, 6.2), (-0.6, 1.7, -0.2), 34, (1100, 900))
    shot("d_eggs", (8.6, 4.2, 4.6), (3.9, 1.2, -0.9), 32, (1100, 900))
    shot("d_pads", (13.2, 6.4, 8.4), (7.0, 1.6, -0.6), 34, (1100, 900))
    shot("d_board", (3.4, 3.2, 1.8), (1.0, 1.3, -4.3), 34, (1000, 800))
    shot("d_spawn", (7.6, 3.4, 8.4), (2.6, 0.4, 3.6), 32, (1100, 900))
    shot("d_chest", (-0.2, 2.2, 8.2), (-1.0, 0.6, 4.1), 34, (1000, 800))
    shot("d_tree3", (0.5, 3.4, 9.5), (-3.4, 1.4, 3.4), 34, (900, 900))
    shot("e_under", (13, -3.0, 16), (0, -0.5, 0), 35)
    shot("e_top", (0.01, 26, 0.02), (0, 0, 0), 30, (1000, 1000))
    shot("e_back", orb(200), (0, 0.5, 0))


if "renderonly" not in ARGS:
    build()
    check()
if "norender" not in ARGS:
    render([a for a in ARGS if a != "renderonly"])
