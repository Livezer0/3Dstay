"""Jeepney, tricycle, motorcycles, bus and delivery truck. Colours and stripes are made up; no operator or make is shown."""
import math

import numpy as np

from cars import BLACK, CHROME, GLASS, PLASTIC, W, both, headlamp, plate, slats, taillamp
from kit import Mesh


class Box:
    """A coach-built body: rounded boxes seen in four views."""

    def __init__(self, sheet, x, y, L, w, H, wide=1016, low=0.08):
        L, w, H = L + 0.04, w + 0.04, H + 0.02
        self.side = sheet.view(x, y, wide, 350, -L / 2, L / 2, low, H)
        self.front = sheet.view(x, y + 358, 400, 350, -w / 2, w / 2, low, H)
        self.rear = sheet.view(x + 408, y + 358, 400, 350, -w / 2, w / 2, low, H)
        self.roof = sheet.view(x + 816, y + 358, 200, 350, -w / 2, w / 2, -L / 2, L / 2)

    def uv(self, C, n):
        a = np.abs(n)
        if a[0] >= a[1] and a[0] >= a[2]:
            return "side", list(zip(*self.side.uv(C[:, 1], C[:, 2])))
        if a[1] >= a[2]:
            f = n[1] > 0
            return ("front" if f else "rear"), list(zip(*(self.front if f else self.rear).uv(-C[:, 0] if f else C[:, 0], C[:, 2])))
        return "roof", list(zip(*self.roof.uv(C[:, 0], C[:, 1])))

    def shell(self, m, y0, y1, half, z0, z1, r=0.1, end=0.08, lean=0.0, crown=0.04, ys=(), skew=None):
        """A long body from y0 to y1, rounded at the edges. `half`, `z0`, `z1`: numbers or functions of y. `skew(z)`: how far the front leans back."""
        f = lambda q, y: q(y) if callable(q) else q
        stations = sorted({y0, y0 + end * 0.3, y0 + end, *ys, *np.linspace(y0 + end, y1 - end, 9), y1 - end, y1 - end * 0.3, y1})
        P = []
        for y in stations:
            d = min(y - y0, y1 - y)
            t = max(0.0, 1 - d / end)
            inset = end * (1 - math.sqrt(max(0.0, 1 - t * t)))
            h, a, b = f(half, y) - inset, f(z0, y) + inset * 0.5, f(z1, y) - inset
            pts = [(h - r * 0.5, a), (h - r * 0.1, a + r * 0.12), (h, a + r * 0.5), (h - lean * 0.45, a + (b - a) * 0.45), (h - lean, b - r)]
            pts += [(h - lean - r + r * math.cos(q), b - r + r * math.sin(q)) for q in (math.pi / 6, math.pi / 3, math.pi / 2)]
            pts += [((h - lean - r) * 0.5, b + crown * 0.75), (0, b + crown)]
            row = [(x, y, z) for x, z in pts] + [(-x, y, z) for x, z in pts[-2::-1]]
            if skew:
                row = [(x, yy - max(0, (yy - (y0 + y1) / 2) / ((y1 - y0) / 2)) * skew(z), z) for x, yy, z in row]
            P.append(row)
        m.grid(np.array(P), self.uv)
        for row, sign in ((P[0], -1), (P[-1], 1)):  # closed ends
            row = np.array(row)
            mid = (row.min(0) + row.max(0)) / 2
            ring = [*row, row[0]]
            for a, b in zip(ring, ring[1:]):
                tri = [mid, b, a] if sign > 0 else [mid, a, b]
                C = np.array([*tri, tri[0]])
                n = np.array([0, sign, 0.0])
                T = self.uv(C, n)[1]
                ids = [m.add(p, n, t) for p, t in zip(tri, T)]
                m.i += ids


def people_inside(v, ys, z, rng, back=True):
    """Passengers in the shade of the open windows, seen from behind."""
    shirts = [(0.30, 0.31, 0.32), (0.26, 0.07, 0.06), (0.07, 0.12, 0.22), (0.33, 0.29, 0.2), (0.05, 0.05, 0.06), (0.1, 0.2, 0.14), (0.3, 0.2, 0.24)]
    for y in ys:
        if rng.random() < 0.22:
            continue
        k = shirts[int(rng.random() * len(shirts))]
        dy, h = (rng.random() - 0.5) * 0.06, rng.random() * 0.05
        v.fill([(y + dy - 0.2, z - 0.05), (y + dy - 0.17, z + 0.2 + h), (y + dy - 0.06, z + 0.27 + h), (y + dy + 0.06, z + 0.27 + h), (y + dy + 0.17, z + 0.2 + h), (y + dy + 0.2, z - 0.05)], k, gloss=0.02, round_=0.06)
        v.rect_(y + dy - 0.045, z + 0.24 + h, y + dy + 0.045, z + 0.34 + h, k=(0.12, 0.065, 0.045), gloss=0.05)
        v.disc(y + dy, z + 0.42 + h, 0.088, k=(0.015, 0.012, 0.011) if back else (0.14, 0.08, 0.055), gloss=0.1)


