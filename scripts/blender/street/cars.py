"""Cars, vans and the like as Manila drives them, shaped from their usual sizes and seen in the street photos.

They are no particular make: no badges, no names, no readable plates.
"""
import math

import numpy as np

from kit import Mesh, curve

GLASS = (0.035, 0.042, 0.048)
BLACK = (0.022, 0.022, 0.024)
PLASTIC = (0.05, 0.05, 0.053)
CHROME = (0.62, 0.63, 0.65)
W = (1, 1, 1)


class Car:
    """A pressed-steel body from side lines (y forward, z up, metres)."""

    def __init__(self, sheet, x, y, spec):
        s = self.s = spec
        self.L, self.H, self.hw = s["L"], s["H"], s["W"] / 2
        self.yf, self.yr = self.L / 2, -self.L / 2
        self.top, self.belt, self.low = curve(s["top"]), curve(s["belt"]), curve(s["low"])
        H, L, w = self.H + 0.04, self.L + 0.04, s["W"] + 0.04
        # the patch: the side above, then front, rear and roof below it
        self.side = sheet.view(x, y, 1016, 350, -L / 2, L / 2, 0.08, H)
        self.front = sheet.view(x, y + 358, 400, 350, -w / 2, w / 2, 0.08, H)
        self.rear = sheet.view(x + 408, y + 358, 400, 350, -w / 2, w / 2, 0.08, H)
        self.roof = sheet.view(x + 816, y + 358, 200, 350, -w / 2, w / 2, -L / 2, L / 2)
        self.wheels = [(s["axles"][0], s["r"]), (s["axles"][1], s["r"])]

    # ---- shape
    def half(self, y):
        """Half the width at y: straight sides, rounded corners in plan."""
        s = self.s
        front = max(0.0, (y - (self.yf - s["nose"])) / s["nose"])
        back = max(0.0, ((self.yr + s["tail"]) - y) / s["tail"])
        t = min(1.0, max(front, back))
        p = s.get("corner", 2.6)
        narrow = 1 - s.get("taper", 0.02) * abs(y / self.yf) ** 2
        return self.hw * narrow * max(0.0, 1 - t**p) ** (1 / p)

    def section(self, y):
        """Right half of the cut at y, from the sill to the middle of the roof."""
        s = self.s
        w, zb, zs, zt = self.half(y), float(self.low(y)), float(self.belt(y)), float(self.top(y))
        k = w / self.hw if self.hw else 0
        zs = min(zs, zt)
        h = zt - zs
        drop = min(s.get("edge", 0.075), h * 0.55)
        tum = s["lean"]
        wt = w - 0.07 * k - (h - drop) * tum
        r = min(0.12, h * 0.5)
        pts = [(w - 0.16 * k, zb), (w - 0.05 * k, zb + 0.035), (w - 0.012 * k, zb + 0.13), (w, zb + (zs - zb) * 0.45),
               (w - 0.004 * k, zb + (zs - zb) * 0.7), (w - 0.018 * k, zs - 0.075), (w - 0.035 * k, zs - 0.02), (w - 0.07 * k, zs)]
        pts += [(w - 0.07 * k - (h - drop) * tum * f, zs + (h - drop) * f) for f in (0.3, 0.65, 1.0)]
        pts += [(wt - r * 0.28 * k, zt - drop * 0.42), (wt - r * 1.0 * k, zt - drop * 0.12), (wt * 0.55, zt + 0.004), (0.0, zt + s.get("crown", 0.02) * k)]
        return [(max(a, 0.0), b) for a, b in pts]

    def stations(self):
        s = self.s
        n, t = s["nose"], s["tail"]
        ends = [1 - (1 - q) ** 2.4 for q in np.linspace(0, 1, 11)]
        ys = [self.yf - n + n * q for q in ends] + [self.yr + t - t * q for q in ends]
        ys += list(np.linspace(self.yr + t, self.yf - n, 30)) + [p[0] for p in s["top"]]
        ys = sorted(set(np.round(np.clip(ys, self.yr, self.yf), 3)))
        out = [ys[0]]
        for y in ys[1:]:
            if y - out[-1] > 0.012 or y == ys[-1]:
                out.append(y)
        return out

    def uv(self, C, n):
        c = C.mean(0)
        a = np.abs(n) * (1.0, self.s.get("face_pull", 1.05), 1.0)
        if a[0] >= a[1] and a[0] >= a[2]:
            return "side", list(zip(*self.side.uv(C[:, 1], C[:, 2])))
        if a[1] >= a[2]:
            v = self.front if n[1] > 0 else self.rear
            # both views are drawn as seen from outside
            return ("front" if n[1] > 0 else "rear"), list(zip(*v.uv(-C[:, 0] if n[1] > 0 else C[:, 0], C[:, 2])))
        return "roof", list(zip(*self.roof.uv(C[:, 0], C[:, 1])))

    def build(self, parts):
        m = Mesh()
        P = []
        for y in self.stations():
            half = self.section(y)
            P.append([(a, y, b) for a, b in half] + [(-a, y, b) for a, b in half[-2::-1]])
        m.grid(P, self.uv)
        dark = parts["dark"]
        lo = min(self.s["low"], key=lambda p: p[1])[1]
        # the dark inside behind the arches, and the underside
        m.box((-self.hw + 0.26, self.yr + 0.25, lo), (self.hw - 0.26, self.yf - 0.25, 0.75), dark)
        m.box((-self.hw + 0.1, self.wheels[1][0] + 0.45, lo + 0.03), (self.hw - 0.1, self.wheels[0][0] - 0.45, 0.45), dark)
        track = self.hw - self.s.get("wheel_w", 0.2) / 2 - 0.015
        for y, r in self.wheels:
            for k in (1, -1):
                m.wheel(k * track, y, r, self.s.get("wheel_w", 0.2), parts["rim" if self.s.get("rim", 0) == 0 else "rim2"], parts["tyre"], k)
        y, z = self.s["mirror"]
        body, glass = parts["paint"], parts["glass"]
        for k in (1, -1):
            x = float(self.half(y)) - 0.05
            m.tube([(k * x, y, z - 0.02), (k * (x + 0.12), y - 0.02, z + 0.04)], 0.025, parts["dark"], 6)
            m.tube([(k * (x + 0.07), y + 0.01, z + 0.07), (k * (x + 0.12), y + 0.02, z + 0.07), (k * (x + 0.22), y + 0.01, z + 0.07), (k * (x + 0.255), y - 0.01, z + 0.07)],
                   [(0.04, 0.05), (0.075, 0.085), (0.075, 0.08), (0.03, 0.04)], parts["dark"] if self.s.get("black_mirrors") else body, 8)
            m.flat([(k * (x + 0.06) if k > 0 else k * (x + 0.23), y - 0.066, z + 0.01), (k * (x + 0.23) if k > 0 else k * (x + 0.06), y - 0.066, z + 0.01),
                    (k * (x + 0.23) if k > 0 else k * (x + 0.06), y - 0.066, z + 0.13), (k * (x + 0.06) if k > 0 else k * (x + 0.23), y - 0.066, z + 0.13)], [glass] * 4)
        if self.s.get("rails"):
            y0, y1 = self.s["rails"]
            for k in (1, -1):
                pts = []
                for q in np.linspace(y0, y1, 7):
                    sec = self.section(q)
                    pts.append((k * (sec[-4][0] - 0.04), q, sec[-4][1] + (0.075 if y0 < q < y1 else 0.03)))
                m.tube(pts, 0.017, parts["steel"], 6)
        return m

    # ---- pictures
    def outline(self, y0, y1, inset=0.0, n=40):
        return [(y, float(self.top(y)) - inset) for y in np.linspace(y0, y1, n)]

    def glass(self, view, pts, round_=0.03):
        zs = [p[1] for p in pts]
        lo, hi = min(zs), max(zs)
        view.fill(pts, GLASS, gloss=1.0, round_=round_, grad=((0, lo, 0, hi), [(0, (0.02, 0.024, 0.028)), (0.55, (0.045, 0.054, 0.06)), (1, (0.085, 0.1, 0.108))]))

    def draw(self):
        s, L = self.s, self.L
        v = self.side
        v.rect_(-L, 0, L, 3, k=W, paint=1, gloss=0.8)
        # the sides turn under and gather dust; the shoulder catches the sky
        v.fill([(-L, 0), (L, 0), (L, 0.75), (-L, 0.75)], paint=None, grad=((0, 0.12, 0, 0.7), [(0, (0.1, 0.09, 0.08, 0.6)), (0.45, (0.1, 0.09, 0.08, 0.16)), (1, (0.1, 0.09, 0.08, 0))]))
        ys = np.linspace(-L / 2, L / 2, 60)
        belt = [(y, float(self.belt(y))) for y in ys]
        for off, k, a, w in ((-0.105, (0, 0, 0), 0.20, 0.03), (-0.075, (1, 1, 1), 0.35, 0.02)):  # the crease under the windows
            v.line([(y, z + off) for y, z in belt if self.yr + 0.3 < y < self.yf - 0.55], w, k, a)
        v.line([(self.wheels[1][0] + 0.4, 0.36), (self.wheels[0][0] - 0.4, 0.33)], 0.03, (0, 0, 0), 0.16)
        self.side_glass(v)
        for d in s["doors"]:  # front edge, rear edge
            self.door(v, *d)
        for y, z in s["handles"]:
            v.rect_(y - 0.1, z - 0.035, y + 0.09, z + 0.035, k=(0, 0, 0), a=0.35, paint=None, round_=0.03)
            v.rect_(y - 0.095, z - 0.004, y + 0.085, z + 0.026, k=W, paint=1, gloss=0.9, round_=0.012)
        for y, r in self.wheels:  # arches
            v.disc(y, r, r + 0.075, k=(0, 0, 0), a=0.35, paint=None)
            if s.get("cladding"):
                v.disc(y, r, r + 0.11, k=PLASTIC, gloss=0.1)
            v.hole([(y + math.cos(t) * (r + 0.05), r + math.sin(t) * (r + 0.05)) for t in np.linspace(0, 2 * math.pi, 48)])
        lo = float(self.low(0))
        v.rect_(self.wheels[1][0] + self.wheels[1][1] + 0.06, 0, self.wheels[0][0] - self.wheels[0][1] - 0.06, lo + s.get("sill", 0.05), k=PLASTIC, gloss=0.1)
        s["draw_side"](self, v)
        s["draw_front"](self, self.front)
        s["draw_rear"](self, self.rear)
        self.draw_roof(self.roof)

    def side_glass(self, v):
        s = self.s
        a, b = s["dlo"]
        inset = s.get("pillar", 0.115)
        up = [(y, max(float(self.top(y)) - inset, float(self.belt(y)) + 0.012)) for y in np.linspace(a, b, 50)]
        down = [(y, float(self.belt(y)) + 0.012) for y in np.linspace(b, a, 30)]
        v.line(up + down, 0.035, BLACK, 1, paint=0, gloss=0.5, closed=True, round_=0.02)
        self.glass(v, up + down, 0.02)
        if s.get("bright_line"):
            v.line(down, 0.014, CHROME, 1, paint=0, gloss=1)
        for y0, y1 in s["posts"]:  # black posts between the windows
            v.fill([(y0 - 0.035, float(self.belt(y0))), (y0 + 0.035, float(self.belt(y0))), (y1 + 0.035, float(self.top(y1)) - inset + 0.01), (y1 - 0.035, float(self.top(y1)) - inset + 0.01)], BLACK, gloss=0.6)
        # seats seen through the glass
        for y in s["seats"]:
            z = float(self.belt(y))
            v.fill([(y - 0.09, z), (y + 0.09, z), (y + 0.05, z + 0.2), (y + 0.03, z + 0.3), (y - 0.08, z + 0.3), (y - 0.11, z + 0.2)], (0, 0, 0), a=0.35, paint=None, round_=0.05)

    def door(self, v, yf, yr):
        z0 = float(self.low(0)) + 0.1
        bf, br = float(self.belt(yf)), float(self.belt(yr))
        v.gap([(yf, bf), (yf - 0.01, bf - 0.25), (yf - 0.03, z0 + 0.05), (yf - 0.09, z0), (yr + 0.14, z0), (yr + 0.08, z0 + 0.1), (yr, z0 + 0.36), (yr, br)])

    def draw_roof(self, v):
        s, w = self.s, self.hw
        v.rect_(-w - 1, self.yr - 1, w + 1, self.yf + 1, k=W, paint=1, gloss=0.9)
        y0, y1 = s["windscreen"]  # foot, head
        wf, wh = w * 0.86, w * 0.68
        v.fill([(-wf - 0.03, y0 + 0.05), (wf + 0.03, y0 + 0.05), (wf + 0.02, y0 - 0.03), (-wf - 0.02, y0 - 0.03)], PLASTIC, gloss=0.1)
        shape = [(-wf, y0), (0, y0 + 0.05), (wf, y0), (wh, y1), (0, y1 + 0.03), (-wh, y1)]
        v.fill(shape, GLASS, gloss=1.0, round_=0.05)
        v.line(shape, 0.035, BLACK, 1, paint=0, gloss=1, closed=True, round_=0.05)
        for k in (0.05, -0.55):
            v.line([(k * w, y0 - 0.02), ((k + 0.62) * w, y0 - 0.13)], 0.012, BLACK, 1, paint=0, gloss=0.2)
        v.gap([(-w * 0.86, y0 + 0.07), (-w * 0.8, self.yf - 0.25), (w * 0.8, self.yf - 0.25), (w * 0.86, y0 + 0.07), (0, y0 + 0.11), (-w * 0.86, y0 + 0.07)], 0.012)
        for k in (1, -1):
            v.line([(k * w * 0.5, y0 + 0.08), (k * w * 0.56, self.yf - 0.35)], 0.05, (0, 0, 0), 0.12)
            v.line([(k * w * 0.63, y1 - 0.03), (k * w * 0.63, s["rear_screen"][0] if s.get("rear_screen") else self.yr + 0.25)], 0.012, (0, 0, 0), 0.5)
        if s.get("rear_screen"):
            a, b = s["rear_screen"]
            shape = [(-wh, a), (0, a + 0.02), (wh, a), (wf * 0.97, b), (0, b - 0.05), (-wf * 0.97, b)]
            v.fill(shape, GLASS, gloss=1.0, round_=0.05)
            v.line(shape, 0.03, BLACK, 1, paint=0, gloss=1, closed=True, round_=0.05)
            v.gap([(-w * 0.84, b - 0.1), (-w * 0.78, self.yr + 0.1), (w * 0.78, self.yr + 0.1), (w * 0.84, b - 0.1)], 0.012)


