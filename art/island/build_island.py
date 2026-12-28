"""BloxReel hero island: models everything, bakes AO into vertex colours, writes island.glb, checks it, renders it.

blender -b --factory-startup --python-exit-code 1 --python build_island.py              build + check + renders
blender -b --factory-startup --python-exit-code 1 --python build_island.py -- norender  build + check

All coordinates are three.js ones (Y up, +Z to the viewer). The GLB is written here and not by Blender's exporter:
byte normals and an outline that is positions only are what keep it under 900 KB.
"""
import json
import math
import os
import struct
import sys

import bpy
import numpy as np
import openvdb
from mathutils import Matrix, Vector, geometry
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(HERE, "..", "..", "apps", "web", "public", "models")
OUT = os.path.join(WEB, "island.glb")
RENDERS = os.path.join(HERE, "renders")
ARGS = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []

INK_T = 0.045
RING_C, RING_IN, RING_OUT = np.array([-0.6, -0.2]), 2.2, 3.6
LAMPS = [(0, 4.3), (-4.3, 0.8), (0.4, -4.2)]
TREES = {"Tree1": (-3.9, 0, -3.9), "Tree2": (3.6, 0, -2.8), "Tree3": (-3.8, 0, 3.7)}
POND = np.array([3.6, 3.6])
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


def cap(a, b, ra, rb=None):
    a, b = np.asarray(a, float), np.asarray(b, float)
    rb = ra if rb is None else rb

    def f(p):
        t = np.clip(((p - a) @ (b - a)) / ((b - a) @ (b - a)), 0, 1)
        return norm(p - a - t[..., None] * (b - a)) - (ra + (rb - ra) * t)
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


def cut(f, g, k):
    """f without the side where g > 0"""
    return lambda p: -smin(-f(p), -g(p), k)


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


def tube(path, rad, k=12, lobes=None, **kw):
    path = np.asarray(path, float)
    tan = np.gradient(path, axis=0)
    tan /= np.linalg.norm(tan, axis=1, keepdims=True)
    a = np.linspace(0, 2 * np.pi, k, endpoint=False)
    ref = np.array([0.0, 0, 1]) if abs(tan[:, 2]).max() < 0.95 else np.array([1.0, 0, 0])
    rings = []
    for i, (p, t, r) in enumerate(zip(path, tan, rad)):
        x = np.cross(ref, t)
        x /= np.linalg.norm(x)
        y = np.cross(t, x)
        rr = r * (1 + (lobes[i] * np.cos(3 * a + 0.6) if lobes else 0))
        rings.append(p + (np.cos(a) * rr)[:, None] * x + (np.sin(a) * rr)[:, None] * y)
    return loft(rings, **kw)


def curve(pts, n):
    """Catmull-Rom through pts"""
    p = np.asarray(pts, float)
    p = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]])
    out = []
    for s in np.linspace(0, len(p) - 3 - 1e-6, n):
        i, t = int(s), s % 1
        a, b, c, d = p[i:i + 4]
        out.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3))
    return np.array(out)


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


# ---------------------------------------------------------------- the island
def R(th):
    """Outline: a lopsided soft blob, about 5.2 on the axes and 6.2 on the diagonals, never a square."""
    return 5.70 - 0.40 * np.cos(4 * th) + 0.13 * np.sin(3 * th + 0.6) + 0.11 * np.sin(5 * th - 0.4) + 0.06 * np.sin(7 * th + 2.0)


def ringdist(x, z):
    return np.hypot(x - RING_C[0], z - RING_C[1])


def path_field(x, z):
    """< 0 on the worn path: the walking ring and a short way out to the jump pads"""
    a = np.arctan2(z - RING_C[1], x - RING_C[0])
    w = 0.52 + 0.05 * np.sin(5 * a + 1) + 0.045 * np.sin(9 * a) + 0.03 * np.sin(14 * a + 2)
    d = np.abs(ringdist(x, z) - 2.9) - w
    q = np.stack([x, 0 * x, z], -1)
    return smin(d, cap((2.2, 0, -0.9), (4.75, 0, -1.2), 0.42, 0.36)(q), 0.5)


