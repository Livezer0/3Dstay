"""What the street models share: a mesh with projected pictures, smooth lofts, drawing in metres, and a GLB writer.

Every vehicle has four views (side, front, rear, top), drawn in metres with cairo and packed into one picture.
A face takes its colours from the view it faces most. Next to the colour picture goes a mask picture:
red = takes the vehicle's own paint, green = gloss, blue = lamp (0 tail, 128 none, 255 head).
"""
import json
import math
import struct

import cairo
import numpy as np


def curve(points):
    """A smooth line through (y, value) points that never overshoots (monotone cubic)."""
    x, v = np.array(sorted(points), float).T
    h, d = np.diff(x), np.diff(v) / np.diff(x)
    m = np.zeros(len(x))
    m[0], m[-1] = d[0], d[-1]
    for i in range(1, len(x) - 1):
        if d[i - 1] * d[i] > 0:
            a, b = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
            m[i] = (a + b) / (a / d[i - 1] + b / d[i])

    def at(q):
        q = np.clip(np.asarray(q, float), x[0], x[-1])
        i = np.clip(np.searchsorted(x, q) - 1, 0, len(x) - 2)
        t = (q - x[i]) / h[i]
        return ((2 * t**3 - 3 * t**2 + 1) * v[i] + (t**3 - 2 * t**2 + t) * h[i] * m[i]
                + (3 * t**2 - 2 * t**3) * v[i + 1] + (t**3 - t**2) * h[i] * m[i + 1])
    return at


class View:
    """A patch of the big picture that shows a rectangle (a0..a1 across, b0..b1 up) in metres."""

    def __init__(self, sheet, px, py, pw, ph, a0, a1, b0, b1):
        self.sheet, self.rect, self.span = sheet, (px, py, pw, ph), (a0, a1, b0, b1)
        self.sx, self.sy = pw / (a1 - a0), ph / (b1 - b0)
        self.ctx = []
        for surface in (sheet.color, sheet.mask):
            c = cairo.Context(surface)
            c.rectangle(px - 2, py - 2, pw + 4, ph + 4)
            c.clip()
            c.translate(px - a0 * self.sx, py + b1 * self.sy)
            c.scale(self.sx, -self.sy)
            c.set_line_join(cairo.LINE_JOIN_ROUND)
            c.set_line_cap(cairo.LINE_CAP_ROUND)
            self.ctx.append(c)

    def uv(self, a, b):
        px, py, pw, ph = self.rect
        a0, a1, b0, b1 = self.span
        u = px + np.clip((np.asarray(a) - a0) * self.sx, 0.5, pw - 0.5)
        v = py + np.clip((b1 - np.asarray(b)) * self.sy, 0.5, ph - 0.5)
        return u / self.sheet.w, v / self.sheet.h

    # drawing: `paint`, `gloss` and `lamp` go to the mask picture
    def _use(self, k, a, paint, gloss, lamp, grad=None):
        c, m = self.ctx
        if grad:
            (x0, y0, x1, y1), stops = grad
            g = cairo.LinearGradient(x0, y0, x1, y1)
            for t, col in stops:
                g.add_color_stop_rgba(t, *(col if len(col) == 4 else (*col, a)))
            c.set_source(g)
        else:
            c.set_source_rgba(*k, a)
        if paint is not None:
            m.set_source_rgba(paint, gloss, (lamp + 1) / 2, a)

    def _path(self, pts, closed=True, round_=0.0):
        for c in self.ctx:
            c.new_path()
            n = len(pts)
            if round_ <= 0 or n < 3:
                for i, p in enumerate(pts):
                    (c.line_to if i else c.move_to)(*p)
                if closed:
                    c.close_path()
                continue
            P = [np.array(p, float) for p in pts]
            for i in range(n):
                a, b, d = P[i - 1], P[i], P[(i + 1) % n]
                la, ld = np.linalg.norm(a - b), np.linalg.norm(d - b)
                r = min(round_, la / 2, ld / 2)
                p, q = b + (a - b) / max(la, 1e-9) * r, b + (d - b) / max(ld, 1e-9) * r
                (c.line_to if i else c.move_to)(*p)
                c.curve_to(*(p + (b - p) * 0.55), *(q + (b - q) * 0.55), *q)
            c.close_path()

    def fill(self, pts, k=(1, 1, 1), a=1.0, paint=0.0, gloss=0.3, lamp=0.0, round_=0.0, grad=None):
        """`paint=None` tints what is there without changing what it is made of."""
        self._path(pts, True, round_)
        self._use(k, a, paint, gloss, lamp, grad)
        self.ctx[0].fill()
        if paint is not None:
            self.ctx[1].fill()
        return self

    def line(self, pts, w, k=(0, 0, 0), a=1.0, paint=None, gloss=0.3, lamp=0.0, closed=False, round_=0.0):
        self._path(pts, closed, round_)
        self._use(k, a, paint, gloss, lamp)
        for c in self.ctx if paint is not None else self.ctx[:1]:
            c.set_line_width(w)
            c.stroke()
        return self

    def rect_(self, a0, b0, a1, b1, **kw):
        return self.fill([(a0, b0), (a1, b0), (a1, b1), (a0, b1)], **kw)

    def disc(self, x, y, r, **kw):
        return self.fill([(x + math.cos(t) * r, y + math.sin(t) * r) for t in np.linspace(0, 2 * math.pi, 40, False)], **kw)

    def gap(self, pts, w=0.007):
        """The gap between two panels: a dark line with a thin light edge under it."""
        self.line([(a, b - w * 0.9) for a, b in pts], w * 0.8, (1, 1, 1), 0.35)
        return self.line(pts, w, (0.02, 0.02, 0.025), 0.85)

    def hole(self, pts):
        """Cut away: nothing is drawn there."""
        self._path(pts)
        c = self.ctx[0]
        c.set_operator(cairo.OPERATOR_CLEAR)
        c.fill()
        c.set_operator(cairo.OPERATOR_OVER)
        return self