# ---- jeepney
JEEP = dict(L=6.7, W=2.0, H=2.42, axles=(2.32, -1.95), r=0.37)


def jeepney(sheet, x, y, parts, rng):
    L, H = JEEP["L"], JEEP["H"]
    b = Box(sheet, x, y, L, JEEP["W"] + 0.1, H, low=0.2)
    v = b.side
    v.rect_(-4, 0, 4, 3, k=W, paint=1, gloss=0.8)
    steel = ((0, 0.5, 0, 1.3), [(0, (0.42, 0.43, 0.44)), (0.35, (0.66, 0.67, 0.68)), (0.6, (0.5, 0.51, 0.52)), (1, (0.72, 0.73, 0.74))])
    # below the windows: a painted band between two of bright steel, with the airbrushed swoosh
    v.rect_(-4, 0, 1.72, 0.72, k=(0.6, 0.6, 0.6), gloss=0.9, grad=steel)
    v.fill([(-3.3, 0.8), (-1.0, 0.86), (0.8, 1.16), (1.7, 1.2), (1.7, 1.08), (0.9, 1.02), (-0.8, 0.76), (-3.3, 0.74)], (0.72, 0.52, 0.08), gloss=0.7, round_=0.1)
    v.fill([(-3.3, 0.94), (-1.2, 0.98), (0.4, 1.22), (0.9, 1.22), (-0.6, 0.94), (-3.3, 0.86)], (0.62, 0.07, 0.05), gloss=0.7, round_=0.1)
    v.fill([(-3.3, 1.08), (-1.9, 1.1), (-0.7, 1.24), (-0.2, 1.24), (-1.5, 1.04), (-3.3, 1.0)], (0.06, 0.16, 0.42), gloss=0.7, round_=0.1)
    for q in np.linspace(-2.9, 1.4, 6):
        v.disc(q, 0.62, 0.028, k=(0.7, 0.3, 0.05), gloss=1)
    v.line([(-3.4, 1.26), (1.72, 1.26)], 0.03, CHROME, 1, paint=0, gloss=1)
    v.line([(-3.4, 0.73), (1.72, 0.73)], 0.022, CHROME, 1, paint=0, gloss=1)
    # the long open window with everyone's backs to it
    v.rect_(-3.2, 1.3, 0.72, 1.9, k=(0.02, 0.02, 0.022), gloss=0.02, round_=0.05)
    people_inside(v, np.arange(-2.95, 0.6, 0.41), 1.3, rng)
    v.fill([(-3.2, 1.9), (0.72, 1.9), (0.72, 1.76), (-3.2, 1.76)], (0, 0, 0), a=0.5, paint=None)
    v.rect_(0.92, 1.12, 1.62, 1.9, k=(0.025, 0.025, 0.028), gloss=0.05, round_=0.06)  # the driver's door
    people_inside(v, [1.2], 1.2, np.random.default_rng(4), False)
    for q in (-3.25, -2.25, -1.25, -0.25, 0.78, 1.68):
        v.rect_(q - 0.025, 1.26, q + 0.025, 1.94, k=CHROME, gloss=0.9)
    v.rect_(-3.4, 1.93, 2.1, 2.2, k=W, paint=1, gloss=0.8)
    v.rect_(-3.0, 1.98, 0.6, 2.13, k=(0.75, 0.62, 0.16), gloss=0.5, round_=0.03)
    for i in range(13):  # a painted name nobody can read
        q = -2.8 + i * 0.26
        v.rect_(q, 2.01, q + 0.05 + rng.random() * 0.12, 2.1, k=(0.45, 0.04, 0.03), gloss=0.5, round_=0.02)
    v.line([(-3.4, 2.2), (2.1, 2.2)], 0.02, CHROME, 1, paint=0, gloss=1)
    wy = JEEP["axles"][1]
    v.hole([(wy + math.cos(t) * 0.47, 0.37 + math.sin(t) * 0.44) for t in np.linspace(0, 2 * math.pi, 40)])
    # bonnet side with louvres
    v.rect_(1.74, 0, 4, 1.9, k=W, paint=1, gloss=0.85)
    for q in np.linspace(2.15, 2.75, 7):
        v.line([(q, 0.95), (q, 1.14)], 0.018, (0, 0, 0), 0.6)
    v.line([(1.8, 1.21), (3.2, 1.17)], 0.022, CHROME, 1, paint=0, gloss=1)
    # front: windscreen in two panes, grille, lamps
    f = b.front
    f.rect_(-2, 0, 2, 3, k=W, paint=1, gloss=0.8)
    f.rect_(-0.86, 1.3, 0.86, 1.9, k=GLASS, gloss=1, round_=0.05)
    f.rect_(-0.86, 1.78, 0.86, 1.9, k=(0.1, 0.2, 0.1), gloss=0.6)
    f.rect_(-0.02, 1.3, 0.02, 1.9, k=CHROME, gloss=1)
    f.line([(-0.88, 1.29), (0.88, 1.29), (0.88, 1.91), (-0.88, 1.91)], 0.035, CHROME, 1, paint=0, gloss=1, closed=True)
    f.rect_(-0.78, 1.33, -0.3, 1.45, k=(0.75, 0.74, 0.68), gloss=0.2, round_=0.01)  # the route board
    for i in range(4):
        f.rect_(-0.74 + i * 0.11, 1.36, -0.67 + i * 0.11, 1.42, k=(0.5, 0.05, 0.04), gloss=0.2)
    f.rect_(-0.8, 1.97, 0.8, 2.17, k=(0.62, 0.07, 0.05), gloss=0.5, round_=0.03)
    for i in range(8):
        f.rect_(-0.68 + i * 0.175, 2.01, -0.58 + i * 0.175, 2.13, k=(0.8, 0.68, 0.2), gloss=0.5, round_=0.02)
    f.rect_(-0.46, 0.58, 0.46, 1.16, k=(0.5, 0.51, 0.52), gloss=1, round_=0.04, grad=((0, 0.55, 0, 1.18), [(0, (0.4, 0.41, 0.42)), (0.5, (0.72, 0.73, 0.74)), (1, (0.55, 0.56, 0.57))]))
    for q in np.linspace(-0.3, 0.3, 7):
        f.rect_(q - 0.028, 0.64, q + 0.028, 1.06, k=BLACK, gloss=0.2, round_=0.025)
    both(lambda k: (f.disc(k * 0.66, 0.96, 0.115, k=CHROME, gloss=1), f.disc(k * 0.66, 0.96, 0.095, k=(0.8, 0.82, 0.84), gloss=1, lamp=1), f.disc(k * 0.66, 0.96, 0.04, k=(0.4, 0.42, 0.44), gloss=1, lamp=1)))
    both(lambda k: f.disc(k * 0.66, 0.78, 0.045, k=(0.75, 0.34, 0.05), gloss=1))
    f.rect_(-1.05, 0.42, 1.05, 0.56, k=CHROME, gloss=1, round_=0.03)
    plate(f, 0.49)
    # rear: the open doorway with its grab bars
    r = b.rear
    r.rect_(-2, 0, 2, 3, k=W, paint=1, gloss=0.8)
    r.rect_(-2, 0, 2, 0.72, k=(0.6, 0.6, 0.6), gloss=0.9, grad=steel)
    r.rect_(-0.36, 0.5, 0.36, 1.92, k=(0.018, 0.018, 0.02), gloss=0.02, round_=0.05)
    r.rect_(-0.86, 1.3, -0.42, 1.86, k=(0.02, 0.02, 0.022), gloss=0.05, round_=0.04)
    r.rect_(0.42, 1.3, 0.86, 1.86, k=(0.02, 0.02, 0.022), gloss=0.05, round_=0.04)
    people_inside(r, [-0.64, 0.64], 1.22, np.random.default_rng(2))
    both(lambda k: r.line([(k * 0.38, 0.6), (k * 0.38, 1.9)], 0.03, CHROME, 1, paint=0, gloss=1))
    both(lambda k: taillamp(r, [(k * 0.62, 0.84), (k * 0.86, 0.84), (k * 0.86, 0.94), (k * 0.62, 0.94)]))
    both(lambda k: r.rect_(k * 0.72 - 0.14, 1.0, k * 0.72 + 0.14, 1.2, k=(0.72, 0.52, 0.08), gloss=0.5, round_=0.03))
    r.rect_(-0.8, 1.97, 0.8, 2.15, k=(0.06, 0.16, 0.42), gloss=0.5, round_=0.03)
    r.rect_(-0.4, 0.36, 0.4, 0.44, k=(0.35, 0.35, 0.36), gloss=0.5)
    plate(r, 0.66, a=-0.64, w=0.17)
    t = b.roof
    t.rect_(-2, -4, 2, 4, k=(0.55, 0.56, 0.57), gloss=0.6)
    for q in np.linspace(-3.1, 1.9, 9):
        t.line([(-1.2, q), (1.2, q)], 0.03, (0, 0, 0), 0.18)
    t.fill([(-0.6, 1.95), (0.6, 1.95), (0.5, 3.4), (-0.5, 3.4)], W, paint=1, gloss=0.9)

    m = Mesh()
    b.shell(m, -3.3, 1.72, 0.95, 0.5, 1.98, r=0.05, end=0.03, crown=0.0)
    b.shell(m, -3.42, 2.05, 1.0, 1.93, 2.36, r=0.14, end=0.1, crown=0.05)  # the roof with its brow over the windscreen
    b.shell(m, 1.7, 3.12, lambda y: 0.62 - (y - 1.7) * 0.09, 0.55, lambda y: 1.25 - (y - 1.7) * 0.05, r=0.13, end=0.05, crown=0.05)
    paint, steel_, dark = parts["paint"], parts["steel"], parts["dark"]
    for k in (1, -1):  # front wings over the wheels, running into the step
        rows = []
        for a in np.linspace(-0.25, math.pi + 0.1, 11):
            cy, cz = JEEP["axles"][0] + math.cos(a) * 0.52, 0.42 + math.sin(a) * 0.42
            rows.append([(k * (0.62 if k > 0 else 0.98), cy, cz + 0.02), (k * 0.8, cy + math.cos(a) * 0.05, cz + 0.06), (k * (0.98 if k > 0 else 0.62), cy, cz + 0.02)])
        m.grid(np.array(rows), lambda C, n: ("p", [paint] * 4), flip=True)
        m.grid(np.array(rows) - (0, 0, 0.015), lambda C, n: ("d", [dark] * 4))
        m.box((min(k * 0.93, k * 1.03), -0.1, 0.42), (max(k * 0.93, k * 1.03), 1.8, 0.47), steel_)
        m.tube([(k * 0.98, 1.9, 1.35), (k * 1.17, 1.98, 1.4), (k * 1.17, 1.98, 1.75)], 0.014, steel_, 6)
        m.tube([(k * 1.17, 1.96, 1.52), (k * 1.17, 1.99, 1.52)], [(0.1, 0.14), (0.1, 0.14)], steel_, 10)
        m.tube([(k * 0.45, 3.0, 1.2), (k * 0.45, 3.04, 1.42)], 0.012, steel_, 6)
    m.tube([(0, 2.95, 1.2), (0, 2.99, 1.27), (0, 2.9, 1.36), (0, 2.8, 1.38)], [0.03, 0.035, 0.03, 0.008], steel_, 8)  # the little horse, from afar
    for q in (0.45,):  # roof ladder rail
        m.tube([(-q, -3.1, 2.44), (-q, 0.4, 2.44)], 0.014, steel_, 6)
        m.tube([(q, -3.1, 2.44), (q, 0.4, 2.44)], 0.014, steel_, 6)
    m.box((-1.0, 3.1, 0.42), (1.0, 3.2, 0.56), lambda C, n: b.uv(C, n))
    m.box((-0.4, -3.55, 0.36), (0.4, -3.3, 0.42), steel_)
    m.box((-0.6, -3.1, 0.35), (0.6, 2.9, 0.7), dark)
    for wy in JEEP["axles"]:
        for k in (1, -1):
            m.wheel(k * 0.8, wy, JEEP["r"], 0.24, parts["steelrim"], parts["tyre"], k)
    return m


