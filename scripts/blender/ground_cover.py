"""Finds the open ground a district leaves blank and says what covers it.

OpenStreetMap has no surface for many lots, yards and car parks. This works on a 2 m grid: everything
the builder draws at ground level is marked, what stays open (at least 10 m wide) is cut into lots, and
each lot is given the cover that satellite data shows there (landcover/<district>.json, made by
scripts/landcover/bake_landcover.py). Plain numpy, no Blender: `python3 ground_cover.py` runs a self-check.
"""

import json
import math

import numpy as np

STEP = 2.0
PAVED, GRASS, TREES, SOIL, WATER, PARKING = range(6)
MIN_LOT = 260.0  # m2: smaller gaps keep the plain ground
MIN_SOIL_LOT = 1500.0  # red house roofs look like bare soil from space, so small "soil" lots are not trusted


class Grid:
    """A boolean 2 m raster over the district; cell [row, col] is centred on x0 + col, y0 + row."""

    def __init__(self, x0, y0, x1, y1):
        self.x0, self.y0 = x0, y0
        self.w, self.h = int((x1 - x0) / STEP), int((y1 - y0) / STEP)
        self.used = np.zeros((self.h, self.w), bool)

    def fill(self, ring):
        """Mark the cells whose centre is inside a polygon."""
        pts = (np.asarray(ring, float) - (self.x0, self.y0)) / STEP - 0.5
        r0, r1 = max(0, math.ceil(pts[:, 1].min())), min(self.h - 1, math.floor(pts[:, 1].max()))
        c0, c1 = max(0, math.ceil(pts[:, 0].min())), min(self.w - 1, math.floor(pts[:, 0].max()))
        if r1 < r0 or c1 < c0:
            return
        rows, cols = np.arange(r0, r1 + 1), np.arange(c0, c1 + 1)
        inside = np.zeros((len(rows), len(cols)), bool)
        for (ax, ay), (bx, by) in zip(pts, np.roll(pts, -1, axis=0)):
            hit = (ay > rows) != (by > rows)
            if hit.any():
                x = ax + (rows[hit] - ay) * (bx - ax) / (by - ay)
                inside[hit] ^= cols[None, :] < x[:, None]
        self.used[r0:r1 + 1, c0:c1 + 1] |= inside

    def line(self, pts, width):
        """Mark a street or channel of this width."""
        h = max(width / 2, STEP * 0.75)
        for (ax, ay), (bx, by) in zip(pts, pts[1:]):
            L = math.hypot(bx - ax, by - ay)
            if L < 0.01:
                continue
            ux, uy = (bx - ax) / L * h, (by - ay) / L * h
            e = min(1.0, 2.0 / h)  # a little past both ends, so bends leave no slits
            self.fill([(ax - uy - ux * e, ay + ux - uy * e), (ax + uy - ux * e, ay - ux - uy * e),
                       (bx + uy + ux * e, by - ux + uy * e), (bx - uy + ux * e, by + ux + uy * e)])

    def cell(self, x, y):
        r, c = int((y - self.y0) / STEP), int((x - self.x0) / STEP)
        return (r, c) if 0 <= r < self.h and 0 <= c < self.w else None

    def cells(self, xy):
        """Row and column arrays of points inside the grid."""
        return ((xy[:, 1] - self.y0) / STEP).astype(int), ((xy[:, 0] - self.x0) / STEP).astype(int)

    def blank(self):
        """An empty grid of the same size and place."""
        # half a cell more, so that rounding cannot lose the last row or column
        return Grid(self.x0, self.y0, self.x0 + (self.w + 0.5) * STEP, self.y0 + (self.h + 0.5) * STEP)

    def is_used(self, x, y):
        at = self.cell(x, y)
        return at is None or bool(self.used[at])


def box_sum(a, r):
    """Sum over the (2r+1) square around each cell."""
    p = np.pad(a.astype(np.float32), r + 1)[:, :]
    c = p.cumsum(0, dtype=np.float64).cumsum(1)
    k = 2 * r + 1
    return (c[k:, k:] - c[:-k, k:] - c[k:, :-k] + c[:-k, :-k])[: a.shape[0], : a.shape[1]]


def dilate(m, r):
    return box_sum(m, r) > 0.5


def opened(m, r):
    """The parts of a mask that a (2r+1) square fits in."""
    return dilate(box_sum(m, r) > (2 * r + 1) ** 2 - 0.5, r) & m