def build_ground():
    # grass lip: lobes that drip over the edge, 8 samples a lobe so the notches between them stay crisp
    nl, per = 27, 8
    w = rng.uniform(0.7, 1.35, nl)
    w *= 2 * np.pi / w.sum()
    ln = rng.uniform(0.62, 1.12, nl)
    ln[1::2] *= 0.8
    st = np.concatenate([[0], np.cumsum(w)[:-1]])
    u = np.arange(per) / per
    th = (st[:, None] + w[:, None] * u).ravel()
    lobe = np.sqrt(np.maximum(1 - (2 * u - 1) ** 2, 0))
    L = (0.40 + (ln[:, None] - 0.40) * lobe).ravel()
    B = np.tile(lobe, nl)
    prof = [(-0.42 + 0 * B, 0 * B), (-0.24 + 0 * B, -0.012 + 0 * B), (-0.14 + 0.09 * B, -0.06 + 0 * B), (-0.07 + 0.17 * B, -0.16 + 0 * B),
            (-0.05 + 0.25 * B, -0.16 - (L - 0.16) * 0.33), (-0.06 + 0.28 * B, -0.16 - (L - 0.16) * 0.66), (-0.08 + 0.24 * B, -0.16 - (L - 0.16) * 0.88),
            (-0.13 + 0.14 * B, -L), (-0.36 + 0 * B, -L * 0.97)]
    rings = [np.stack([(R(th) + o) * np.cos(th), y, (R(th) + o) * np.sin(th)], 1) for o, y in prof]
    lip = loft(rings, False, False)
    if (lip.n[len(th) * 3] * [math.cos(th[0]), 0, math.sin(th[0])]).sum() < 0:
        lip.f, lip.n = lip.f[:, ::-1], -lip.n
    lip.n[:len(th)] = [0, 1, 0]
    t = np.concatenate([np.full(len(th), x) for x in (1.0, 0.98, 0.9, 0.72, 0.55, 0.42, 0.28, 0.12, 0.0)])
    lip.c[:, :3] = grad3(t, "2FA25F", "62D26E", "A2F28E")
    crown = np.concatenate([np.full(len(th), x) for x in (0, 0.25, 0.8, 0.5, 0, 0, 0, 0, 0)])
    lip.c[:, :3] = mix(lip.c[:, :3], H("D2FFAE"), crown * 0.6)

    # flat top: points denser along the path edge and round what stands on it, joined by a constrained Delaunay
    edge = rings[0][:, [0, 2]]
    pts = [np.empty((0, 2))]
    s = 0.34
    gx, gz = np.meshgrid(np.arange(-6.5, 6.5, s), np.arange(-6.5, 6.5, s * 0.866), indexing="ij")
    gx = gx + (np.arange(gx.shape[1]) % 2) * s / 2
    g = np.stack([gx.ravel(), gz.ravel()], 1)
    loops = []
    for x0 in (RING_C[0] - 2.35, RING_C[0] - 3.45):  # inner and outer edge of the path
        for lvl in (-0.035, 0.035):  # a double line, so the colour turns over in 7 cm
            q, loop = np.array([x0, RING_C[1]]), []
            for _ in range(400):
                for _ in range(8):
                    f0 = path_field(*q)
                    gr = np.array([path_field(q[0] + 0.01, q[1]) - f0, path_field(q[0], q[1] + 0.01) - f0]) / 0.01
                    q = q - (f0 - lvl) * gr / max(gr @ gr, 0.2)
                if len(loop) > 9 and np.hypot(*(q - loop[0])) < 0.13:
                    break
                loop.append(q)
                q = q + 0.17 * np.array([-gr[1], gr[0]]) / np.hypot(*gr)
            else:
                raise RuntimeError("path edge did not close")
            loops.append(np.array(loop))
    kept = np.vstack(loops)
    ends = np.cumsum([len(x) for x in loops])
    links = [(a, a + 1 if a + 1 not in ends else a + 1 - len(x)) for x, e in zip(loops, ends) for a in range(e - len(x), e)]
    around = []
    for c, r0 in [((x, z), 0.42) for x, _, z in TREES.values()] + [(tuple(RING_C), 1.42)]:
        for k, r in enumerate((r0, r0 + 0.18, r0 + 0.4)):
            m = max(12, int(2 * np.pi * r / 0.2))
            a = np.arange(m) * 2 * np.pi / m + k * 0.1
            around.append(np.stack([c[0] + r * np.cos(a), c[1] + r * np.sin(a)], 1))
    extra = np.vstack(around)
    far = lambda p, q, d: np.array([np.hypot(*(q - x).T).min() > d for x in p])
    g = g[far(g, kept, 0.16)]
    g = g[far(g, extra, 0.15)]
    p = np.vstack([kept, extra, g])
    rad = np.hypot(*p.T)
    ok = rad < R(np.arctan2(p[:, 1], p[:, 0])) - 0.42 - 0.12
    n = len(edge)
    at = n - 1 + np.cumsum(ok)
    links = [(int(at[a]), int(at[b])) for a, b in links if ok[a] and ok[b]]
    allp = np.vstack([edge, p[ok]])
    v2, _, fc, *_ = geometry.delaunay_2d_cdt([Vector(x) for x in allp], links, [list(range(n))], 1, 1e-6)
    v2 = np.array([tuple(x) for x in v2])
    f = np.array([list(x) for x in fc])
    v = np.stack([v2[:, 0], 0 * v2[:, 0], v2[:, 1]], 1)
    fn = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])[:, 1]
    f[fn < 0] = f[fn < 0][:, ::-1]
    f = f[ringdist(*v2[f].mean(1).T) > 1.3]  # nobody sees under the boss pad
    top = Part(v, f, n=np.tile([0.0, 1, 0], (len(v), 1)))
    x, z = v2.T
    inset = R(np.arctan2(z, x)) - np.hypot(x, z)
    patch = 0.5 + 0.25 * np.sin(1.1 * x + 0.7 * z + 1) + 0.25 * np.sin(-0.8 * x + 1.5 * z + 2.2)
    grass = mix(H("74DD74"), H("92EC82"), patch)
    grass = mix(grass, H("A2F28E"), ss(1.2, 0.42, inset))
    pf = path_field(x, z)
    grass = mix(grass, H("55C566"), 0.6 * ss(0.35, 0.03, pf))
    dirt = mix(H("D9AE74"), H("EBCB92"), ss(-0.05, -0.42, pf))
    top.c[:, :3] = np.where((pf < 0)[:, None], dirt, grass)
    return top, lip


def build_earth():
    fs = []
    for n, scale, back, y, (a, b, h), off in ((13, 1.0, 0.22, -1.02, (1.15, 1.55, 0.86), 0.1), (9, 0.78, 0, -2.12, (1.0, 1.45, 0.80), 0.45), (6, 0.47, 0, -3.0, (0.85, 1.1, 0.62), 0.2)):
        for i in range(n):
            th = 2 * np.pi * (i + rng.uniform(-0.16, 0.16)) / n + off
            k = rng.uniform(0.9, 1.1)
            r = R(th) * scale - back - a * k
            fs.append(ell((r * math.cos(th), y + rng.uniform(-0.12, 0.10), r * math.sin(th)), (a * k, h * k, b * k), rot("Y", -math.degrees(th))))
    fs.append(ell((0.1, -3.3, 0.1), (1.15, 0.64, 1.15)))

    def core(p):
        r = np.interp(-p[..., 1], [0, 1.0, 1.7, 2.6, 3.5], [0.86, 0.86, 0.60, 0.36, 0.05]) * R(np.arctan2(p[..., 2], p[..., 0]))
        return np.maximum((np.hypot(p[..., 0], p[..., 2]) - r) * 0.6, -3.5 - p[..., 1])
    body = cut(union(fs + [core], 0.42), lambda p: p[..., 1] + 0.25, 0.1)

    def col(v, n):
        y = v[:, 1]
        base = grad3(ss(-3.9, -0.4, y), "9A5F48", "C98B58", "DDA66E")
        c = mix(base, H("F8D29A"), 0.6 * ss(0.15, 0.95, n[:, 1]))
        return mix(c, H("70405A"), 0.5 * ss(0.0, -0.95, n[:, 1]))
    e = soft(body, (-6.6, -4.2, -6.6), (6.6, 0, 6.6), 0.33, col)
    return e.keep(~(e.v[e.f][:, :, 1] > -0.36).all(1))