# ---- faces: what the front and the rear look like. a across, z up, both seen from outside.
def plate(v, z, k=(0.86, 0.86, 0.84), w=0.195, h=0.068, a=0.0):
    v.rect_(a - w - 0.012, z - h - 0.012, a + w + 0.012, z + h + 0.012, k=BLACK, gloss=0.2, round_=0.015)
    v.rect_(a - w, z - h, a + w, z + h, k=k, gloss=0.3, round_=0.012)
    for i in range(7):  # figures too soft to read
        if i != 3:
            q = a - w * 0.78 + i * w * 0.26
            v.rect_(q - w * 0.075, z - h * 0.45, q + w * 0.075, z + h * 0.5, k=(0.1, 0.12, 0.1), a=0.75, paint=0, round_=0.01)
    v.rect_(a - w * 0.6, z + h * 0.68, a + w * 0.6, z + h * 0.82, k=(0.1, 0.12, 0.1), a=0.4, paint=0)


def headlamp(v, pts, eyes, r=0.055):
    """Clear glass over a dark house with bright bowls."""
    v.fill(pts, (0.42, 0.44, 0.46), gloss=1.0, lamp=0.35, round_=0.03, grad=((0, min(p[1] for p in pts), 0, max(p[1] for p in pts)), [(0, (0.16, 0.17, 0.18)), (0.6, (0.42, 0.44, 0.46)), (1, (0.6, 0.62, 0.65))]))
    v.line(pts, 0.012, BLACK, 0.9, paint=0, gloss=0.8, closed=True, round_=0.03)
    for a, z in eyes:
        v.disc(a, z, r, k=(0.1, 0.1, 0.11), gloss=1)
        v.disc(a, z, r * 0.86, k=(0.78, 0.8, 0.82), gloss=1, lamp=1)
        v.disc(a, z + r * 0.15, r * 0.45, k=(0.98, 0.98, 0.98), gloss=1, lamp=1)