def components(mask):
    """4-connected pieces of a mask, as (rows, cols) arrays."""
    h, w = mask.shape
    todo = np.zeros((h + 2, w + 2), bool)
    todo[1:-1, 1:-1] = mask
    flat, W = bytearray(todo.tobytes()), w + 2
    out = []
    for start in np.flatnonzero(todo).tolist():
        if not flat[start]:
            continue
        flat[start] = 0
        piece, i = [start], 0
        while i < len(piece):
            p = piece[i]
            i += 1
            for q in (p + 1, p - 1, p + W, p - W):
                if flat[q]:
                    flat[q] = 0
                    piece.append(q)
        a = np.array(piece)
        out.append((a // W - 1, a % W - 1))
    return out


def outline(mask):
    """Outer edge of a mask as a counter-clockwise ring of cell corners (holes are ignored)."""
    m = np.pad(mask, 1)
    nxt = {}
    for dr, dc, a, b in ((-1, 0, (0, 0), (0, 1)), (0, 1, (0, 1), (1, 1)), (1, 0, (1, 1), (1, 0)), (0, -1, (1, 0), (0, 0))):
        rows, cols = np.nonzero(m & ~np.roll(m, (-dr, -dc), (0, 1)))
        for r, c in zip(rows.tolist(), cols.tolist()):
            nxt.setdefault((r + a[0] - 1, c + a[1] - 1), []).append((r + b[0] - 1, c + b[1] - 1))
    best, best_area = None, 0.0
    while nxt:
        start = next(iter(nxt))
        ring, at, came = [], start, None
        while at in nxt:
            outs = nxt[at]
            pick = 0
            if len(outs) > 1 and came:  # two corners touch: keep to the same piece
                d = (at[0] - came[0], at[1] - came[1])
                pick = next((i for i, o in enumerate(outs) if (o[0] - at[0], o[1] - at[1]) == (d[1], -d[0])), 0)
            to = outs.pop(pick)
            if not outs:
                del nxt[at]
            ring.append(at)
            came, at = at, to
            if at == start:
                break
        area = sum(p[1] * q[0] - q[1] * p[0] for p, q in zip(ring, ring[1:] + ring[:1])) / 2
        if area > best_area:
            best, best_area = ring, area
    return best


def soften(ring):
    """Corner points of a raster outline, thinned and rounded off so the edge reads as a natural line."""
    pts = [tuple(p) for p in ring]
    keep = [p for i, p in enumerate(pts)
            if (p[0] - pts[i - 1][0]) * (pts[(i + 1) % len(pts)][1] - p[1])
            != (p[1] - pts[i - 1][1]) * (pts[(i + 1) % len(pts)][0] - p[0])]
    mid = []
    for a, b in zip(keep, keep[1:] + keep[:1]):  # staircases become slopes, long straight edges stay
        L = abs(b[0] - a[0]) + abs(b[1] - a[1])
        for t in ((0.5,) if L <= 3 else (0.7 / L, 1 - 0.7 / L)):
            mid.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))

    def rdp(seq):
        if len(seq) < 3:
            return seq
        a, b = np.array(seq[0]), np.array(seq[-1])
        d, v = b - a, np.array(seq[1:-1]) - a
        L = math.hypot(*d)
        off = np.abs(d[0] * v[:, 1] - d[1] * v[:, 0]) / L if L > 1e-9 else np.hypot(v[:, 0], v[:, 1])
        i = int(off.argmax())
        return [seq[0], seq[-1]] if off[i] < 0.8 else rdp(seq[: i + 2])[:-1] + rdp(seq[i + 1:])

    half = len(mid) // 2
    thin = rdp(mid[: half + 1])[:-1] + rdp(mid[half:] + mid[:1])[:-1]
    if len(thin) < 3:
        return mid
    out = []
    for a, b in zip(thin, thin[1:] + thin[:1]):  # round each corner by at most 1.5 cells
        t = min(0.25, 1.5 / max(0.01, math.hypot(b[0] - a[0], b[1] - a[1])))
        out += [(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k) for k in (t, 1 - t)]
    return out


def load_cover(path, grid, local):
    """The satellite cover sampled on the 2 m grid, with the 10 m squares smoothed into soft edges."""
    with open(path) as f:
        d = json.load(f)
    a = np.array([[int(ch) for ch in row] for row in d["rows"]], np.uint8)
    s, w, n, e = d["bounds"]
    (wx, sy), (ex, ny) = local(s, w), local(n, e)
    ys, xs = grid.y0 + (np.arange(grid.h) + 0.5) * STEP, grid.x0 + (np.arange(grid.w) + 0.5) * STEP
    r = np.clip(((ny - ys) / (ny - sy) * a.shape[0]).astype(int), 0, a.shape[0] - 1)
    c = np.clip(((xs - wx) / (ex - wx) * a.shape[1]).astype(int), 0, a.shape[1] - 1)
    return a[r][:, c]