def build_pond():
    d = np.array([1, 1]) / math.sqrt(2)
    side = np.array([-d[1], d[0]])
    out = []
    # rim stones, open toward the edge
    fs = []
    for i, a in enumerate(np.linspace(38, 322, 11)):
        th = math.radians(45 + a)
        r = 0.90
        s = 0.21 + 0.05 * math.sin(i * 2.4)
        fs.append(ell((POND[0] + r * math.cos(th), 0.05, POND[1] + r * math.sin(th)), (s, s * 0.95, s * 1.22), rot("Y", -math.degrees(th))))
    for sgn in (-1, 1):  # two stones that hold the channel
        c = POND + d * 0.98 + side * sgn * 0.52
        fs.append(ell((c[0], 0.03, c[1]), (0.17, 0.15, 0.15)))
    rim = soft(union(fs, 0.05), (2.2, -0.12, 2.2), (5.2, 0.5, 5.2), 0.112, painted("8C8CA6", "BFC3D2", "F4F4F6", 0.7))
    out.append(rim.keep(~(rim.v[rim.f][:, :, 1] < -0.03).all(1)))
    # water: pond disc
    k = 36
    a = np.linspace(0, 2 * np.pi, k, endpoint=False)
    rings = [np.stack([POND[0] + r * np.cos(a), np.full(k, 0.06), POND[1] + r * np.sin(a)], 1) for r in (0.92, 0.72, 0.62, 0.48, 0.40, 0.22)]
    w = loft(rings, False, True, mat="Water")
    if w.n[0, 1] < 0:
        w.f = w.f[:, ::-1]
    w.n[:] = [0, 1, 0]
    tone = np.concatenate([np.full(k, x) for x in (0.95, 0.25, 0.1, 0.05, 0.4, 0.0)] + [[0.0]])
    w.c[:, :3] = mix(H("45BDF2"), H("E8FBFF"), tone)
    w.c[:, 3] = 0.92
    out.append(w)
    # waterfall: a strip that leaves the pond, rolls over the lip and falls
    re = float(R(np.pi / 4))
    p0 = np.hypot(*POND)
    path = curve([(p0 + 0.45, 0.075), (p0 + 0.85, 0.07), (re - 0.12, 0.05), (re + 0.17, -0.16), (re + 0.30, -0.65), (re + 0.33, -1.4), (re + 0.33, -2.2), (re + 0.33, -3.05)], 19)
    nu = 15
    U = np.linspace(-1, 1, nu)
    fall = ss(0.0, -0.7, path[:, 1])
    width = 0.36 + 0.10 * fall
    v, c = [], []
    streak = np.array([0.95, 0.35, 0.05, 0.6, 0.15, 0.0, 0.75, 0.2, 0.05, 0.55, 0.1, 0.0, 0.65, 0.3, 0.95])
    for i, (r, y) in enumerate(path):
        for j, uu in enumerate(U):
            bulge = 0.10 * (1 - uu * uu) + 0.025 * math.cos(uu * 9)
            rr, yy = r + bulge * fall[i], y + (1 - fall[i]) * 0.03 * (1 - uu * uu)
            q = d * rr + side * uu * width[i]
            v.append((q[0], yy, q[1]))
            end = -1.9 - 0.75 * (0.5 + 0.5 * math.sin(j * 2.1 + 0.7)) + 0.6 * abs(uu)
            al = 0.92 * float(ss(p0 + 0.45, p0 + 0.85, r)) * float(ss(max(end - 0.35, -3.0), end + 1.15, yy))
            crest = math.exp(-((yy + 0.12) / 0.16) ** 2) * (0.75 if i > 5 else 0)
            t = min(1, streak[j] * (0.35 + 0.65 * fall[i]) + crest + 0.35 * float(ss(-0.8, -2.4, yy)))
            c.append((*mix(H("45BDF2"), H("F2FDFF"), t), al))
    i, j = np.meshgrid(np.arange(len(path) - 1), np.arange(nu - 1), indexing="ij")
    a = (i * nu + j).ravel()
    f = np.concatenate([np.stack([a, a + nu, a + nu + 1], 1), np.stack([a, a + nu + 1, a + 1], 1)])
    s = Part(v, f, "Water")
    if s.n[0, 1] < 0:
        s.f, s.n = s.f[:, ::-1], -s.n
    s.c = np.array(c)
    out.append(s)
    # foam where it breaks over the lip
    for uu, r, y, sz in ((-1.05, re + 0.10, -0.03, 0.13), (-0.75, re + 0.24, -0.17, 0.09), (1.05, re + 0.10, -0.03, 0.12), (0.8, re + 0.22, -0.15, 0.10), (1.12, re - 0.18, 0.04, 0.08)):
        q = d * r + side * uu * 0.38
        out.append(ball((q[0], y, q[1]), sz, 9, 5, col=painted("BFE6F7", "F2FCFF", "FFFFFF")))
    return out


def on_ground(parts, x, z, turn=0, s=1.0):
    return [p.move((x, 0, z), rot("Y", turn) * s) for p in parts]


def rock(x, z, s, seed):
    r = np.random.default_rng(seed)
    fs = [ell((0, 0.10, 0), (0.30, 0.24, 0.26))] + [ell((0.2 * math.cos(a), 0.06, 0.18 * math.sin(a)), r.uniform(0.13, 0.19, 3)) for a in r.uniform(0, 6.28, 3)]
    p = soft(union(fs, 0.12), (-0.55, -0.1, -0.55), (0.55, 0.5, 0.55), 0.10, painted("8486A0", "B4B8C8", "EEF0F4", 0.7))
    p.keep(~(p.v[p.f][:, :, 1] < -0.02).all(1))
    return on_ground([p], x, z, 0, s)


def mushroom(x, z, s, turn):
    stem = lathe([(0.13, -0.02), (0.11, 0.06), (0.085, 0.16), (0.09, 0.26)], 12, col=painted("CDB79A", "F3E6CC", "FFF8E6"))
    prof = [(0.07, 0.20), (0.20, 0.19), (0.27, 0.22), (0.28, 0.27), (0.25, 0.35), (0.18, 0.42), (0.09, 0.46)]
    c = lathe(prof, 16, col=painted("A82A4E", "F0506A", "FF8C8A"))
    out = [stem, c]
    for a, r, y in ((20, 0.225, 0.375), (140, 0.225, 0.375), (260, 0.22, 0.38), (80, 0.06, 0.45), (200, 0.262, 0.29), (320, 0.262, 0.30)):
        n = np.array([math.cos(math.radians(a)) * (0.9 if y < 0.43 else 0.2), 0.75, math.sin(math.radians(a)) * (0.9 if y < 0.43 else 0.2)])
        m = np.array(Vector((0, 1, 0)).rotation_difference(Vector(n)).to_matrix())
        d = lathe([(0.052, 0.0), (0.035, 0.018)], 8, cap0=False, col="FFF6E4").move((r * math.cos(math.radians(a)), y, r * math.sin(math.radians(a))), m)
        out.append(d)
    return on_ground(out, x, z, turn, s)


def flower(x, z, s, hue, turn):
    a = np.linspace(0, 2 * np.pi, 20, endpoint=False)
    r = 0.6 + 0.4 * np.abs(np.cos(2.5 * a)) ** 0.7
    rings = [np.stack([k * r * np.cos(a), np.full(20, y), k * r * np.sin(a)], 1) for k, y in ((0.165, 0.115), (0.12, 0.15), (0.04, 0.13))]
    p = loft(rings, False, True, col=lambda v, n: mix(H(hue), H("FFFFFF"), ss(0.17, 0.05, np.hypot(v[:, 0], v[:, 2])) * 0.45))
    st = lathe([(0.02, -0.02), (0.018, 0.11)], 3, cap0=False, cap1=False, col="3FA862")
    return on_ground([p, ball((0, 0.145, 0), (0.05, 0.035, 0.05), 7, 4, col="FFC93C"), st], x, z, turn, s)