def taillamp(v, pts, white=None, amber=None):
    lo, hi = min(p[1] for p in pts), max(p[1] for p in pts)
    v.fill(pts, (0.5, 0.02, 0.025), gloss=1.0, lamp=-1, round_=0.03, grad=((0, lo, 0, hi), [(0, (0.3, 0.01, 0.015)), (0.5, (0.56, 0.02, 0.028)), (1, (0.42, 0.015, 0.02))]))
    v.line(pts, 0.012, (0.05, 0, 0), 0.8, paint=0, gloss=0.8, closed=True, round_=0.03)
    if white:
        v.fill(white, (0.72, 0.72, 0.72), gloss=1.0, round_=0.015)
    if amber:
        v.fill(amber, (0.7, 0.3, 0.06), gloss=1.0, round_=0.015)


def both(f):
    for k in (1, -1):
        f(k)


def shade_face(v, w, h):
    """Paint with the soft shading of a bulging nose or tail: darker under the bumper and at the corners."""
    v.rect_(-w - 1, 0, w + 1, h + 1, k=W, paint=1, gloss=0.8)
    v.fill([(-w, 0), (w, 0), (w, 0.8), (-w, 0.8)], paint=None, grad=((0, 0.14, 0, 0.62), [(0, (0.08, 0.07, 0.07, 0.6)), (0.5, (0.08, 0.07, 0.07, 0.12)), (1, (0.08, 0.07, 0.07, 0))]))