# ---- bus
def bus(sheet, x, y, parts, rng):
    L, H, w = 11.2, 3.2, 1.25
    b = Box(sheet, x, y, L, 2 * w, H, wide=2040, low=0.2)
    v = b.side
    v.rect_(-7, 0, 7, 4, k=W, paint=1, gloss=0.8)
    v.fill([(-7, 0), (7, 0), (7, 0.9), (-7, 0.9)], paint=None, grad=((0, 0.25, 0, 0.9), [(0, (0.1, 0.09, 0.08, 0.5)), (1, (0.1, 0.09, 0.08, 0))]))
    v.fill([(-5.7, 0.75), (-1.0, 0.8), (3.0, 1.12), (5.7, 1.18), (5.7, 0.98), (3.2, 0.94), (-0.8, 0.6), (-5.7, 0.55)], (0.68, 0.5, 0.08), gloss=0.7, round_=0.2)
    v.fill([(-5.7, 0.98), (-1.6, 1.0), (1.2, 1.2), (2.2, 1.2), (-0.6, 0.9), (-5.7, 0.86)], (0.05, 0.2, 0.13), gloss=0.7, round_=0.2)
    v.rect_(-5.42, 1.32, 5.7, 2.52, k=BLACK, gloss=0.9, round_=0.12)
    for i, q in enumerate(np.arange(-5.3, 4.2, 1.36)):
        v.rect_(q, 1.38, q + 1.28, 2.46, k=GLASS, gloss=1, round_=0.05, grad=((0, 1.38, 0, 2.46), [(0, (0.03, 0.035, 0.04)), (1, (0.09, 0.105, 0.112))]))
        for d in (0.32, 0.96):  # heads and seat backs behind the tinted glass
            if rng.random() < 0.75:
                v.rect_(q + d - 0.18, 1.38, q + d + 0.18, 1.75, k=(0.0, 0.0, 0.0), a=0.4, paint=None, round_=0.08)
                v.disc(q + d, 1.84, 0.1, k=(0.0, 0.0, 0.0), a=0.45, paint=None)
        v.line([(q + 0.05, 2.12), (q + 1.23, 2.12)], 0.02, BLACK, 0.9)
    v.rect_(4.46, 0.42, 5.36, 2.5, k=BLACK, gloss=0.8, round_=0.05)  # the door
    for q in (4.5, 4.93):
        v.rect_(q, 0.5, q + 0.39, 2.44, k=GLASS, gloss=1, round_=0.04)
    for wy in (3.35, -2.95):
        v.disc(wy, 0.48, 0.62, k=(0, 0, 0), a=0.3, paint=None)
        v.hole([(wy + math.cos(t) * 0.57, 0.48 + math.sin(t) * 0.57) for t in np.linspace(0, 2 * math.pi, 40)])
    for q in (-5.0, -4.2, -1.9, -0.9, 0.1, 1.1, 2.1):
        v.gap([(q, 0.45), (q, 1.2)], 0.012)
    f = b.front
    f.rect_(-2, 0, 2, 4, k=W, paint=1, gloss=0.8)
    f.rect_(-1.16, 1.12, 1.16, 2.5, k=GLASS, gloss=1, round_=0.12, grad=((0, 1.1, 0, 2.5), [(0, (0.03, 0.035, 0.04)), (1, (0.09, 0.105, 0.112))]))
    f.line([(0, 1.12), (0, 2.5)], 0.03, BLACK, 1, paint=0, gloss=0.6)
    f.rect_(-1.0, 2.58, 1.0, 2.88, k=BLACK, gloss=0.4, round_=0.04)
    for i in range(9):  # the route in lights
        f.rect_(-0.84 + i * 0.19, 2.65, -0.73 + i * 0.19, 2.81, k=(0.9, 0.42, 0.06), gloss=0.2, lamp=0.45, round_=0.01)
    both(lambda k: f.line([(k * 0.1, 1.14), (k * 0.75, 1.3)], 0.02, BLACK, 1, paint=0, gloss=0.2))
    both(lambda k: headlamp(f, [(k * 0.62, 0.66), (k * 0.62, 0.86), (k * 1.16, 0.93), (k * 1.18, 0.7)], [(k * 0.76, 0.765), (k * 0.99, 0.79)], 0.07))
    f.rect_(-0.95, 0.27, 0.95, 0.5, k=PLASTIC, gloss=0.2, round_=0.04)
    slats(f, [(-0.5, 0.86), (0.5, 0.86), (0.5, 0.68), (-0.5, 0.68)], 0.69, 0.85, 3)
    plate(f, 0.42)
    r = b.rear
    r.rect_(-2, 0, 2, 4, k=W, paint=1, gloss=0.8)
    r.rect_(-1.05, 1.6, 1.05, 2.5, k=GLASS, gloss=1, round_=0.1)
    slats(r, [(-0.85, 1.2), (0.85, 1.2), (0.85, 0.72), (-0.85, 0.72)], 0.74, 1.18, 7)
    both(lambda k: taillamp(r, [(k * 0.98, 0.72), (k * 1.17, 0.72), (k * 1.17, 1.3), (k * 0.98, 1.3)], amber=[(k * 1.0, 1.05), (k * 1.15, 1.05), (k * 1.15, 1.18), (k * 1.0, 1.18)]))
    plate(r, 0.55)
    t = b.roof
    t.rect_(-2, -7, 2, 7, k=W, paint=1, gloss=0.6)
    t.fill([(-2, -7), (2, -7), (2, 7), (-2, 7)], (0.35, 0.33, 0.3), a=0.25, paint=None)
    m = Mesh()
    b.shell(m, -L / 2, L / 2, w, 0.32, H, r=0.2, end=0.16, lean=0.05, crown=0.05, skew=lambda z: max(0, z - 1.0) * 0.12)
    m.box((-0.9, -3.6, 3.18), (0.9, -1.2, 3.38), parts["white"])
    m.box((-0.75, 1.2, 3.18), (0.75, 2.6, 3.32), parts["white"])
    m.box((-w + 0.25, -L / 2 + 0.4, 0.3), (w - 0.25, L / 2 - 0.5, 1.1), parts["dark"])
    for k in (1, -1):
        m.tube([(k * 1.15, 5.35, 2.55), (k * 1.42, 5.62, 2.5), (k * 1.45, 5.66, 2.2)], 0.022, parts["dark"], 6)
        m.tube([(k * 1.45, 5.64, 2.02), (k * 1.45, 5.7, 2.02)], [(0.11, 0.2), (0.1, 0.19)], parts["dark"], 10)
        for wy in (3.35, -2.95):
            m.wheel(k * (w - 0.17), wy, 0.48, 0.28, parts["steelrim"], parts["tyre"], k)
    return m