def tuft(x, z, s, seed):
    r = np.random.default_rng(seed)
    out = []
    for i in range(3):
        a = i * 2.09 + r.uniform(-0.4, 0.4)
        h, lean = r.uniform(0.17, 0.28), r.uniform(0.06, 0.13)
        path = [(math.cos(a) * 0.035, -0.02, math.sin(a) * 0.035), (math.cos(a) * (0.04 + lean * 0.4), h * 0.6, math.sin(a) * (0.04 + lean * 0.4)), (math.cos(a) * (0.04 + lean), h, math.sin(a) * (0.04 + lean))]
        out.append(tube(path, (0.042, 0.034, 0.006), 4, cap0=False, col=painted("3FAE62", "63CF72", "A6F08E", 0.2)))
    return on_ground(out, x, z, 0, s)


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
    heap = soft(union([ell((0, 0.50, 0), (0.44, 0.20, 0.27)), ell((-0.15, 0.56, 0.02), (0.2, 0.16, 0.18)), ell((0.18, 0.54, -0.03), (0.2, 0.15, 0.17))], 0.1), (-0.5, 0.25, -0.35), (0.5, 0.8, 0.35), 0.07, painted("D88A14", "FFBE32", "FFE27A", 0.7), "Gold")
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
    return on_ground(parts, 4.30, 0.42, 52, 0.95)


def build_flag():
    pole = lathe([(0.055, 0.05), (0.055, 0.9), (0.05, 2.02)], 10, col=painted("B9BCCB", "E9EBF2", "FFFFFF", 0.2))
    base = lathe([(0.24, -0.02), (0.25, 0.06), (0.22, 0.12), (0.12, 0.15)], 20, col=painted("8C8CA6", "BFC3D2", "F4F4F6"))
    knob = ball((0, 2.08, 0), 0.10, 14, 8, mat="Gold", col=painted("D98A17", "FFC53D", "FFE487"))
    out = [pole, base, knob, skirt(disc(0.25), 0.035), ink(pole, 0.035), ink(base, 0.035), ink(knob, 0.035)]
    W, Ht, nx, ny, sub = 1.06, 0.68, 5, 4, 2

    def cloth(u, v, off):
        x = 0.04 + u * W
        z = 0.12 * math.sin(u * 5.2 + 0.4) * min(1, u * 2.2)
        dz = 0.12 * 5.2 / W * math.cos(u * 5.2 + 0.4) * min(1, u * 2.2)
        n = np.array([-dz, 0, 1]) / math.hypot(dz, 1)
        y = 1.98 - v * Ht * (1 - 0.10 * u) - 0.07 * u + 0.03 * math.sin(u * 5.2)
        return np.array([x, y, z]) + n * off, n

    def sheet(us, vs, off, sgn, col, mat="Paint"):
        g = [cloth(u, v, off * sgn) for u in us for v in vs]
        m = len(vs)
        f = []
        for i in range(len(us) - 1):
            for j in range(m - 1):
                a = i * m + j
                f += [(a, a + 1, a + m + 1), (a, a + m + 1, a + m)]
        return Part([p for p, _ in g], np.array(f) if sgn > 0 else np.array(f)[:, ::-1], mat, col, [n * sgn for _, n in g])
    for sgn in (1, -1):
        for i in range(nx):
            for j in range(ny):
                out.append(sheet(np.linspace(i / nx, (i + 1) / nx, sub + 1), np.array([j / ny, (j + 1) / ny]), 0.02, sgn, "FFFFFF" if (i + j) % 2 else "2B2E42"))
        out.append(sheet(np.linspace(-0.02, 1.04, 13), np.array([-0.065, 0.5, 1.065]), 0.008, sgn, None, "Ink"))
    return on_ground(out, -1.75, 4.55, 8)


def build_island(extra):
    top, lip = build_ground()
    parts = [top, lip, build_earth()] + build_pond() + build_chest() + build_flag()
    for a in ((4.75, -2.35, 1.0, 1), (4.62, 2.35, 0.8, 2), (-2.6, -4.9, 1.05, 3), (-4.55, 2.45, 0.75, 4), (1.75, 4.65, 0.75, 5), (1.9, -4.35, 0.7, 9)):
        parts += rock(*a)
    parts += mushroom(-4.85, -2.75, 1.25, 0) + mushroom(-4.55, -2.25, 0.8, 80)
    for i, (x, z, h) in enumerate(((2.35, 4.35, "FF8FAB"), (2.75, 4.9, "FFFFFF"), (4.75, 1.75, "FFFFFF"), (4.3, -3.95, "FF8FAB"), (3.0, -4.3, "FFE066"), (-2.9, 4.9, "FF8FAB"), (-3.1, -4.35, "FFFFFF"), (-1.3, -4.75, "FFE066"), (0.95, 4.75, "FFE066"), (-4.75, 1.75, "FF8FAB"))):
        parts += flower(x, z, 1.15 + 0.2 * math.sin(i * 2), h, i * 40)
    for i, (x, z) in enumerate(((4.95, -1.95), (2.55, 3.45), (4.45, -3.3), (2.6, -3.9), (-3.0, -4.05), (-2.0, -4.55), (-0.3, -4.7), (1.3, -4.6), (-4.9, -3.3), (-4.8, 0.05), (-4.85, 2.9), (-2.75, 4.25), (-0.75, 4.75), (1.35, 4.35), (3.3, 5.1), (5.1, 2.9), (4.4, -0.35),
                               (1.05, 0.7), (-2.1, 0.85), (-1.4, -1.85), (0.1, 1.55))):
        parts += tuft(x, z, 1.0 + 0.25 * math.sin(i * 1.7), i)
    return parts


# ---------------------------------------------------------------- trees
def build_tree(path, rad, puffs, leaf, trunk=("6B3F2E", "9C643F", "C98D58")):
    path = curve(path, 9)
    rad = np.interp(np.linspace(0, 1, 9), np.linspace(0, 1, len(rad)), rad)
    rad[0] *= 1.25
    lob = [0.09, 0.05, 0.02] + [0] * 6
    tr = tube(path, rad, 16, lob, col=painted(*trunk, 0.35))
    foot = np.array([p[[0, 2]] for p in tr.v[:16] + (tr.v[16:32] - tr.v[:16]) * 0.15])
    fields = []
    for i, (c, r) in enumerate(puffs):
        g = np.random.default_rng(i + 11)
        c = np.array(c, float)
        fs = [ell(c, r * 0.93)]
        k = 11
        for j in range(k):
            y = 1 - 2 * (j + 0.5) / k
            a = j * 2.39996 + i
            u = np.array([math.sqrt(1 - y * y) * math.cos(a), y, math.sqrt(1 - y * y) * math.sin(a)])
            fs.append(ell(c + u * r * 0.60, r * g.uniform(0.38, 0.46)))
        fields.append(union(fs, 0.16 * r))
    lo = min(c[1] - r for c, r in puffs)
    hi = max(c[1] + r for c, r in puffs)

    def col(v, n):
        t = 0.62 * (n[:, 1] * 0.5 + 0.5) + 0.46 * (v[:, 1] - lo) / (hi - lo) - 0.04
        return grad3(t, *leaf)
    out, inks = [], []
    others = lambda i: (lambda p: np.min([f(p) for j, f in enumerate(fields) if j != i], axis=0))
    for i, ((c, r), f) in enumerate(zip(puffs, fields)):
        p = soft(f, np.array(c) - r * 1.25, np.array(c) + r * 1.25, r * 0.262, col)
        inks.append(ink(soft(f, np.array(c) - r * 1.25, np.array(c) + r * 1.25, r * 0.31)).cull(others(i), 0.07))
        out.append(p.cull(others(i), 0.05))
    whole = lambda p: np.min([f(p) for f in fields], axis=0)
    inks.append(ink(tr, 0.03).cull(whole, 0.1))
    return [tr.cull(whole, 0.1), skirt(foot, 0.03)] + out + inks