def screen(v, z0, z1, wf, wh, wiper=False, seats=True, curve_=0.02):
    shape = [(-wf, z0), (0, z0 - curve_), (wf, z0), (wh, z1), (0, z1 + curve_), (-wh, z1)]
    v.fill(shape, GLASS, gloss=1.0, round_=0.05, grad=((0, z0, 0, z1), [(0, (0.025, 0.03, 0.034)), (1, (0.08, 0.094, 0.102))]))
    v.line(shape, 0.03, BLACK, 1, paint=0, gloss=0.9, closed=True, round_=0.05)
    if seats:
        for a in (-0.36, 0.36):
            v.rect_(a - 0.13, z0, a + 0.13, z0 + (z1 - z0) * 0.62, k=(0, 0, 0), a=0.35, paint=None, round_=0.08)
    if wiper:
        v.line([(0.05, z0), (-0.36, z0 + 0.16)], 0.014, BLACK, 1, paint=0, gloss=0.2)


def slats(v, pts, z0, z1, n, k=(0.2, 0.2, 0.21)):
    v.fill(pts, BLACK, gloss=0.25, round_=0.03)
    xs = [p[0] for p in pts]
    for i in range(n):
        z = z0 + (z1 - z0) * (i + 0.5) / n
        v.line([(min(xs) + 0.05, z), (max(xs) - 0.05, z)], 0.011, k, 0.9)


# ---- sedan and hatchback
def sedan_front(c, v):
    w = c.hw
    shade_face(v, w, 0.8)
    v.gap([(-w * 0.8, 0.79), (-0.5, 0.735), (0, 0.72), (0.5, 0.735), (w * 0.8, 0.79)], 0.01)
    slats(v, [(-0.47, 0.715), (0.47, 0.715), (0.4, 0.62), (-0.4, 0.62)], 0.63, 0.71, 2)
    v.line([(-0.47, 0.722), (0.47, 0.722)], 0.018, CHROME, 1, paint=0, gloss=1)
    v.disc(0, 0.675, 0.042, k=CHROME, gloss=1)
    slats(v, [(-0.5, 0.5), (0.5, 0.5), (0.62, 0.27), (-0.62, 0.27)], 0.28, 0.48, 4)
    both(lambda k: headlamp(v, [(k * 0.46, 0.63), (k * 0.52, 0.735), (k * 0.84, 0.79), (k * 0.83, 0.665), (k * 0.7, 0.62)], [(k * 0.6, 0.682), (k * 0.73, 0.7)], 0.043))
    both(lambda k: v.fill([(k * 0.66, 0.45), (k * 0.8, 0.5), (k * 0.79, 0.33), (k * 0.68, 0.3)], BLACK, gloss=0.3, round_=0.03))
    both(lambda k: v.disc(k * 0.73, 0.39, 0.035, k=(0.75, 0.76, 0.78), gloss=1, lamp=0.5))
    v.rect_(-0.7, 0.13, 0.7, 0.215, k=PLASTIC, gloss=0.1, round_=0.03)
    plate(v, 0.45)