# ---- light delivery truck
def truck(sheet, x, y, parts, rng):
    L, H, w = 6.2, 2.95, 1.0
    b = Box(sheet, x, y, L, 2 * w, H, low=0.2)
    v = b.side
    split = 1.28  # the box ends here, the cab begins
    v.rect_(-4, 0, split, 4, k=(0.7, 0.71, 0.71), gloss=0.45)
    for q in np.arange(-3.05, split, 0.21):  # ribbed aluminium
        v.line([(q, 0.95), (q, 2.9)], 0.02, (0, 0, 0), 0.16)
        v.line([(q + 0.02, 0.95), (q + 0.02, 2.9)], 0.014, W, 0.35)
    v.fill([(-4, 0.9), (split, 0.9), (split, 1.5), (-4, 1.5)], paint=None, grad=((0, 0.9, 0, 1.5), [(0, (0.2, 0.17, 0.13, 0.35)), (1, (0.2, 0.17, 0.13, 0))]))
    v.line([(-3.08, 0.97), (split - 0.02, 0.97), (split - 0.02, 2.86), (-3.08, 2.86)], 0.05, (0.45, 0.46, 0.47), 1, paint=0, gloss=0.5, closed=True)
    v.rect_(-4, 0, split, 0.9, k=(0.03, 0.03, 0.032), gloss=0.1)
    v.rect_(split, 0, 4, 4, k=W, paint=1, gloss=0.8)
    v.fill([(1.62, 1.35), (2.78, 1.35), (2.56, 1.98), (1.62, 1.98)], GLASS, gloss=1, round_=0.06)
    v.line([(1.62, 1.35), (2.78, 1.35), (2.56, 1.98), (1.62, 1.98)], 0.03, BLACK, 1, paint=0, gloss=0.6, closed=True, round_=0.06)
    v.gap([(1.52, 2.02), (1.52, 0.95), (1.75, 0.72), (2.75, 0.72), (2.85, 1.35)], 0.012)
    v.rect_(1.6, 1.16, 1.78, 1.21, k=BLACK, gloss=0.4, round_=0.01)
    v.rect_(2.86, 0.68, 3.2, 0.9, k=(0.45, 0.47, 0.49), gloss=1, lamp=0.3)
    f = b.front
    f.rect_(-2, 0, 2, 4, k=W, paint=1, gloss=0.8)
    f.fill([(-0.86, 1.3), (0.86, 1.3), (0.8, 1.98), (-0.8, 1.98)], GLASS, gloss=1, round_=0.08)
    f.line([(-0.86, 1.3), (0.86, 1.3), (0.8, 1.98), (-0.8, 1.98)], 0.03, BLACK, 1, paint=0, gloss=0.6, closed=True, round_=0.08)
    both(lambda k: f.line([(k * 0.05, 1.31), (k * 0.6, 1.42)], 0.016, BLACK, 1, paint=0, gloss=0.2))
    slats(f, [(-0.55, 1.0), (0.55, 1.0), (0.55, 0.82), (-0.55, 0.82)], 0.83, 0.99, 2)
    both(lambda k: headlamp(f, [(k * 0.58, 0.68), (k * 0.58, 0.9), (k * 0.92, 0.9), (k * 0.92, 0.68)], [(k * 0.72, 0.79)], 0.075))
    f.rect_(-1, 0.36, 1, 0.62, k=(0.72, 0.72, 0.7), gloss=0.4, round_=0.03)
    plate(f, 0.49)
    r = b.rear
    r.rect_(-2, 0, 2, 4, k=(0.7, 0.71, 0.71), gloss=0.45)
    r.gap([(0, 0.98), (0, 2.85)], 0.02)
    both(lambda k: r.line([(k * 0.2, 1.0), (k * 0.2, 2.84)], 0.03, (0.4, 0.4, 0.41), 1, paint=0, gloss=0.6))
    both(lambda k: r.gap([(k * 0.93, 0.98), (k * 0.93, 2.85)], 0.015))
    r.rect_(-1.2, 0, 1.2, 0.9, k=(0.03, 0.03, 0.032), gloss=0.1)
    for i in range(8):  # reflective strip
        r.rect_(-0.92 + i * 0.23, 0.8, -0.81 + i * 0.23, 0.87, k=(0.6, 0.03, 0.03) if i % 2 else (0.8, 0.8, 0.8), gloss=0.6)
    both(lambda k: taillamp(r, [(k * 0.6, 0.62), (k * 0.92, 0.62), (k * 0.92, 0.74), (k * 0.6, 0.74)]))
    plate(r, 0.67)
    t = b.roof
    t.rect_(-2, -4, 2, 4, k=(0.62, 0.62, 0.61), gloss=0.4)
    t.rect_(-2, split, 2, 4, k=W, paint=1, gloss=0.8)
    m = Mesh()
    b.shell(m, -L / 2, split, w, 0.92, 2.9, r=0.03, end=0.02, crown=0.0)
    b.shell(m, 1.38, L / 2, 0.92, 0.45, 2.1, r=0.14, end=0.12, lean=0.06, crown=0.03, skew=lambda z: max(0, z - 1.25) * 0.36)
    m.box((-0.45, -3.0, 0.5), (0.45, 2.9, 0.92), parts["dark"])
    m.box((-0.95, -3.12, 0.42), (0.95, -3.05, 0.55), parts["dark"])
    m.box((-0.94, 3.04, 0.36), (0.94, 3.13, 0.62), lambda C, n: b.uv(C, n))
    for k in (1, -1):
        m.box((min(k * 0.6, k * 0.95), -0.9, 0.5), (max(k * 0.6, k * 0.95), 0.9, 0.8), parts["dark"])
        m.tube([(k * 0.86, 2.7, 1.85), (k * 1.12, 2.85, 1.8), (k * 1.12, 2.85, 1.4)], 0.014, parts["dark"], 6)
        m.tube([(k * 1.12, 2.83, 1.55), (k * 1.12, 2.88, 1.55)], [(0.08, 0.15), (0.08, 0.15)], parts["dark"], 10)
        for wy in (2.2, -1.95):
            m.wheel(k * 0.78, wy, 0.38, 0.24, parts["steelrim"], parts["tyre"], k)
    return m