def build_trees():
    return {
        # broad oak
        "Tree1": build_tree([(0, -0.03, 0), (0.10, 0.5, 0.02), (0.02, 1.05, 0), (-0.02, 1.75, 0)], (0.30, 0.24, 0.21, 0.24),
                            [((-0.52, 2.05, 0.12), 0.64), ((0.55, 2.10, -0.08), 0.62), ((0.05, 2.02, 0.52), 0.58), ((-0.02, 2.15, -0.5), 0.60), ((0.02, 2.88, 0.02), 0.78)], ("22945A", "48C96C", "B4F683")),
        # tall and slim, stacked
        "Tree2": build_tree([(0, -0.03, 0), (-0.08, 0.5, 0.03), (0.03, 1.0, 0.0), (0.02, 1.5, 0)], (0.29, 0.22, 0.19, 0.20),
                            [((0.0, 1.78, 0.0), 0.86), ((0.10, 2.62, 0.04), 0.70), ((-0.03, 3.32, 0.0), 0.50)], ("188A66", "34BF7C", "96F296")),
        # leaning, one cloud on a side branch
        "Tree3": build_tree([(0, -0.03, 0), (0.16, 0.55, 0), (0.05, 1.15, 0), (-0.22, 1.9, 0)], (0.31, 0.25, 0.21, 0.20),
                            [((-0.32, 2.66, 0.0), 0.80), ((0.36, 2.10, 0.20), 0.54), ((-0.74, 2.00, 0.22), 0.45), ((0.24, 2.62, -0.38), 0.52)], ("3F9E4A", "7AD658", "E0FB86")),
    }


# ---------------------------------------------------------------- made things
def build_bosspad():
    rim = lathe([(1.38, 0.0), (1.40, 0.05), (1.40, 0.17), (1.37, 0.225), (1.32, 0.25), (1.16, 0.25), (1.13, 0.235), (1.13, 0.20)], 44, cap0=False, cap1=False, col=painted("8F2347", "E5484F", "FF8B78", 0.4))
    stone = lathe([(1.14, 0.215), (1.0, 0.222), (0.8, 0.225), (0.74, 0.225), (0.70, 0.225), (0.35, 0.225)], 44, cap0=False)
    r = np.hypot(stone.v[:, 0], stone.v[:, 2])
    stone.c[:, :3] = mix(H("E3E5EA"), H("FAFAFA"), ss(1.1, 0.3, r))
    stone.c[(r > 0.69) & (r < 0.81), :3] = H("AEB3C8")
    out = [rim, stone, ink(rim).cull(lambda v: np.hypot(v[:, 0], v[:, 2]) - 1.25), skirt(disc(1.39, 44), 0.05)]
    for i in range(12):
        a = i * math.pi / 6 + 0.13
        s = lathe([(0.078, 0.245), (0.06, 0.283)], 9, cap0=False, col="FFE9C2")
        out.append(s.move((1.24 * math.cos(a), 0, 1.24 * math.sin(a))))
    return out