def sedan_rear(c, v):
    w = c.hw
    shade_face(v, w, 1.0)
    v.fill([(-0.72, 0.985), (0.72, 0.985), (0.72, 0.96), (-0.72, 0.96)], (0, 0, 0), a=0.25, paint=None)
    v.gap([(-0.62, 0.98), (-0.6, 0.66), (-0.5, 0.63), (0.5, 0.63), (0.6, 0.66), (0.62, 0.98)], 0.01)
    v.fill([(-0.3, 0.84), (0.3, 0.84), (0.33, 0.68), (-0.33, 0.68)], (0, 0, 0), a=0.22, paint=None, round_=0.03)
    v.rect_(-0.32, 0.845, 0.32, 0.87, k=CHROME, gloss=1, round_=0.01)
    v.disc(0, 0.915, 0.035, k=CHROME, gloss=1)
    both(lambda k: taillamp(v, [(k * 0.42, 0.86), (k * 0.44, 0.94), (k * 0.82, 0.965), (k * 0.82, 0.77), (k * 0.68, 0.79)], white=[(k * 0.45, 0.875), (k * 0.46, 0.905), (k * 0.6, 0.9), (k * 0.6, 0.865)], amber=[(k * 0.68, 0.87), (k * 0.68, 0.905), (k * 0.81, 0.915), (k * 0.81, 0.875)]))
    v.gap([(-0.84, 0.6), (-0.5, 0.6), (0.5, 0.6), (0.84, 0.6)], 0.008)
    v.fill([(-0.62, 0.32), (0.62, 0.32), (0.55, 0.18), (-0.55, 0.18)], PLASTIC, gloss=0.1, round_=0.04)
    both(lambda k: v.rect_(k * 0.72 - 0.07, 0.4, k * 0.72 + 0.07, 0.43, k=(0.45, 0.02, 0.02), gloss=1, round_=0.01))
    v.rect_(-0.62, 0.2, -0.52, 0.235, k=(0.25, 0.25, 0.26), gloss=0.6, round_=0.02)
    plate(v, 0.76)


def lamps_on_side(front, rear):
    def f(c, v):
        y1, y0 = c.yf + 0.05, c.yr - 0.05
        z0, z1, a = front
        headlamp(v, [(y1, z0), (y1, z1 - 0.05), (y1 - a * 0.6, z1), (y1 - a, z1 + 0.01), (y1 - a * 0.75, z0 + 0.04)], [(y1 - 0.18, (z0 + z1) / 2)], 0.045)
        z0, z1, a = rear
        taillamp(v, [(y0, z0), (y0, z1), (y0 + a, z1 - 0.02), (y0 + a * 0.9, z1 - 0.07), (y0 + a * 0.35, z0)], amber=[(y0, (z0 + z1) / 2 + 0.01), (y0, (z0 + z1) / 2 + 0.045), (y0 + a * 0.55, (z0 + z1) / 2 + 0.045), (y0 + a * 0.5, (z0 + z1) / 2 + 0.01)])
        for y, z in ((c.yf - 0.62, 0.58), (c.yr + 0.6, 0.55)):  # bumper gaps
            v.gap([(y, z - 0.02), (y + (0.25 if y > 0 else -0.25), z + 0.03)])
        v.rect_(c.yf - 1.02, 0.7, c.yf - 0.95, 0.725, k=(0.75, 0.36, 0.08), gloss=1, round_=0.01)
        if c.s.get("cap"):
            y, z = c.s["cap"]
            v.line([(y - 0.075, z - 0.075), (y + 0.075, z - 0.075), (y + 0.075, z + 0.075), (y - 0.075, z + 0.075)], 0.007, (0, 0, 0), 0.7, closed=True, round_=0.03)
    return f


SEDAN = dict(
    L=4.42, W=1.72, H=1.475, r=0.305, axles=(1.33, -1.22), nose=0.62, tail=0.5, lean=0.36, corner=2.5,
    top=[(-2.21, 0.86), (-2.17, 0.97), (-2.05, 1.03), (-1.75, 1.065), (-1.45, 1.13), (-0.95, 1.345), (-0.45, 1.455), (0.0, 1.475), (0.35, 1.44), (0.62, 1.34), (1.02, 1.12), (1.28, 0.985), (1.6, 0.93), (1.95, 0.84), (2.12, 0.745), (2.19, 0.66), (2.21, 0.56)],
    belt=[(-2.21, 0.8), (-2.0, 0.965), (-1.3, 0.985), (0, 0.95), (1.05, 0.9), (1.7, 0.8), (2.1, 0.68), (2.21, 0.55)],
    low=[(-2.21, 0.36), (-2.12, 0.23), (-1.6, 0.18), (1.7, 0.17), (2.14, 0.19), (2.21, 0.3)],
    dlo=(-1.38, 1.0), posts=[(0.02, -0.04), (-0.93, -0.86)], seats=[0.0, -0.85], doors=[(1.0, 0.0), (0.0, -0.98)], handles=[(0.12, 0.84), (-0.82, 0.86)],
    windscreen=(1.13, 0.42), rear_screen=(-0.78, -1.5), mirror=(0.82, 0.92), cap=(-1.52, 0.83), sill=0.02, bright_line=True,
    draw_side=lamps_on_side((0.63, 0.78, 0.42), (0.78, 0.96, 0.4)), draw_front=sedan_front, draw_rear=sedan_rear)