def is_strip(lot, grid, lanes):
    """Whether a lot is a long narrow strip with a driveway (lanes) along most of its edge."""
    rows, cols = grid.cells(lot["spots"])
    r0, c0 = max(0, rows.min() - 4), max(0, cols.min() - 4)
    here = np.zeros((min(grid.h, rows.max() + 5) - r0, min(grid.w, cols.max() + 5) - c0), bool)
    here[rows - r0, cols - c0] = True
    rim = dilate(here, 2) & ~here
    if 2 * lot["area"] / (rim.sum() / 2 * STEP) > 20:  # mean width
        return False
    near = dilate(lanes.used[r0:r0 + here.shape[0], c0:c0 + here.shape[1]], 1)
    return bool(near[rim].mean() >= 0.55)


def lots(grid, cover, lanes=None):
    """The open lots: dicts with kind, ring (x, y), area and spots (cell centres, for planting).
    lanes: a grid of driveways; where they run side by side with only narrow gaps, that is a car park."""
    kind = np.full(cover.shape, 255, np.uint8)
    hidden = grid.used if lanes is None else grid.used | lanes.used
    packed = np.zeros_like(hidden)
    if lanes is not None:
        closed = ~dilate(~dilate(lanes.used, 3), 3)  # gaps up to 12 m between driveways
        packed = opened(closed & (box_sum(lanes.used, 10) > 0.26 * 21 ** 2) & ~grid.used, 3)
        kind[packed] = PARKING
    free = opened(~hidden & ~packed & (cover != WATER), 2)
    for rows, cols in components(free):
        area = len(rows) * STEP * STEP
        if area < MIN_LOT:
            continue
        r0, r1, c0, c1 = rows.min(), rows.max() + 1, cols.min(), cols.max() + 1
        here = np.zeros((r1 - r0, c1 - c0), bool)
        here[rows - r0, cols - c0] = True
        got = cover[r0:r1, c0:c1].copy()
        if area < MIN_SOIL_LOT:
            got[got == SOIL] = PAVED
        share = np.bincount(got[here], minlength=4)[:4] / len(rows)
        if share.max() >= 0.7:  # mostly one thing: one surface, no confetti
            new = np.full(here.shape, share.argmax(), np.uint8)
        else:
            new = np.stack([box_sum(here & (got == k), 5) for k in range(4)]).argmax(0).astype(np.uint8)
        kind[r0:r1, c0:c1][here] = new[here]
    out = []
    for k in (PAVED, GRASS, TREES, SOIL, PARKING):
        for rows, cols in components(kind == k):
            area = len(rows) * STEP * STEP
            if area < 120:
                continue
            r0, c0 = max(0, rows.min() - 3), max(0, cols.min() - 3)
            sub = np.zeros((min(grid.h, rows.max() + 4) - r0, min(grid.w, cols.max() + 4) - c0), bool)
            sub[rows - r0, cols - c0] = True
            # run on under the streets, kerbs and walls around it, and a little into other lots, so no gap shows
            under = hidden[r0:r0 + sub.shape[0], c0:c0 + sub.shape[1]]
            grown = dilate(sub, 1) | (dilate(sub, 2) & under)
            ring = soften(outline(grown))
            xy = [(grid.x0 + (c0 + c) * STEP, grid.y0 + (r0 + r) * STEP) for r, c in ring]
            spots = np.stack([grid.x0 + (cols + 0.5) * STEP, grid.y0 + (rows + 0.5) * STEP], 1)
            out.append({"kind": k, "ring": xy, "area": area, "spots": spots})
    out.sort(key=lambda lot: -lot["area"])
    return out


if __name__ == "__main__":
    g = Grid(0, 0, 200, 100)
    g.fill([(0, 0), (40, 0), (40, 100), (0, 100)])
    g.line([(100, 0), (100, 100)], 10)
    cov = np.zeros((g.h, g.w), np.uint8)
    cov[:, 52:] = GRASS
    got = lots(g, cov)
    assert [lot["kind"] for lot in got] == [GRASS, PAVED], got
    assert abs(got[0]["area"] - 9400) < 300 and abs(got[1]["area"] - 5500) < 300, [lot["area"] for lot in got]
    for lot in got:
        a = sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(lot["ring"], lot["ring"][1:] + lot["ring"][:1])) / 2
        assert lot["area"] < a < lot["area"] * 1.25, (a, lot["area"])
    print("ok")