def build_boss():
    body = union([ell((0, -0.02, 0), (0.80, 0.70, 0.70)), ell((0, -0.28, 0.02), (0.84, 0.42, 0.72)), cap((-0.36, -0.56, 0.16), (-0.38, -0.59, 0.34), 0.14), cap((0.36, -0.56, 0.16), (0.38, -0.59, 0.34), 0.14)], 0.22)

    def skin(v, n):
        t = 0.55 * (n[:, 1] * 0.5 + 0.5) + 0.5 * (v[:, 1] + 0.8) / 1.5
        c = grad3(t, "B02750", "F9505A", "FF8F7C")
        for q, r in (((0.62, 0.42, -0.25), 0.17), ((0.74, 0.12, -0.32), 0.11), ((-0.66, 0.36, -0.28), 0.15), ((-0.5, 0.52, -0.35), 0.10), ((0.1, 0.35, -0.7), 0.2), ((-0.3, 0.05, -0.75), 0.13)):
            c = mix(c, H("C93052"), 0.75 * ss(r + 0.05, r - 0.03, norm(v - np.array(q))))
        return c
    b = soft(body, (-1.05, -0.95, -0.95), (1.05, 0.85, 1.0), 0.104, skin)
    out, inks = [b], [ink(soft(body, (-1.05, -0.95, -0.95), (1.05, 0.85, 1.0), 0.15))]

    def add(p, t=0.04, m=0.15):
        out.append(p)
        k = ink(p, t)
        inks.append(k.keep((body(k.v) > -m)[k.f].all(1)))  # no loose ends of line where it leaves the body
        return p
    for s in (-1, 1):
        # horns
        p = curve([(s * 0.40, 0.46, 0.05), (s * 0.60, 0.80, 0.07), (s * 0.64, 1.02, 0.08), (s * 0.55, 1.20, 0.08)], 9)
        add(tube(p, np.interp(np.linspace(0, 1, 9), np.linspace(0, 1, 8), (0.20, 0.19, 0.175, 0.155, 0.13, 0.10, 0.065, 0.025)), 12, col=lambda v, n: grad3(ss(0.5, 1.2, v[:, 1]), "E9B77E", "FFEBC4", "FFFBEF")))
        # arms: fists up and out
        arm = union([cap((s * 0.66, -0.16, 0.14), (s * 0.80, -0.30, 0.38), 0.13, 0.135), ell((s * 0.80, -0.27, 0.46), (0.155, 0.16, 0.16)), ell((s * 0.70, -0.20, 0.52), (0.07, 0.08, 0.08))], 0.07)
        m = np.array([s * 0.76, -0.22, 0.34])
        add(soft(arm, m - 0.42, m + 0.42, 0.095, painted("BE2E52", "F9505A", "FF9582")), 0.04, -0.01)
        # eye, lid that slants down to the nose, brow
        c = np.array([s * 0.295, 0.17, 0.52])
        r = np.array([0.285, 0.33, 0.22])
        add(ball(c, r, 18, 10, col=painted("C9D3EC", "FFFFFF", "FFFFFF")), 0.045, -0.05)
        out.append(ball(c + [-s * 0.07, -0.075, 0.165], (0.135, 0.155, 0.075), 16, 7, col="1B1626"))
        out.append(ball(c + [-s * 0.07 + 0.05, 0.0, 0.232], (0.048, 0.054, 0.02), 10, 6, col="FFFFFF"))
        # lid: the top of a slightly bigger eye, sliced by a plane that dives to the nose; the brow sits on the slice
        nrm = np.array([-s * 0.50, 1, 0.12])
        nrm /= np.linalg.norm(nrm)
        m = np.array(Vector((0, 1, 0)).rotation_difference(Vector(nrm)).to_matrix())
        lid = lathe([(math.sin(t), math.cos(t)) for t in np.linspace(1.25, 0.12, 7)], 22, cap0=False)
        q = lid.v @ m.T
        lid = Part(c + q * (r + 0.035), lid.f, col=painted("D8404F", "F9565C", "FF9582"))
        add(lid, 0.04, -0.05)
        k0 = math.cos(1.25)
        side = np.cross(nrm, [0, 0, 1])
        side *= s / np.linalg.norm(side)
        fr = np.cross(side, nrm)
        fr *= np.sign(fr[2])
        pts = [c + (nrm * k0 + math.sin(1.25) * (side * math.sin(a) + fr * math.cos(a))) * (r + 0.07) + nrm * 0.02 for a in np.radians((-78, -45, -10, 30, 62))]
        add(tube(curve(pts, 9), (0.03, 0.062, 0.078, 0.085, 0.088, 0.085, 0.075, 0.058, 0.03), 8, col=painted("35101F", "5C1B30", "9A3A4C")), 0.025)
    # back spikes
    for y, z, r in ((0.60, -0.30, 0.13), (0.28, -0.60, 0.15), (-0.10, -0.70, 0.13)):
        n = np.array([0, y + 0.05, z]) / math.hypot(y + 0.05, z)
        add(tube([np.array([0, y, z]) - n * 0.08, np.array([0, y, z]) + n * r * 0.7, np.array([0, y, z]) + n * r * 1.5, np.array([0, y, z]) + n * r * 1.85], (r, r * 0.85, r * 0.4, r * 0.12), 12, col=painted("E9B77E", "FFE3B0", "FFFBEF")))

    # mouth: a patch laid on the body
    def patch(o, off, col, mat="Paint", shift=0.0):
        c = o.mean(0)
        q = np.concatenate([(c + (o - c) * s) for s in (1, 0.8, 0.55, 0.28)] + [c[None]])
        z = np.full(len(q), 1.5)
        for _ in range(80):
            z -= body(np.stack([q[:, 0], q[:, 1], z], 1)) * 0.8
        v = np.stack([q[:, 0], q[:, 1], z], 1)
        n = gradient(body, v)
        n /= np.linalg.norm(n, axis=1, keepdims=True)
        k = len(o)
        f = []
        for i in range(3):
            for j in range(k):
                a, b_ = i * k + j, i * k + (j + 1) % k
                f += [(a, b_, b_ + k), (a, b_ + k, a + k)]
        f += [(3 * k + j, 3 * k + (j + 1) % k, 4 * k) for j in range(k)]
        f = np.array(f)
        if vnormals(v, f)[-1, 2] < 0:
            f = f[:, ::-1]
        return Part(v + n * off, f, mat, col, n)
    mouth = rounded([(-0.44, -0.40), (-0.30, -0.24), (0, -0.17), (0.30, -0.24), (0.44, -0.40), (0.30, -0.49), (0, -0.50), (-0.30, -0.49)], 40, 0.035)
    out.append(patch(mouth + onormal(mouth) * 0.04, 0.006, None, "Ink"))
    out.append(patch(mouth, 0.016, lambda v, n: grad3(ss(-0.52, -0.2, v[:, 1]), "7E1B3B", "5A1230", "3A0A22")))
    tongue = rounded([(-0.17, -0.485), (-0.13, -0.40), (0.0, -0.375), (0.13, -0.40), (0.17, -0.485)], 22, 0.02)
    out.append(patch(tongue, 0.026, "FF7F93"))
    for s in (-1, 1):
        z = 0.74
        add(tube([(s * 0.25, -0.53, z - 0.03), (s * 0.25, -0.42, z), (s * 0.245, -0.31, z + 0.015), (s * 0.235, -0.235, z + 0.015)], (0.085, 0.085, 0.06, 0.018), 12, col=painted("F2DDB8", "FFF9EA", "FFFFFF", 0.2)), 0.022)
    return out + inks


def build_coin():
    r, h = 0.34, 0.07
    gold = lambda v, n: np.where((np.hypot(v[:, 0], v[:, 1]) > 0.262)[:, None], grad3(0.5 + 0.35 * v[:, 1] / r + 0.25 * np.abs(n[:, 2]), "E08A12", "FFC02E", "FFE070"), grad3(0.5 + 0.5 * v[:, 1] / r, "D97F10", "F0A01E", "F8B434"))
    a = np.linspace(0, 2 * np.pi, 36, endpoint=False)
    o = np.stack([np.cos(a), np.sin(a)], 1)
    half = [(0.240, 0.028), (0.262, h - 0.012), (0.28, h), (0.318, h), (r, h - 0.03)]
    prof = [(q, -z) for q, z in half] + [(q, z) for q, z in half[::-1]]
    c = loft([np.stack([o[:, 0] * q, o[:, 1] * q, np.full(36, z)], 1) for q, z in prof], mat="Gold", col=gold)
    hull = lathe([(r - 0.05, -h), (r, -h + 0.03), (r, h - 0.03), (r - 0.05, h)], 36).move((0, 0, 0), rot("X", 90))
    out = [c, ink(hull, 0.045)]
    s0 = star(0.215, 0.52, 40, 0.03)
    for sgn in (1, -1):
        s = slab(s0, [(0, 0.02), (0, 0.055), (0.012, 0.07)], cap0=False, plane="xy", mat="Gold", col=painted("FFCB45", "FFE27A", "FFF3B8", 0.3))
        out.append(s if sgn > 0 else s.move((0, 0, 0), rot("Y", 180)))
    return out