# ---- scooters and tricycles
# wrists, ankles and hip joints of whoever rides
HAND, FOOT, HIP = (0.31, 0.17, 1.03), (0.14, 0.16, 0.36), (0.0, -0.26, 0.85)


def scooter(m, parts, rider=None, box=None):
    paint, dark, seat, steel, white, red = (parts[k] for k in ("paint", "dark", "seat", "steel", "lamp", "tail"))
    for y in (0.64, -0.6):
        m.wheel(0, y, 0.27, 0.11, parts["bikerim"], parts["tyre"], 0, 16)
    for k in (1, -1):  # fork, handlebar, mirrors
        m.tube([(k * 0.075, 0.64, 0.27), (k * 0.07, 0.5, 0.68)], 0.018, steel, 6)
        m.tube([(k * 0.05, 0.36, 0.99), (k * 0.2, 0.32, 1.03), (k * 0.36, 0.26, 1.0)], [0.016, 0.014, 0.018], dark, 6)
        m.tube([(k * 0.22, 0.33, 1.04), (k * 0.27, 0.36, 1.2)], 0.007, dark, 5)
        m.tube([(k * 0.29, 0.355, 1.24), (k * 0.29, 0.375, 1.24)], [(0.062, 0.04), (0.055, 0.035)], dark, 8)
        m.tube([(k * 0.16, -0.05, 0.4), (k * 0.17, -0.45, 0.46), (k * 0.1, -0.86, 0.78)], [(0.02, 0.05), (0.035, 0.1), (0.015, 0.03)], paint, 8)
    m.tube([(0, 0.88, 0.5), (0, 0.76, 0.6), (0, 0.6, 0.6), (0, 0.42, 0.5)], [(0.06, 0.012), (0.08, 0.02), (0.08, 0.02), (0.06, 0.012)], paint, 8)
    m.tube([(0, 0.52, 0.42), (0, 0.5, 0.62), (0, 0.44, 0.82), (0, 0.37, 0.98), (0, 0.31, 1.06)], [(0.11, 0.06), (0.17, 0.085), (0.15, 0.085), (0.11, 0.08), (0.06, 0.04)], paint, 10)
    m.tube([(0, 0.46, 0.45), (0, 0.43, 0.62), (0, 0.36, 0.82)], [(0.13, 0.05), (0.19, 0.06), (0.12, 0.05)], dark, 10)
    m.tube([(0, 0.5, 0.36), (0, 0.2, 0.3), (0, -0.05, 0.34)], [(0.12, 0.05), (0.15, 0.045), (0.13, 0.08)], dark, 8)
    m.tube([(0, 0.02, 0.45), (0, -0.2, 0.58), (0, -0.55, 0.66), (0, -0.88, 0.78)], [(0.1, 0.12), (0.15, 0.14), (0.13, 0.1), (0.04, 0.03)], paint, 10)
    m.tube([(0, 0.03, 0.72), (0, -0.12, 0.76), (0, -0.4, 0.77), (0, -0.6, 0.83), (0, -0.82, 0.86)], [(0.07, 0.03), (0.13, 0.045), (0.15, 0.05), (0.12, 0.045), (0.06, 0.02)], seat, 10)
    m.tube([(0.02, -0.05, 0.3), (0.02, -0.5, 0.3)], [(0.12, 0.09), (0.09, 0.08)], dark, 8)
    m.tube([(0.13, -0.15, 0.26), (0.16, -0.5, 0.3), (0.17, -0.82, 0.38)], [0.022, 0.05, 0.045], dark, 8)
    m.tube([(0.225, -0.5, 0.33), (0.225, -0.75, 0.39)], [(0.006, 0.03), (0.006, 0.03)], steel, 6)
    m.tube([(0, -0.78, 0.68), (0, -0.98, 0.5)], [(0.08, 0.01), (0.07, 0.008)], dark, 6)
    m.flat([(0.08, 0.535, 0.7), (-0.08, 0.535, 0.7), (-0.07, 0.475, 0.86), (0.07, 0.475, 0.86)], [white] * 4)
    m.flat([(-0.07, -0.9, 0.74), (0.07, -0.9, 0.74), (0.06, -0.9, 0.8), (-0.06, -0.9, 0.8)], [red] * 4)
    m.flat([(-0.09, -0.985, 0.5), (0.09, -0.985, 0.5), (0.09, -0.93, 0.6), (-0.09, -0.93, 0.6)], [parts["plate"]] * 4)
    if box:
        m.box((-0.22, -1.0, 0.92), (0.22, -0.55, 1.34), box)
        m.box((-0.225, -1.005, 1.27), (0.225, -0.545, 1.3), dark)
        m.box((-0.15, -0.95, 0.86), (0.15, -0.6, 0.92), dark)
    if rider:
        m.person(rider, parts["cloth"])
    return m