def hatch_rear(c, v):
    w = c.hw
    shade_face(v, w, 1.0)
    v.gap([(-0.66, 1.4), (-0.7, 0.95), (-0.55, 0.62), (0.55, 0.62), (0.7, 0.95), (0.66, 1.4)], 0.01)
    screen(v, 0.98, 1.34, 0.6, 0.52, wiper=True)
    v.rect_(-0.17, 1.375, 0.17, 1.395, k=(0.4, 0.02, 0.02), gloss=1, lamp=-0.6, round_=0.008)
    both(lambda k: taillamp(v, [(k * 0.6, 0.76), (k * 0.6, 0.93), (k * 0.7, 1.04), (k * 0.82, 1.06), (k * 0.82, 0.76)], white=[(k * 0.62, 0.79), (k * 0.62, 0.84), (k * 0.8, 0.84), (k * 0.8, 0.79)]))
    v.disc(0, 0.9, 0.035, k=CHROME, gloss=1)
    v.fill([(-0.3, 0.84), (0.3, 0.84), (0.33, 0.68), (-0.33, 0.68)], (0, 0, 0), a=0.22, paint=None, round_=0.03)
    v.gap([(-0.84, 0.59), (0.84, 0.59)], 0.008)
    v.fill([(-0.66, 0.34), (0.66, 0.34), (0.6, 0.17), (-0.6, 0.17)], PLASTIC, gloss=0.1, round_=0.04)
    plate(v, 0.755)


HATCH = dict(
    L=3.72, W=1.64, H=1.5, r=0.29, axles=(1.13, -1.27), nose=0.55, tail=0.34, lean=0.3, corner=2.5,
    top=[(-1.86, 0.9), (-1.82, 1.02), (-1.7, 1.24), (-1.56, 1.38), (-1.3, 1.45), (-0.7, 1.495), (-0.2, 1.5), (0.12, 1.455), (0.4, 1.33), (0.85, 1.07), (1.05, 0.985), (1.35, 0.91), (1.62, 0.8), (1.78, 0.68), (1.86, 0.55)],
    belt=[(-1.86, 0.85), (-1.6, 1.0), (-0.9, 0.975), (0.3, 0.93), (0.9, 0.87), (1.5, 0.75), (1.86, 0.5)],
    low=[(-1.86, 0.36), (-1.78, 0.24), (-1.5, 0.18), (1.5, 0.17), (1.8, 0.2), (1.86, 0.32)],
    dlo=(-1.52, 0.82), posts=[(-0.16, -0.2), (-1.06, -1.03)], seats=[-0.15, -0.95], doors=[(0.82, -0.18), (-0.18, -1.05)], handles=[(-0.06, 0.82), (-0.94, 0.85)],
    windscreen=(0.94, 0.2), mirror=(0.64, 0.9), cap=(-1.42, 0.86), sill=0.02,
    draw_side=lamps_on_side((0.6, 0.77, 0.42), (0.76, 1.05, 0.2)), draw_front=sedan_front, draw_rear=hatch_rear)


# ---- AUV (the family seven-seater) and SUV
def tall_front(grille, cladding=False):
    def f(c, v):
        w = c.hw
        shade_face(v, w, 0.9)
        v.gap([(-w * 0.8, 0.96), (-0.5, 0.92), (0, 0.905), (0.5, 0.92), (w * 0.8, 0.96)], 0.01)
        z0, z1 = grille
        slats(v, [(-0.5, z1), (0.5, z1), (0.44, z0), (-0.44, z0)], z0, z1, 3, CHROME)
        v.line([(-0.5, z1), (0.5, z1), (0.44, z0), (-0.44, z0)], 0.016, CHROME, 1, paint=0, gloss=1, closed=True, round_=0.03)
        v.disc(0, (z0 + z1) / 2, 0.05, k=CHROME, gloss=1)
        both(lambda k: headlamp(v, [(k * 0.5, z0 + 0.02), (k * 0.53, z1 + 0.01), (k * 0.88, z1 + 0.06), (k * 0.88, z0 - 0.0), (k * 0.7, z0 - 0.03)], [(k * 0.64, (z0 + z1) / 2 + 0.005), (k * 0.785, (z0 + z1) / 2 + 0.015)], 0.052))
        slats(v, [(-0.56, 0.52), (0.56, 0.52), (0.66, 0.31), (-0.66, 0.31)], 0.32, 0.5, 3)
        both(lambda k: v.fill([(k * 0.7, 0.54), (k * 0.86, 0.57), (k * 0.85, 0.37), (k * 0.73, 0.35)], BLACK, gloss=0.3, round_=0.03))
        both(lambda k: v.disc(k * 0.785, 0.46, 0.042, k=(0.75, 0.76, 0.78), gloss=1, lamp=0.5))
        v.rect_(-0.8, 0.14, 0.8, 0.29, k=(0.35, 0.36, 0.37) if cladding else PLASTIC, gloss=0.4 if cladding else 0.1, round_=0.03)
        plate(v, 0.55)
    return f