def build_pad(kind, dark, base, light):
    k = 42 if kind == "flower" else 34
    a = np.linspace(0, 2 * np.pi, k, endpoint=False)
    if kind == "round":
        o = np.stack([np.cos(a), np.sin(a)], 1) * 0.70
    elif kind == "square":
        o = rounded(np.array([(-1, -1), (1, -1), (1, 1), (-1, 1)]) * 0.66, k, 0.17)
    elif kind == "hex":
        b = np.arange(6) * np.pi / 3
        o = rounded(np.stack([np.cos(b), np.sin(b)], 1) * 0.78, k, 0.085)
    else:
        o = (np.stack([np.cos(a), np.sin(a)], 1).T * (0.70 + 0.055 * np.cos(7 * a))).T
    dark2 = "%02X%02X%02X" % tuple(int(x * 255) for x in H(dark) * [0.72, 0.66, 0.86])
    base_p = slab(o, [(0.22, -0.23), (0.15, -0.215), (0.085, -0.14), (0.08, -0.02)], cap1=False, shrink=True, col=painted(dark2, dark2, dark, 0.2))
    slab_p = slab(o, [(0.12, -0.055), (0.02, -0.045), (0, 0.0), (0, 0.07), (0.03, 0.125), (0.10, 0.15)], (0.6,), cap0=False, shrink=True, col=painted(dark, base, light, 0.45))
    out = [base_p, slab_p, ink(base_p), ink(slab_p)]
    if kind == "flower":
        e, wide = star(0.36, 0.52, 40, 0.03, 90), star(0.40, 0.56, 40, 0.03, 90)
    else:
        arrow = np.array([(0.43, 0), (-0.08, 0.38), (-0.08, 0.13), (-0.40, 0.13), (-0.40, -0.13), (-0.08, -0.13), (-0.08, -0.38)])
        e = rounded(arrow, 40, 0.02)
        wide = e + onormal(e) * 0.035
    em = slab(e, [(0, 0.14), (0, 0.165), (0.02, 0.178)], cap0=False, col="FFFDF2")
    un = skirt(wide, 0).move((0, 0.15, 0))
    m = rot("Y", -36) if kind != "flower" else rot("Y", 45)
    return out + [em.move((0, 0, 0), m), un.move((0, 0, 0), m)]


def build_lamp():
    dark = painted("23243A", "3E4060", "6E7298", 0.3)
    base = lathe([(0.19, -0.01), (0.20, 0.05), (0.16, 0.10), (0.08, 0.14)], 18, col=dark)
    post = tube(curve([(0, 0.08, 0), (0.07, 0.32, 0), (-0.05, 0.60, 0), (0, 0.83, 0)], 9), (0.075, 0.062, 0.055, 0.052, 0.05, 0.05, 0.052, 0.055, 0.06), 10, col=dark)
    cup = lathe([(0.05, 0.79), (0.15, 0.815), (0.185, 0.86), (0.18, 0.895), (0.14, 0.90)], 18, col=painted("B87514", "F2AE2E", "FFD766"), mat="Gold")
    return [base, post, cup, skirt(disc(0.20), 0.035), ink(base, 0.035), ink(post, 0.035), ink(cup, 0.035)]