def tricycle(m, sheet, x, y, parts, rider, rng):
    """The sidecar rides on the right, away from the traffic."""
    scooter(m, parts, rider)
    paint, dark, steel = (parts[k] for k in ("paint", "dark", "steel"))
    b = Box(sheet, x, y, 2.1, 1.0, 1.75, low=0.2)  # the cab's own patch, drawn about its middle
    cx, cy = 0.86, -0.12

    def uv(C, n):
        return b.uv(C - (cx, cy, 0), n)

    v = b.side
    v.rect_(-2, 0, 2, 3, k=W, paint=1, gloss=0.8)
    v.fill([(-0.95, 0.4), (0.95, 0.5), (0.95, 0.62), (-0.95, 0.5)], (0.75, 0.6, 0.12), gloss=0.7)
    v.fill([(-0.95, 0.55), (0.95, 0.68), (0.95, 0.74), (-0.95, 0.62)], (0.7, 0.7, 0.7), gloss=0.7)
    v.fill([(-0.72, 0.84), (0.42, 0.84), (0.24, 1.42), (-0.72, 1.42)], (0.02, 0.02, 0.022), gloss=0.05, round_=0.05)
    people_inside(v, [-0.34], 0.82, np.random.default_rng(8), False)
    v.line([(-0.72, 0.84), (0.42, 0.84), (0.24, 1.42), (-0.72, 1.42)], 0.03, CHROME, 1, paint=0, gloss=1, closed=True, round_=0.05)
    f = b.front
    f.rect_(-2, 0, 2, 3, k=W, paint=1, gloss=0.8)
    f.rect_(-0.36, 0.86, 0.36, 1.42, k=(0.12, 0.14, 0.15), gloss=1, round_=0.05)
    f.rect_(-0.3, 0.5, 0.3, 0.62, k=(0.75, 0.74, 0.68), gloss=0.3, round_=0.02)
    for i in range(3):
        f.rect_(-0.16 + i * 0.12, 0.52, -0.08 + i * 0.12, 0.6, k=(0.08, 0.1, 0.3), gloss=0.3, round_=0.02)
    f.disc(0, 0.74, 0.05, k=(0.8, 0.82, 0.84), gloss=1, lamp=0.6)
    r = b.rear
    r.rect_(-2, 0, 2, 3, k=W, paint=1, gloss=0.8)
    r.rect_(-0.32, 1.02, 0.32, 1.4, k=(0.03, 0.03, 0.033), gloss=0.6, round_=0.05)
    r.rect_(-0.3, 0.56, 0.3, 0.78, k=(0.72, 0.55, 0.1), gloss=0.5, round_=0.03)
    both(lambda k: taillamp(r, [(k * 0.3, 0.42), (k * 0.4, 0.42), (k * 0.4, 0.5), (k * 0.3, 0.5)]))
    t = b.roof
    t.rect_(-2, -3, 2, 3, k=W, paint=1, gloss=0.5)
    # the tub, its upper part leaning back at the front
    ys = np.array([-0.95, -0.93, -0.86, -0.4, 0.1, 0.5, 0.8, 0.93, 0.98])
    P = []
    for q in ys:
        e = 0.4 - 0.10 * max(0, (q - 0.6) / 0.38) ** 2 - (0.04 if q < -0.9 else 0)
        top = 1.5 if q < 0.3 else 1.5 - (q - 0.3) * 1.05
        z0 = 0.3 + 0.16 * max(0, (q - 0.6) / 0.38) ** 2
        half = [(e - 0.06, z0), (e, z0 + 0.06), (e, 0.84), (e - 0.03, max(0.86, top - 0.06)), (e - 0.1, max(0.88, top)), (0, max(0.9, top + 0.02))]
        P.append([(a + cx, q + cy, c) for a, c in half] + [(-a + cx, q + cy, c) for a, c in half[-2::-1]])
    m.grid(np.array(P), uv)
    for row, s in ((P[0], -1), (P[-1], 1)):
        row = np.array(row)
        mid = row.mean(0)
        for a, c in zip([*row], [*row[1:], row[0]]):
            tri = [mid, c, a] if s > 0 else [mid, a, c]
            T = uv(np.array([*tri, tri[0]]), np.array([0, s, 0.0]))[1]
            m.i += [m.add(p, (0, s, 0), q) for p, q in zip(tri, T)]
    # one roof over cab and driver
    R = [[(a, q, z + 0.04 * math.sin((q + 1.1) / 2.0 * math.pi)) for a, z in ((1.34, 1.6), (1.3, 1.66), (0.5, 1.7), (-0.3, 1.68), (-0.38, 1.62))] for q in np.linspace(-1.12, 0.62, 5)]
    m.grid(np.array(R), lambda C, n: ("p", [paint] * 4))
    m.grid(np.array(R) - (0, 0, 0.03), lambda C, n: ("d", [dark] * 4), flip=True)
    for p in ((-0.3, 0.5), (-0.3, -1.0), (0.48, 0.42)):
        m.tube([(p[0], p[1], 0.55 if p[0] < 0 else 1.2), (p[0], p[1], 1.66)], 0.014, steel, 6)
    m.wheel(1.36, -0.45, 0.25, 0.1, parts["bikerim"], parts["tyre"], 1, 16)
    m.tube([(1.38, -0.8, 0.34), (1.38, -0.62, 0.53), (1.38, -0.28, 0.53), (1.38, -0.1, 0.34)], [(0.07, 0.012)] * 4, paint, 8)
    m.box((0.1, -0.5, 0.3), (0.5, -0.42, 0.35), steel)
    m.box((0.1, 0.2, 0.3), (0.5, 0.28, 0.35), steel)
    return m