def tall_rear(lamp, spare=False):
    def f(c, v):
        w, H = c.hw, c.H
        shade_face(v, w, 1.0)
        v.gap([(-0.7, H - 0.12), (-0.74, 1.05), (-0.68, 0.64), (0.68, 0.64), (0.74, 1.05), (0.7, H - 0.12)], 0.01)
        screen(v, 1.12, H - 0.21, 0.67, 0.58, wiper=True)
        v.rect_(-0.17, H - 0.165, 0.17, H - 0.14, k=(0.4, 0.02, 0.02), gloss=1, lamp=-0.6, round_=0.008)
        z0, z1, a = lamp
        both(lambda k: taillamp(v, [(k * a, z0), (k * a, z0 + (z1 - z0) * 0.45), (k * (a + 0.09), z1), (k * 0.9, z1 + 0.02), (k * 0.9, z0)], white=[(k * (a + 0.02), z0 + 0.09), (k * (a + 0.02), z0 + 0.17), (k * 0.88, z0 + 0.17), (k * 0.88, z0 + 0.09)]))
        v.rect_(-0.42, 0.945, 0.42, 0.99, k=CHROME, gloss=1, round_=0.012)
        v.fill([(-0.3, 0.93), (0.3, 0.93), (0.33, 0.76), (-0.33, 0.76)], (0, 0, 0), a=0.22, paint=None, round_=0.03)
        v.gap([(-0.9, 0.62), (0.9, 0.62)], 0.009)
        v.fill([(-0.76, 0.42), (0.76, 0.42), (0.7, 0.2), (-0.7, 0.2)], PLASTIC, gloss=0.1, round_=0.04)
        both(lambda k: v.rect_(k * 0.74 - 0.08, 0.46, k * 0.74 + 0.08, 0.49, k=(0.45, 0.02, 0.02), gloss=1, round_=0.01))
        plate(v, 0.84)
    return f


AUV = dict(
    L=4.6, W=1.8, H=1.76, r=0.325, axles=(1.4, -1.35), nose=0.58, tail=0.3, lean=0.25, corner=2.7,
    top=[(-2.3, 1.0), (-2.27, 1.16), (-2.17, 1.45), (-2.06, 1.64), (-1.9, 1.7), (-1.2, 1.755), (-0.3, 1.76), (0.15, 1.71), (0.45, 1.59), (0.95, 1.29), (1.25, 1.12), (1.5, 1.06), (1.9, 0.98), (2.12, 0.89), (2.24, 0.77), (2.3, 0.6)],
    belt=[(-2.3, 0.95), (-2.0, 1.1), (-1.0, 1.09), (0.4, 1.05), (1.15, 1.0), (1.8, 0.88), (2.3, 0.55)],
    low=[(-2.3, 0.4), (-2.22, 0.27), (-1.9, 0.21), (1.85, 0.2), (2.23, 0.23), (2.3, 0.36)],
    dlo=(-2.02, 1.12), posts=[(0.05, 0.01), (-0.92, -0.94), (-1.42, -1.44)], seats=[0.05, -0.85, -1.6], doors=[(1.12, 0.03), (0.03, -0.96)], handles=[(0.15, 0.93), (-0.82, 0.95)],
    windscreen=(1.18, 0.4), mirror=(0.9, 1.03), cap=(-1.72, 0.93), sill=0.03, rails=(-1.75, 0.0),
    draw_side=lamps_on_side((0.72, 0.93, 0.42), (0.98, 1.42, 0.2)), draw_front=tall_front((0.71, 0.88)), draw_rear=tall_rear((0.98, 1.42, 0.7)))

SUV = dict(
    L=4.78, W=1.86, H=1.8, r=0.385, axles=(1.42, -1.33), nose=0.55, tail=0.32, lean=0.24, corner=2.8, wheel_w=0.24, rim=1,
    top=[(-2.39, 1.06), (-2.36, 1.22), (-2.25, 1.5), (-2.12, 1.68), (-1.95, 1.75), (-1.2, 1.8), (-0.3, 1.8), (0.1, 1.76), (0.38, 1.65), (0.82, 1.37), (1.05, 1.24), (1.3, 1.19), (1.9, 1.12), (2.15, 1.05), (2.3, 0.94), (2.39, 0.72)],
    belt=[(-2.39, 1.0), (-2.1, 1.2), (-1.4, 1.17), (0.4, 1.13), (1.0, 1.1), (1.8, 1.02), (2.39, 0.66)],
    low=[(-2.39, 0.5), (-2.3, 0.36), (-1.9, 0.31), (1.9, 0.3), (2.3, 0.33), (2.39, 0.46)],
    dlo=(-2.05, 0.92), posts=[(-0.05, -0.08), (-1.02, -1.04), (-1.42, -1.3)], seats=[-0.05, -0.95, -1.7], doors=[(0.95, -0.06), (-0.06, -1.05)], handles=[(0.06, 1.0), (-0.9, 1.02)],
    windscreen=(1.0, 0.3), mirror=(0.74, 1.12), cap=(-1.78, 1.0), sill=0.1, cladding=True, rails=(-1.8, -0.05),
    draw_side=lamps_on_side((0.86, 1.04, 0.4), (1.02, 1.28, 0.36)), draw_front=tall_front((0.8, 1.0), True), draw_rear=tall_rear((1.02, 1.28, 0.6)))