def build_cloud(puffs):
    f = cut(union([ell(c, r) for c, r in puffs], 0.22), lambda p: -(p[..., 1] + 0.62), 0.35)
    v = lambda v, n: mix(H("BCD6FC"), H("F6FAFF"), ss(-0.75, 0.25, 0.75 * n[:, 1] + 0.25 * v[:, 1]))
    return [soft(f, (-1.95, -0.95, -1.2), (1.95, 1.05, 1.2), 0.19, v, "Cloud")]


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
    "Water": {"pbrMetallicRoughness": {"metallicFactor": 0, "roughnessFactor": 0.2}, "alphaMode": "BLEND", "doubleSided": True},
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
def build():
    n = build_trees()
    n["BossPad"] = build_bosspad()
    n["Boss"] = build_boss()
    n["Coin"] = build_coin()
    n["Pad1"] = build_pad("round", "3F63C9", "7AA7FF", "B4D0FF")
    n["Pad2"] = build_pad("square", "D98A2B", "FFD166", "FFEBA6")
    n["Pad3"] = build_pad("hex", "CB4A7C", "FF8FAB", "FFC2D0")
    n["Pad4"] = build_pad("flower", "7448CC", "B497FF", "D9C9FF")
    n["Lamp"] = build_lamp()
    n["Cloud1"] = build_cloud([((-1.12, -0.22, 0.05), (0.60, 0.50, 0.52)), ((-0.42, 0.10, -0.05), (0.72, 0.70, 0.66)), ((0.42, 0.02, 0.10), (0.66, 0.60, 0.62)), ((1.12, -0.25, 0.0), (0.60, 0.46, 0.50)), ((0.0, -0.30, 0.35), (0.8, 0.42, 0.55)), ((0.1, -0.2, -0.35), (0.8, 0.5, 0.5))])
    n["Cloud2"] = build_cloud([((-1.05, -0.28, 0.0), (0.66, 0.44, 0.50)), ((-0.30, -0.08, 0.10), (0.60, 0.54, 0.58)), ((0.48, 0.12, -0.02), (0.76, 0.70, 0.68)), ((1.22, -0.26, 0.05), (0.50, 0.42, 0.46)), ((0.1, -0.32, 0.35), (0.85, 0.40, 0.52)), ((0.0, -0.25, -0.35), (0.85, 0.44, 0.5))])

    def at(name, pos):
        return [Part(p.v + np.array(pos), p.f, n=p.n) for p in n[name] if p.mat not in ("Ink", "Water")]
    scenery = sum([at(t, p) for t, p in TREES.items()], []) + at("BossPad", (-0.6, 0, -0.2))
    isl = build_island(scenery)
    for name, parts in n.items():
        if name.startswith("Tree"):
            bake(parts, 1.3, 1.0, floor=0)
        elif name.startswith("Cloud"):
            bake(parts, 0.9, 0.5, tint=(0.62, 0.74, 0.95))
        elif name == "BossPad":
            bake(parts, 1.0, 0.6, at("Boss", (0, 1.12, 0)), 0, tint=(0.45, 0.44, 0.55))
        elif name == "Lamp":
            bake(parts, 0.4, 0.7, floor=0)
        else:
            bake(parts, 0.45, 0.85)
    ground, rest = isl[:2], isl[2:]
    solid = [p for p in rest if p.mat in ("Paint", "Gold")]
    bake(ground, 2.2, 0.95, scenery + solid, tint=(0.30, 0.52, 0.42), smooth=4)
    bake(isl[2:3], 0.9, 0.9, scenery + ground, tint=(0.45, 0.32, 0.42), smooth=5)
    bake(rest[1:], 0.9, 0.95, scenery + isl[:3])
    n = {"Island": isl, **n}
    if "draft" in ARGS:
        print("ISLAND PARTS", [len(p.f) for p in isl])
    write_glb(n, {"Lamp": {"LampBulb": ([ball((0, 0, 0), 0.22, 16, 9, mat="Bulb")], (0, 1.05, 0))}}, OUT)
    return n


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
    for nd in js["nodes"]:
        ps = js["meshes"][nd["mesh"]]["primitives"]
        v = np.vstack([get(p["attributes"]["POSITION"]) for p in ps]) + np.array(nd.get("translation", (0, 0, 0)))
        solid = np.vstack([get(p["attributes"]["POSITION"]) for p in ps if js["materials"][p["material"]]["name"] != "Ink"]) + np.array(nd.get("translation", (0, 0, 0)))
        t = sum(js["accessors"][p["indices"]]["count"] // 3 for p in ps)
        total += t
        bounds[nd["name"]] = solid
        print(f"NODE {nd['name']:9s} {t:6d} tris  min {np.round(solid.min(0), 2).tolist()} max {np.round(solid.max(0), 2).tolist()}")
        for p in ps:  # faces must look the way their normals do
            if "NORMAL" in p["attributes"] and js["materials"][p["material"]]["name"] != "Water":
                pv, pn, pf = get(p["attributes"]["POSITION"]).astype(float), get(p["attributes"]["NORMAL"])[:, :3] / 127, get(p["indices"]).reshape(-1, 3)
                fn = np.cross(pv[pf[:, 1]] - pv[pf[:, 0]], pv[pf[:, 2]] - pv[pf[:, 0]])
                ar = np.linalg.norm(fn, axis=1)
                bad = ((fn * pn[pf].mean(1)).sum(1) < -0.1 * ar) & (ar > 1e-5)
                assert bad.mean() < 0.004, (nd["name"], js["materials"][p["material"]]["name"], int(bad.sum()))
    print(f"TOTAL {total} tris, {size / 1000:.0f} KB")
    want = {"Island", "Tree1", "Tree2", "Tree3", "BossPad", "Boss", "Coin", "Pad1", "Pad2", "Pad3", "Pad4", "Lamp", "Cloud1", "Cloud2", "LampBulb"}
    assert {x["name"] for x in js["nodes"]} == want
    if 'draft' not in ARGS:
        assert total < 70000 and size < 900_000, (total, size)
    v = np.vstack([get(p["attributes"]["POSITION"]) for p in js["meshes"][0]["primitives"]])
    assert v[:, 1].min() >= -4.0, v[:, 1].min()
    above = v[v[:, 1] > 0.02]
    r = ringdist(above[:, 0], above[:, 2])
    assert not ((r > RING_IN) & (r < RING_OUT)).any(), above[(r > RING_IN) & (r < RING_OUT)][:5]
    for x, z in LAMPS:
        assert np.hypot(above[:, 0] - x, above[:, 2] - z).min() > 0.35, (x, z)
    ring = v[(np.abs(ringdist(v[:, 0], v[:, 2]) - 2.9) < 0.7) & (v[:, 1] > -0.3)]
    assert np.abs(ring[:, 1]).max() < 0.02
    for t, (x, _, z) in TREES.items():
        assert np.hypot(x, z) < R(np.arctan2(z, x)) - 0.42, t
    b = bounds["Boss"]
    assert b[:, 1].min() >= -0.83 and b[:, 1].max() <= 1.28, (b.min(0), b.max(0))
    print("CHECK ok")


# ---------------------------------------------------------------- renders: the real GLB in a clean scene, lit like the site (no shadows, same lights and tone mapping)
def render(only):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    y_up = lambda p: Vector((p[0], -p[2], p[1]))
    bpy.ops.import_scene.gltf(filepath=OUT)
    src = {o.name: o for o in sc.objects}
    for m in bpy.data.materials:
        if m.name in ("Paint", "Gold", "Water", "Cloud"):
            nt = m.node_tree
            bs = next(x for x in nt.nodes if x.type == "BSDF_PRINCIPLED")
            at = nt.nodes.new("ShaderNodeVertexColor")
            at.layer_name = src["Island"].data.color_attributes[0].name
            nt.links.new(at.outputs["Color"], bs.inputs["Base Color"])
            if m.name == "Water":
                nt.links.new(at.outputs["Alpha"], bs.inputs["Alpha"])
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
    place("BossPad", (-0.6, 0, -0.2))
    place("Boss", (-0.6, 1.05, -0.2))
    for i in range(7):
        a = i / 7 * 2 * math.pi + 0.5
        place("Coin", (-0.6 + math.sin(a) * 2.9, 0.9, -0.2 + math.cos(a) * 2.9), i)
    for i, p in enumerate(((5.9, 0.5, -1.2), (7, 1.2, -0.4), (8.1, 1.9, 0.4), (9.2, 2.6, 1.2))):
        place(f"Pad{i + 1}", p)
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
    e.scale, e.location, e.rotation_euler = (0.4,) * 3, y_up((-0.6, 0, 2.7)), (0, 0, 0.65)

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
        sc.render.resolution_x, sc.render.resolution_y = size
        sc.render.filepath = os.path.join(RENDERS, name + ".png")
        bpy.ops.render.render(write_still=True)
    for l in lamps:
        for o in [l, *l.children]:
            o.hide_render = True  # the site shows them at night only
    A0 = math.atan2(9, 7)
    shot("a_hero", (15, 11, 19), (-2.5, 0.5, 0))
    shot("b_front", (17, 15, 21), (0, 0.5, 0))
    orb = lambda d: (23 * math.cos(A0 + math.radians(d)), 12, 23 * math.sin(A0 + math.radians(d)))
    shot("c_orbit80", orb(80), (0, 1, 0))
    for o in new:
        o.hide_render = True
    shot("d_boss", (1.1, 2.4, 4.6), (-0.6, 1.0, -0.2), 30, (1000, 900))
    shot("d_boss_back", (-5.0, 2.6, -1.8), (-0.6, 1.0, -0.2), 30, (1000, 900))
    for o in new:
        o.hide_render = False
    a = 0.5
    c = np.array([-0.6 + math.sin(a) * 2.9, 0.9, -0.2 + math.cos(a) * 2.9])
    shot("d_coin", tuple(c + [0.75, 0.35, 1.9]), tuple(c), 30, (900, 700))
    shot("d_pads", (11.2, 5.6, 9.0), (7.5, 1.5, 0), 30, (1300, 900))
    shot("d_chest", (7.6, 2.8, 4.2), (4.2, 0.45, 0.4), 28, (1000, 800))
    shot("d_waterfall", (11.5, 3.6, 10.2), (4.3, -0.9, 4.3), 32, (1000, 900))
    shot("e_under", (13, -3.0, 16), (0, -0.5, 0), 35)
    shot("e_top", (0.01, 26, 0.02), (0, 0, 0), 30, (1000, 1000))
    shot("e_back", orb(200), (0, 0.5, 0))
    for l in lamps:
        for o in [l, *l.children]:
            o.hide_render = False
    shot("d_lamp_flag", (2.6, 2.6, 10.2), (-0.8, 0.8, 4.3), 26, (1000, 800))


if "renderonly" not in ARGS:
    build()
    check()
if "norender" not in ARGS:
    render([a for a in ARGS if a not in ("renderonly", "draft")])