class Sheet:
    def __init__(self, w, h):
        self.w, self.h = w, h
        self.color = cairo.ImageSurface(cairo.FORMAT_ARGB32, w, h)
        self.mask = cairo.ImageSurface(cairo.FORMAT_ARGB32, w, h)
        c = cairo.Context(self.mask)
        c.set_source_rgb(0, 0.2, 0.5)
        c.paint()

    def view(self, *a):
        return View(self, *a)

    def swatch(self, x, y, k, paint=0.0, gloss=0.3, lamp=0.0):
        """An even patch of one material; returns the place in the picture to point at."""
        for s, col in ((self.color, k), (self.mask, (paint, gloss, (lamp + 1) / 2))):
            c = cairo.Context(s)
            c.set_source_rgb(*col)
            c.rectangle(x, y, 24, 24)
            c.fill()
        return ((x + 12) / self.w, (y + 12) / self.h)

    def pixels(self, which):
        s = {"color": self.color, "mask": self.mask}[which]
        s.flush()
        a = np.frombuffer(s.get_data(), np.uint8).reshape(self.h, s.get_stride() // 4, 4)[:, : self.w]
        return a[:, :, [2, 1, 0, 3]].copy()


class Mesh:
    """Corners with a place, a normal, a place in the picture and a shade."""

    def __init__(self):
        self.p, self.n, self.t, self.c, self.i = [], [], [], [], []

    def add(self, p, n, t, c=1.0):
        self.p.append(tuple(map(float, p)))
        self.n.append(tuple(map(float, n)))
        self.t.append(tuple(map(float, t)))
        self.c.append(c if isinstance(c, tuple) else (c, c, c, 0.0))
        return len(self.p) - 1

    def quad(self, a, b, c, d):
        self.i += [a, b, c, a, c, d]

    def grid(self, P, uv, shade=None, flip=False, keep=None):
        """A smooth surface over a grid of points; `uv(points, normal)` names the picture for each face's four corners."""
        P = np.asarray(P, float)
        du, dv = np.gradient(P, axis=0), np.gradient(P, axis=1)
        N = np.cross(dv, du) if flip else np.cross(du, dv)
        N /= np.maximum(np.linalg.norm(N, axis=2, keepdims=True), 1e-9)
        # where the grid runs together (a pointed end), take the neighbour's
        bad = np.linalg.norm(N, axis=2) < 0.5
        if bad.any():
            for a, b in zip(*np.nonzero(bad)):
                for e in (1, -1, 2, -2):
                    if 0 <= a + e < len(P) and not bad[a + e, b]:
                        N[a, b] = N[a + e, b]
                        break
        made = {}
        for a in range(P.shape[0] - 1):
            for b in range(P.shape[1] - 1):
                q = [(a, b), (a + 1, b), (a + 1, b + 1), (a, b + 1)]
                C = np.array([P[k] for k in q])
                f = np.cross(C[2] - C[0], C[3] - C[1]) * (-1 if flip else 1)
                size = np.linalg.norm(f)
                if size < 1e-7 or (keep and not keep(C.mean(0))):
                    continue
                chart, T = uv(C, f / size)
                ids = []
                for k, t in zip(q, T):
                    key = (k, chart)
                    if key not in made:
                        made[key] = self.add(P[k], N[k], t, 1.0 if shade is None else shade(P[k]))
                    ids.append(made[key])
                self.quad(*(ids[::-1] if flip else ids))

    def flat(self, pts, uvs, shade=1.0):
        """One flat face, anticlockwise from outside."""
        P = np.asarray(pts, float)
        n = np.cross(P[1] - P[0], P[2] - P[0])
        n /= max(np.linalg.norm(n), 1e-9)
        ids = [self.add(p, n, t, shade) for p, t in zip(P, uvs)]
        for k in range(1, len(ids) - 1):
            self.i += [ids[0], ids[k], ids[k + 1]]

    def box(self, lo, hi, uv, shade=1.0):
        """`uv`: one place in the picture, or a function of (corners, normal) like for grid()."""
        x0, y0, z0 = lo
        x1, y1, z1 = hi
        for f in ([(x1, y0, z0), (x1, y1, z0), (x1, y1, z1), (x1, y0, z1)], [(x0, y1, z0), (x0, y0, z0), (x0, y0, z1), (x0, y1, z1)],
                  [(x1, y1, z0), (x0, y1, z0), (x0, y1, z1), (x1, y1, z1)], [(x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1)],
                  [(x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)], [(x0, y1, z0), (x1, y1, z0), (x1, y0, z0), (x0, y0, z0)]):
            C = np.array(f)
            if callable(uv):
                n = np.cross(C[1] - C[0], C[2] - C[0])
                self.flat(f, uv(C, n / np.linalg.norm(n))[1], shade)
            else:
                self.flat(f, [uv] * 4, shade)

    def person(self, d, uv):
        """Someone from build_people.finish(), in their own colours."""
        ids = [self.add(p, n, uv, tuple(map(float, c))) for p, n, c in zip(d["p"], d["n"], d["rgba"])]
        self.i += [ids[k] for k in d["i"].ravel()]

    def tube(self, pts, radii, uv, n=8, caps=True, squash=None, shade=1.0):
        """A round bar through the points; `squash` flattens it (x, z factors)."""
        pts = [np.array(p, float) for p in pts]
        radii = [radii] * len(pts) if np.isscalar(radii) else radii
        rings = []
        for k, p in enumerate(pts):
            d = pts[min(k + 1, len(pts) - 1)] - pts[max(k - 1, 0)]
            d /= max(np.linalg.norm(d), 1e-9)
            side = np.cross(d, (0, 0, 1.0) if abs(d[2]) < 0.9 else (0, 1.0, 0))
            side /= np.linalg.norm(side)
            up = np.cross(side, d)
            r = radii[k] if not np.isscalar(radii[k]) else (radii[k], radii[k])
            ring = []
            for j in range(n + 1):
                a = j / n * 2 * math.pi
                off = side * math.cos(a) * r[0] + up * math.sin(a) * r[1]
                nn = side * math.cos(a) / max(r[0], 1e-4) + up * math.sin(a) / max(r[1], 1e-4)
                ring.append(self.add(p + off, nn / np.linalg.norm(nn), uv, shade))
            rings.append(ring)
        for a, b in zip(rings, rings[1:]):
            for j in range(n):
                self.quad(a[j], a[j + 1], b[j + 1], b[j])
        if caps:
            for ring, k, s in ((rings[0], 0, -1), (rings[-1], len(pts) - 1, 1)):
                d = pts[min(k + 1, len(pts) - 1)] - pts[max(k - 1, 0)]
                d = d / max(np.linalg.norm(d), 1e-9) * s
                ids = [self.add(self.p[v], d, uv, shade) for v in ring[:-1]]
                for j in range(1, n - 1):
                    self.i += [ids[0], ids[j], ids[j + 1]] if s > 0 else [ids[0], ids[j + 1], ids[j]]

    def wheel(self, x, y, r, w, face, tyre, side, n=20):
        """A tyre with rounded shoulders and a rim with its picture (`face`: a View from -1 to 1); `side` 0: seen from both."""
        prof = [(0.0, 0.70), (0.06, 0.93), (0.22, 1.0), (0.78, 1.0), (0.94, 0.93), (1.0, 0.70)]
        rings = []
        for k, (t, q) in enumerate(prof):
            a, b = prof[max(k - 1, 0)], prof[min(k + 1, len(prof) - 1)]
            dn = np.array([-(b[1] - a[1]) * r, (b[0] - a[0]) * w])  # across, outwards
            dn /= np.linalg.norm(dn)
            ring = []
            for j in range(n + 1):
                s = j / n * 2 * math.pi
                c_, s_ = math.cos(s), math.sin(s)
                ring.append(self.add((x + (t - 0.5) * w, y + c_ * r * q, r + s_ * r * q), (dn[0], dn[1] * c_, dn[1] * s_), tyre))
            rings.append(ring)
        for a, b in zip(rings, rings[1:]):
            for j in range(n):
                self.quad(a[j], a[j + 1], b[j + 1], b[j])
        for s in (1, -1):
            out = side in (0, s)
            xx = x + s * w * (0.5 if not out else 0.44)
            mid = self.add((xx, y, r), (s, 0, 0), face.uv(0, 0) if out else tyre)
            ring = []
            for j in range(n):
                a = j / n * 2 * math.pi
                ring.append(self.add((xx + (s * w * 0.06 if out else 0), y + math.cos(a) * r * 0.71, r + math.sin(a) * r * 0.71), (s, 0, 0), face.uv(math.cos(a), math.sin(a)) if out else tyre))
            for j in range(n):
                a, b = ring[j], ring[(j + 1) % n]
                self.i += [mid, a, b] if s > 0 else [mid, b, a]


def write_glb(path, meshes):
    """Meshes by name into one GLB, y up and facing +z as the site has them (here: y forward, z up)."""
    blob, views, acc, out, nodes = bytearray(), [], [], [], []

    def put(a, target, kind, ctype, minmax=False):
        while len(blob) % 4:
            blob.append(0)
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": a.nbytes, "target": target})
        blob.extend(a.tobytes())
        e = {"bufferView": len(views) - 1, "componentType": ctype, "count": len(a) if kind != "SCALAR" else a.size, "type": kind}
        if minmax:
            e["min"], e["max"] = a.min(0).tolist(), a.max(0).tolist()
        acc.append(e)
        return len(acc) - 1

    for name, m in meshes.items():
        turn = lambda v: np.array(v, np.float32)[:, [0, 2, 1]] * np.array([-1, 1, 1], np.float32)
        own = getattr(m, "rgba", None)
        col = np.array(m.c if own is None else own, np.float32)
        prim = {"attributes": {"POSITION": put(turn(m.p), 34962, "VEC3", 5126, True), "NORMAL": put(turn(m.n), 34962, "VEC3", 5126), "COLOR_0": put(col, 34962, "VEC4", 5126)}}
        if hasattr(m, "limb"):
            prim["attributes"]["_LIMB"] = put(np.array(m.limb, np.float32), 34962, "VEC4", 5126)
        else:
            prim["attributes"]["TEXCOORD_0"] = put(np.array(m.t, np.float32), 34962, "VEC2", 5126)
        prim["indices"] = put(np.array(m.i, np.uint32), 34963, "SCALAR", 5125)
        out.append({"name": name, "primitives": [prim]})
        nodes.append({"name": name, "mesh": len(out) - 1})
    while len(blob) % 4:
        blob.append(0)
    doc = json.dumps({"asset": {"version": "2.0", "generator": "Manila3D Stays scripts/blender/street"}, "scene": 0,
                      "scenes": [{"nodes": list(range(len(nodes)))}], "nodes": nodes, "meshes": out, "accessors": acc,
                      "bufferViews": views, "buffers": [{"byteLength": len(blob)}]}, separators=(",", ":")).encode()
    doc += b" " * (-len(doc) % 4)
    with open(path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(doc) + 8 + len(blob)))
        f.write(struct.pack("<II", len(doc), 0x4E4F534A) + doc + struct.pack("<II", len(blob), 0x004E4942) + bytes(blob))