# ---- the high van (school service, UV Express)
def van_front(c, v):
    w = c.hw
    shade_face(v, w, 1.0)
    screen(v, 1.24, 1.84, 0.8, 0.7, wiper=True, curve_=0.03)
    v.line([(0.1, 1.24), (0.55, 1.34)], 0.014, BLACK, 1, paint=0, gloss=0.2)
    v.gap([(-0.82, 1.1), (-0.4, 1.06), (0.4, 1.06), (0.82, 1.1)], 0.01)
    slats(v, [(-0.52, 0.98), (0.52, 0.98), (0.5, 0.8), (-0.5, 0.8)], 0.81, 0.97, 3, CHROME)
    v.disc(0, 0.89, 0.05, k=CHROME, gloss=1)
    both(lambda k: headlamp(v, [(k * 0.54, 0.79), (k * 0.54, 0.99), (k * 0.88, 1.05), (k * 0.9, 0.8)], [(k * 0.65, 0.89), (k * 0.79, 0.9)], 0.06))
    v.rect_(-1, 0.1, 1, 0.68, k=PLASTIC, gloss=0.12)
    slats(v, [(-0.5, 0.46), (0.5, 0.46), (0.5, 0.3), (-0.5, 0.3)], 0.31, 0.45, 2)
    both(lambda k: v.disc(k * 0.72, 0.42, 0.045, k=(0.75, 0.76, 0.78), gloss=1, lamp=0.5))
    plate(v, 0.57)


def van_rear(c, v):
    w = c.hw
    shade_face(v, w, 1.0)
    v.gap([(-0.8, 1.98), (-0.83, 0.7), (0.83, 0.7), (0.8, 1.98)], 0.012)
    screen(v, 1.28, 1.86, 0.7, 0.64, wiper=True, seats=False)
    both(lambda k: taillamp(v, [(k * 0.8, 0.78), (k * 0.8, 1.2), (k * 0.92, 1.2), (k * 0.92, 0.78)], white=[(k * 0.81, 0.84), (k * 0.81, 0.92), (k * 0.92, 0.92), (k * 0.92, 0.84)], amber=[(k * 0.81, 0.95), (k * 0.81, 1.03), (k * 0.92, 1.03), (k * 0.92, 0.95)]))
    v.rect_(-0.35, 1.05, 0.35, 1.09, k=CHROME, gloss=1, round_=0.01)
    v.fill([(-0.3, 1.02), (0.3, 1.02), (0.33, 0.84), (-0.33, 0.84)], (0, 0, 0), a=0.2, paint=None, round_=0.03)
    v.rect_(-1, 0.1, 1, 0.6, k=PLASTIC, gloss=0.12)
    plate(v, 0.93)


def van_side(c, v):
    y1, y0 = c.yf + 0.05, c.yr - 0.05
    headlamp(v, [(y1, 0.8), (y1, 1.05), (y1 - 0.42, 1.07), (y1 - 0.4, 0.84)], [(y1 - 0.2, 0.93)], 0.06)
    taillamp(v, [(y0, 0.78), (y0, 1.2), (y0 + 0.12, 1.2), (y0 + 0.12, 0.78)])
    v.rect_(y0, 0.1, y0 + 0.35, 0.6, k=PLASTIC, gloss=0.12)
    v.fill([(y1, 0.1), (y1, 0.68), (y1 - 0.42, 0.66), (y1 - 0.42, 0.1)], PLASTIC, gloss=0.12)
    v.gap([(-1.9, 1.02), (0.25, 1.02)], 0.012)  # the sliding door's rail
    v.line([(-1.85, 1.02), (0.2, 1.02)], 0.012, (0.1, 0.1, 0.1), 0.8)
    v.rect_(-0.95, 1.1, 0.3, 1.13, k=(0, 0, 0), a=0.15, paint=None)


VAN = dict(
    L=4.84, W=1.88, H=2.1, r=0.33, axles=(1.45, -1.12), nose=0.42, tail=0.2, lean=0.16, corner=3.2, edge=0.12, crown=0.03, black_mirrors=True, face_pull=1.25,
    top=[(-2.42, 1.7), (-2.4, 1.9), (-2.34, 2.0), (-2.2, 2.06), (-1.6, 2.1), (0.6, 2.1), (1.1, 2.04), (1.35, 1.9), (1.6, 1.68), (1.98, 1.3), (2.15, 1.18), (2.3, 1.06), (2.38, 0.9), (2.42, 0.7)],
    belt=[(-2.42, 1.24), (1.2, 1.22), (1.8, 1.14), (2.42, 0.66)],
    low=[(-2.42, 0.42), (-2.36, 0.33), (-2.0, 0.29), (2.0, 0.27), (2.36, 0.28), (2.42, 0.36)],
    dlo=(-2.24, 1.78), posts=[(0.62, 0.6), (0.42, 0.4), (-0.7, -0.72)], seats=[0.95], doors=[(1.7, 0.6), (0.44, -0.72)], handles=[(0.75, 1.02), (0.3, 1.02)], pillar=0.2,
    windscreen=(1.95, 1.3), mirror=(1.55, 1.22), sill=0.06, draw_side=van_side, draw_front=van_front, draw_rear=van_rear)
