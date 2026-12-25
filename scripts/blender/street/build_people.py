"""Shapes and dresses the people of the street: public/models/street/people.glb.

    MAKEHUMAN_DATA=.../makehuman/data python scripts/blender/street/build_people.py   (needs bpy and numpy)

Each figure comes twice: close up (about 3,000 triangles) and light (about 500, name ending in -far). All are 1.65 m tall, so that
one set of joints serves the walk. Every corner has
a colour with the shade of folds and limbs baked in; its fourth number says what may be recoloured per person:
0 as it is, 0.25 skin, 0.5 top, 0.75 trousers or skirt. LIMB: how far the corner follows the leg (right negative), the shin,
the arm (right negative) and the forearm, for the walk in people.ts.
"""
import math
import os
import sys

import bpy
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import human as H  # noqa: E402

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../../public/models/street")
HEIGHT = 1.65
OWN, SKIN, TOP, BOTTOM = 0.0, 0.25, 0.5, 0.75
X, Y, Z = (1, 0, 0), (0, 1, 0), (0, 0, 1)
PALM = (0.39, -0.44, -0.81)  # across the palm of the base mesh's left hand, from first finger to little finger
BROWN = (0.42, 0.235, 0.145)
HAIR = (0.014, 0.011, 0.01)


def curl(amount):
    """Fingers bent towards the palm."""
    t = {}
    for s in "LR":
        side = 1 if s == "L" else -1
        axis = (PALM[0] * side, PALM[1], PALM[2])
        for i in range(2, 6):
            for k in range(1, 4):
                t[f"finger{i}-{k}.{s}"] = [(axis, amount * side)]
    return t


class Figure:
    """A posed body in our space with its bone weights, ready to be dressed."""

    def __init__(self, sex, turns=None, height=HEIGHT, **build):
        v = H.body(sex, **build)
        B = H.BASE
        v, joints = H.pose(v, turns if turns is not None else STAND)
        up = H.upright(v, height)
        self.v = up(v)
        self.j = {b: up(p) for b, p in joints.items()}
        self.lead = np.array([b for b in B.order])[B.w.argmax(1)]
        self.sex = sex
        self.parts = []  # (corners, faces, colour, code, triangles close up, far)
        col = lambda names: B.w[:, [i for i, b in enumerate(B.order) if any(b.startswith(n) for n in names)]].sum(1)
        self.w = {
            "leg": {s: col([f"{b}{s}" for b in ("upperleg01.", "upperleg02.", "lowerleg01.", "lowerleg02.", "foot.")] + [f"toe{i}-{k}.{s}" for i in range(1, 6) for k in range(1, 4)]) for s in "LR"},
            "shin": col(["lowerleg", "foot.", "toe"]),
            "arm": {s: col([f"{b}{s}" for b in ("upperarm01.", "upperarm02.", "lowerarm01.", "lowerarm02.", "wrist.")] + [f"metacarpal{i}.{s}" for i in range(1, 5)] + [f"finger{i}-{k}.{s}" for i in range(1, 6) for k in range(1, 4)]) for s in "LR"},
            "fore": col(["lowerarm", "wrist", "metacarpal", "finger"]),
            "head": col(["head", "jaw", "oris", "orbi", "ocul", "levator", "temporal", "risor", "special", "eye", "tongue"]),
            "neck": col(["neck"]),
        }
        self.limb = np.stack([self.w["leg"]["L"] - self.w["leg"]["R"], self.w["shin"], self.w["arm"]["L"] - self.w["arm"]["R"], self.w["fore"]], 1)

    def faces(self, group, keep):
        c = self.v
        return [f for f in H.BASE.groups[group] if keep(c[f].mean(0), f)]

    def add(self, v, faces, colour, code, near, far, limb=None):
        ids = np.unique(np.concatenate([np.array(f) for f in faces]))
        at = {i: k for k, i in enumerate(ids)}
        col = np.asarray(colour, float)
        if col.ndim == 1:
            col = np.repeat(col[None], len(ids), 0)
        elif len(col) != len(ids):
            col = col[ids]
        self.parts.append((v[ids], [[at[i] for i in f] for f in faces], col, code, near, far, (self.limb if limb is None else limb)[ids]))

    def off(self, faces, d, base=None):
        """The figure's corners moved out along the normals of these faces."""
        v = self.v if base is None else base
        return v + H.normals(v, faces) * (np.asarray(d)[:, None] if np.ndim(d) else d)

    # ---- body
    def skin(self, sleeve, leg, collar, near=900, far=120, shoes=True):
        """Head, neck and what the clothes leave bare. `sleeve`: share of the arm that is covered; `leg`: height below which legs show."""
        w = self.w
        arm = w["arm"]["L"] + w["arm"]["R"]
        reach = self.along_arm()

        def shown(c, f):
            i = f[0]
            if w["head"][i] + w["neck"][i] > 0.5 or c[2] > collar(c) - 0.025:
                return True
            if arm[i] > 0.4:
                return reach[f].mean() > sleeve - 0.04
            return c[2] < leg + 0.04 and not (shoes and c[2] < 0.05)

        fs = self.faces("body", shown)
        col = np.repeat(np.array(BROWN)[None], len(self.v), 0)
        self.paint_face(col)
        head = [f for f in fs if w["head"][f[0]] + w["neck"][f[0]] > 0.5]
        self.add(self.v, head, col, SKIN, near, far)
        rest = [f for f in fs if w["head"][f[0]] + w["neck"][f[0]] <= 0.5]
        if rest:
            self.add(self.v, rest, col, SKIN, 460, 64)
        eyes = H.BASE.groups["helper-l-eye"] + H.BASE.groups["helper-r-eye"]
        white = np.repeat(np.array([[0.5, 0.47, 0.44]]), len(self.v), 0)
        ids = np.unique(np.concatenate([np.array(f) for f in eyes]))
        front = self.v[ids, 1].max()
        white[ids[self.v[ids, 1] > front - 0.006]] = (0.02, 0.012, 0.01)
        self.add(self.v, eyes, white, OWN, 60, 0)
        self.brows()

    def brows(self):
        """Two thin strips laid on the skin over the eyes, which would be lost when the head is thinned."""
        face = self.v[(self.w["head"] > 0.5) & (self.v[:, 1] > self.j["eye.L"][1])]
        for s in "LR":
            eye = self.j[f"eye.{s}"]
            k = np.sign(eye[0])
            v = []
            for t in np.linspace(-0.4, 1, 6):
                x, z = eye[0] + k * t * 0.021, eye[2] + 0.0205 + 0.004 * math.sin(max(t, 0) * 2.4) - 0.002 * abs(t)
                for dz in (-0.0032, 0.0032 - 0.002 * max(t, 0)):
                    d = (face[:, 0] - x) ** 2 + (face[:, 2] - z - dz) ** 2
                    near = d.argsort()[:3]
                    v.append((x, face[near, 1].mean() + 0.0022, z + dz))
            fs = [[2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2] for i in range(5)]
            fs = [f[::-1] for f in fs] if k < 0 else fs
            self.parts.append((np.array(v), fs, np.repeat([[0.03, 0.02, 0.016]], len(v), 0), OWN, 0, -1, np.zeros((len(v), 4))))

    def along_arm(self):
        """0 at the shoulder, 1 at the wrist, 0.5 or so at the elbow."""
        out = np.zeros(len(self.v))
        for s in "LR":
            a, b, c = (self.j[f"{n}.{s}"] for n in ("upperarm01", "lowerarm01", "wrist"))
            la, lb = np.linalg.norm(b - a), np.linalg.norm(c - b)
            t1 = np.clip((self.v - a) @ (b - a) / la**2, 0, 1) * la
            t2 = np.clip((self.v - b) @ (c - b) / lb**2, 0, 1.4) * lb
            on = self.w["arm"][s] > 0.25
            t = np.where(self.w["fore"] > 0.5, la + t2, t1) / (la + lb)
            out[on] = t[on]
        return out

    def paint_face(self, col):
        """Lips, found by the bones that move them."""
        lip = np.array([self.lead[i].startswith("oris") for i in range(len(self.v))])
        mouth = self.v[lip].mean(0) if lip.any() else np.zeros(3)
        near = (np.abs(self.v[:, 0]) < 0.026) & (np.abs(self.v[:, 2] - mouth[2]) < 0.0095) & (self.v[:, 1] > mouth[1] - 0.012) & (self.w["head"] > 0.5)
        col[near] = np.array((0.33, 0.12, 0.09))

    # ---- hair
    def scalp(self, thick=0.014, low=0.0, near=260, far=60, colour=HAIR):
        """Short hair: the skull's own skin, lifted and evened out. `low`: how far down the neck and sides."""
        eye = (self.j["eye.L"] + self.j["eye.R"]) / 2
        back = self.v[self.w["head"] > 0.5][:, 1].min()

        def on(c, f):
            if self.w["head"][f].min() < 0.4 and c[2] < eye[2] - 0.03:
                return False
            y = (c[1] - back) / (eye[1] + 0.03 - back)  # 0 at the back of the head, 1 at the brow
            line = eye[2] + 0.052 if y > 0.78 else eye[2] - 0.02 if y > 0.5 else eye[2] - 0.055 - low
            return c[2] > line

        fs = self.faces("body", on)
        ids = np.unique(np.concatenate([np.array(f) for f in fs]))
        top = np.clip((self.v[:, 2] - eye[2]) / 0.1, 0, 1)
        v = self.off(fs, thick * (0.55 + 0.75 * top))
        v = H.smooth(v, fs, ids, 3)
        self.add(v, fs, colour, OWN, near, far)

    def long_hair(self, length, colour=HAIR):
        """Hair that falls straight to `length` (m above the ground) down the neck and back."""
        self.scalp(0.017, 0.03, 260, 60, colour)
        eye = (self.j["eye.L"] + self.j["eye.R"]) / 2
        head = self.v[self.w["head"] > 0.5]
        back = head[:, 1].min()
        spine = self.v[(self.w["head"] < 0.1) & (np.abs(self.v[:, 0]) < 0.05)]
        rings = []
        for t in np.linspace(0, 1, 7):
            z = length + (eye[2] + 0.02 - length) * t
            row = spine[np.abs(spine[:, 2] - z) < 0.025]
            skin = row[:, 1].min() if len(row) and z < self.j["neck01"][2] + 0.05 else back + 0.035
            y = min(skin - 0.012, back + 0.03) if z > self.j["neck01"][2] else skin - 0.016
            rings.append(((0, y + 0.03 * max(0, t - 0.7), z), 0.062 + 0.024 * min(1, t * 2.2) - 0.16 * max(0, t - 0.72), 0.02 + 0.02 * t, X, Y))
        self.solid(rings, colour, near=0, far=50, n=12)

    # ---- clothes
    def loosen(self, v, ids, r_min):
        """Trouser legs: at least this wide about the leg's own axis (r_min of the height)."""
        for s, k in (("L", -1), ("R", 1)):
            hip, knee, foot = (self.j[f"{b}.{s}"] for b in ("upperleg01", "lowerleg01", "foot"))
            on = [i for i in ids if v[i, 0] * k > 0 and self.w["leg"][s][i] > 0.4]
            p = v[on]
            t1 = np.clip((p - hip) @ (knee - hip) / ((knee - hip) @ (knee - hip)), 0, 1)
            t2 = np.clip((p - knee) @ (foot - knee) / ((foot - knee) @ (foot - knee)), 0, 1.3)
            low = self.w["shin"][on] > 0.5
            axis = np.where(low[:, None], knee + (foot - knee) * t2[:, None], hip + (knee - hip) * t1[:, None])
            d = p - axis
            r = np.linalg.norm(d, axis=1)
            far = np.where(low, 1 + t2, t1)
            want = np.array([r_min(q) for q in far])
            v[on] = axis + d * np.maximum(1, want / np.maximum(r, 1e-4))[:, None]
        return v

    def bottoms(self, hem, r_min, colour=(1, 1, 1), waist=None, ease=0.012, near=620, far=100, code=BOTTOM):
        waist = waist or self.j["spine05"][2] + 0.1
        arm = self.w["arm"]["L"] + self.w["arm"]["R"]
        fs = self.faces("helper-tights", lambda c, f: hem < c[2] < waist and arm[f].max() < 0.3)
        ids = np.unique(np.concatenate([np.array(f) for f in fs]))
        v = self.off(fs, ease)
        v = self.loosen(v, ids, r_min)
        v = H.smooth(v, fs, ids, 4)
        v = self.folds(v, fs, ids, 0.0035, 38)
        self.add(v, fs, colour, code, near, far)

    def top(self, hem, sleeve, collar, ease=0.014, flare=0.02, colour=(1, 1, 1), near=700, far=110, tuck=False, code=TOP):
        arm = self.w["arm"]["L"] + self.w["arm"]["R"]
        reach = self.along_arm()
        fs = self.faces("helper-tights", lambda c, f: (c[2] > hem and c[2] < collar(c) and arm[f].min() < 0.4) or (arm[f].min() >= 0.4 and reach[f].mean() < sleeve))
        ids = np.unique(np.concatenate([np.array(f) for f in fs]))
        waist = self.j["spine04"][2]
        chest = self.j["spine01"][2]
        fall = np.clip((chest - self.v[:, 2]) / max(chest - hem, 0.01), 0, 1) * (arm < 0.4)
        d = ease + (0 if tuck else flare * fall) + 0.012 * np.clip(arm, 0, 1) * np.clip(reach / max(sleeve, 0.1), 0, 1)
        v = self.off(fs, d)
        body = [i for i in ids if arm[i] < 0.5 and v[i, 2] < chest + 0.05]
        v = H.smooth(v, fs, body, 10)
        v = H.smooth(v, fs, ids, 2)
        if not tuck:  # cloth hangs straight down from the widest point
            y0 = v[body, 1].mean()
            for i in body:
                if v[i, 2] < waist + 0.1:
                    v[i, 1] += (0.012 if v[i, 1] > y0 else -0.006)
        v = self.folds(v, fs, ids, 0.004, 30)
        self.add(v, fs, colour, code, near, far)

    def folds(self, v, fs, ids, depth, tight):
        """Soft diagonal creases."""
        n = H.normals(v, fs)
        p = v[ids]
        a = np.sin(p[:, 2] * tight + p[:, 0] * tight * 0.9 + np.sin(p[:, 1] * 21 + p[:, 2] * 9) * 1.6)
        b = np.sin(p[:, 2] * tight * 0.55 - p[:, 0] * tight * 1.3 + p[:, 1] * 17 + 1.7)
        v = v.copy()
        v[ids] += n[ids] * (depth * (a * 0.6 + b * 0.6))[:, None]
        return v

    def skirt(self, hem, near=360, far=90, colour=(1, 1, 1)):
        fs = self.faces("helper-skirt", lambda c, f: c[2] > hem)
        ids = np.unique(np.concatenate([np.array(f) for f in fs]))
        v = self.off(fs, 0.012)
        v = self.folds(v, fs, ids, 0.006, 6)
        limb = self.limb.copy()
        limb[:, 0] *= 0.35  # a skirt sways with the legs without splitting
        limb[:, 1] = 0
        self.add(v, fs, colour, BOTTOM, near, far, limb)
        self.add(self.off(fs, 0.004), [f[::-1] for f in fs], np.asarray(colour) * 0.35, BOTTOM, near // 3, 0, limb)

    def helmet(self, colour, visor=(0.02, 0.022, 0.025)):
        head = self.v[self.w["head"] > 0.5]
        lo, hi = head.min(0), head.max(0)
        c = (lo + hi) / 2
        y, top = c[1] - 0.012, hi[2] + 0.028
        rings = [(c[2] - 0.085, 0.082, 0.1), (c[2] - 0.05, 0.108, 0.128), (c[2] + 0.02, 0.122, 0.145), (top - 0.055, 0.112, 0.132), (top - 0.018, 0.078, 0.095), (top, 0.03, 0.036)]
        n, v, fs = 16, [], []
        for z, a, b in rings:
            v += [(math.cos(i / n * 2 * math.pi) * a, y + math.sin(i / n * 2 * math.pi) * b, z) for i in range(n)]
        front = lambda k, i: k in (0, 1, 2) and abs((i + 0.5) / n - 0.25) < 0.16  # the open face, closed by the visor
        for k in range(len(rings) - 1):
            for i in range(n):
                q = [k * n + i, k * n + (i + 1) % n, (k + 1) * n + (i + 1) % n, (k + 1) * n + i]
                if not front(k, i):
                    fs.append(q)
        fs.append([(len(rings) - 1) * n + i for i in range(n)])
        v = np.array(v)
        limb = np.zeros((len(v), 4))
        self.parts.append((v, fs, np.repeat([colour], len(v), 0), OWN, 0, 0, limb))
        self.parts.append((v, [[k * n + i, k * n + (i + 1) % n, (k + 1) * n + (i + 1) % n, (k + 1) * n + i] for k in range(1, 3) for i in range(n) if front(k, i)], np.repeat([visor], len(v), 0), OWN, 0, 0, limb))

    def still_arm(self):
        """The right arm holds something up and does not swing."""
        for part in self.parts:
            part[6][:, 2:] *= part[6][:, 2:3] >= 0

    def shoes(self, colour, top=0.075, thick=0.007, near=200, far=50):
        fs = self.faces("helper-tights", lambda c, f: c[2] < top)
        ids = np.unique(np.concatenate([np.array(f) for f in fs]))
        v = self.off(fs, thick)
        v = H.smooth(v, fs, ids, 2)
        v[ids, 2] = np.maximum(v[ids, 2], 0)
        self.add(v, fs, colour, OWN, near, far)

    def solid(self, rings, colour, limb=(0, 0, 0, 0), near=0, far=0, code=OWN, n=10, caps=True):
        """A shape through oval rings: (centre, half width along a, half width along b, a, b)."""
        v, fs = [], []
        for c, ra, rb, a, b in rings:
            for i in range(n):
                t = i / n * 2 * math.pi
                q = 0.8  # between an oval and a box
                ca, sa = np.sign(math.cos(t)) * abs(math.cos(t)) ** q, np.sign(math.sin(t)) * abs(math.sin(t)) ** q
                v.append(np.array(c) + np.array(a) * ra * ca + np.array(b) * rb * sa)
        for k in range(len(rings) - 1):
            for i in range(n):
                fs.append([k * n + i, k * n + (i + 1) % n, (k + 1) * n + (i + 1) % n, (k + 1) * n + i])
        if caps:
            fs.append(list(range(n))[::-1])
            fs.append([(len(rings) - 1) * n + i for i in range(n)])
        v = np.array(v)
        self.parts.append((v, fs, np.repeat(np.array(colour, float)[None], len(v), 0), code, near, far, np.repeat(np.array(limb, float)[None], len(v), 0)))


# arms down by the sides, elbows a little bent
STAND = {"upperarm01.L": [(Z, -0.56), (X, 0.10)], "upperarm01.R": [(Z, 0.56), (X, 0.10)], "lowerarm01.L": [(X, 0.42), (Z, -0.1)], "lowerarm01.R": [(X, 0.42), (Z, 0.1)],
         "upperleg01.L": [(Z, -0.055)], "upperleg01.R": [(Z, 0.055)], **curl(0.3)}


def tee_collar(f):
    n = f.j["neck01"]
    return lambda c: n[2] + 0.035 - max(0.0, c[1] - n[1]) * 0.75


def finish(name, fig, far):
    """Joins the parts, thins them, bakes the shade and returns arrays."""
    obs = []
    for v, fs, col, code, near_n, far_n, limb in fig.parts:
        want = far_n if far else near_n
        if far and (want < 0 or (want == 0 and near_n != 0)):
            continue
        me = bpy.data.meshes.new("p")
        me.from_pydata(v.tolist(), [], fs)
        me.validate()
        ob = bpy.data.objects.new("p", me)
        bpy.context.scene.collection.objects.link(ob)
        bpy.context.view_layer.objects.active = ob
        bpy.ops.object.select_all(action="DESELECT")
        ob.select_set(True)
        ob.modifiers.new("t", "TRIANGULATE")
        bpy.ops.object.modifier_apply(modifier="t")
        have = len(me.polygons)
        if want and have > want:
            m = ob.modifiers.new("d", "DECIMATE")
            m.ratio = want / have
            bpy.ops.object.modifier_apply(modifier="d")
        # what each corner is made of, from the nearest corner of the full shape
        p = np.array([q.co[:] for q in ob.data.vertices])
        idx = np.concatenate([((part[:, None] - v[None]) ** 2).sum(2).argmin(1) for part in np.array_split(p, max(1, len(p) // 300))])
        for nm, kind, data in (("base", "FLOAT_COLOR", np.concatenate([col[idx], np.full((len(p), 1), code)], 1)), ("limb", "FLOAT_COLOR", limb[idx])):
            at = ob.data.attributes.new(nm, kind, "POINT")
            at.data.foreach_set("color", data.astype(np.float32).ravel())
        for q in ob.data.polygons:
            q.use_smooth = True
        obs.append(ob)
    for ob in obs:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]
    bpy.ops.object.join()
    ob = obs[0]
    me = ob.data
    ao = me.color_attributes.new("ao", "FLOAT_COLOR", "POINT")
    me.color_attributes.active_color = ao
    if not ob.data.materials:
        ob.data.materials.append(bpy.data.materials.new("m"))
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.samples = 48
    sc.world = sc.world or bpy.data.worlds.new("w")
    sc.world.light_settings.distance = 0.35
    bpy.ops.object.bake(type="AO", target="VERTEX_COLORS")
    n = len(me.vertices)

    def read(nm):
        a = np.zeros(n * 4, np.float32)
        me.attributes[nm].data.foreach_get("color", a)
        return a.reshape(-1, 4)

    p = np.array([q.co[:] for q in me.vertices])
    nn = np.array([q.normal[:] for q in me.vertices])
    tri = np.array([q.vertices[:] for q in me.polygons])
    base, shade = read("base"), read("ao")[:, :1]
    out = {"p": p, "n": nn, "i": tri, "rgba": np.concatenate([base[:, :3] * (0.32 + 0.68 * shade), base[:, 3:]], 1), "limb": read("limb")}
    bpy.data.objects.remove(ob)
    print(name, "far" if far else "near", n, "corners", len(tri), "triangles", flush=True)
    return out


def seated(hand, foot, hip, lean=0.12, spread=0.2):
    """Turns that put someone on a saddle: hips at `hip`, wrists at (+-x, y, z) `hand`, ankles at `foot`, in our space."""
    v0 = H.body("male")
    up = H.upright(v0, 1.68)
    names = ["spine05", "wrist.R", "foot.R", "upperleg01.R"]

    def turns(q):
        t = {"spine04": [(X, lean)], "spine02": [(X, lean)], "neck01": [(X, -lean * 1.6)], **curl(0.75)}
        for s, k in (("R", 1), ("L", -1)):
            t[f"upperarm01.{s}"] = [(Z, k * q[0]), (X, q[1])]
            t[f"lowerarm01.{s}"] = [(X, q[2]), (Y, k * q[3])]
            t[f"upperleg01.{s}"] = [(Z, -k * 0.02), (X, q[4]), (Y, k * -spread)]
            t[f"lowerleg01.{s}"] = [(X, q[5])]
            t[f"foot.{s}"] = [(X, 0.1)]
        return t

    def miss(q):
        j = H.pose_joints(v0, turns(q))
        p = {n: up(j[n]) for n in names}
        d = np.array(hip) - (p["upperleg01.R"] * (0, 1, 1))
        return ((p["wrist.R"] + d - hand) ** 2).sum() + ((p["foot.R"] + d - foot) ** 2).sum() + 0.0004 * (q[3] ** 2 + (q[2] + 0.5) ** 2)

    best, q = 9.0, None
    for start in ([0.5, -0.7, -0.5, 0.0, -1.3, 1.4], [0.7, -0.4, -0.9, 0.6, -1.3, 1.4], [0.7, -0.4, -0.9, -0.6, -1.3, 1.4], [0.9, -0.9, -0.3, 1.0, -1.3, 1.4]):
        r, step = np.array(start), 0.3
        e = miss(r)
        while step > 0.01:
            moved = False
            for i in range(len(r)):
                for k in (step, -step):
                    t = r.copy()
                    t[i] += k
                    if (new := miss(t)) < e:
                        r, e, moved = t, new, True
            if not moved:
                step /= 2
        if e < best:
            q, best = r, e
    print("rider misses the grips and pegs by", round(math.sqrt(best), 3), "m")
    return turns(q)


def rider(hand, foot, hip, helmet=(0.03, 0.03, 0.035), long_sleeves=True):
    f = Figure("male", seated(np.array(hand), np.array(foot), np.array(hip)), height=1.68)
    shift = np.array(hip) - f.j["upperleg01.R"] * (0, 1, 1)
    f.v = f.v + shift
    f.j = {b: p + shift for b, p in f.j.items()}
    w, arm = f.w, f.w["arm"]["L"] + f.w["arm"]["R"]
    reach = f.along_arm()
    sleeve = 0.94 if long_sleeves else 0.42
    body = H.BASE.groups["body"]
    tights = H.BASE.groups["helper-tights"]
    standing = H.body("male")
    rest = H.upright(standing, 1.68)(standing)  # who wears what where is told by the standing body
    skin = [q for q in body if (arm[q[0]] > 0.4 and reach[q].mean() > sleeve - 0.04) or w["neck"][q[0]] + w["head"][q[0]] > 0.4]
    f.add(f.v, skin, BROWN, SKIN, 620, 0)
    waist, ankle = rest[:, 2].max() * 0.6, 0.06
    pants = [q for q in tights if ankle < rest[q, 2].mean() < waist and arm[q].max() < 0.3]
    ids = np.unique(np.concatenate([np.array(q) for q in pants]))
    v = f.off(pants, 0.012)
    v = f.loosen(v, ids, lambda t: 0.085 - 0.012 * t)
    f.add(f.folds(H.smooth(v, pants, ids, 3), pants, ids, 0.004, 40), pants, (1, 1, 1), BOTTOM, 420, 0)
    shirt = [q for q in tights if (arm[q].min() < 0.4 and waist - 0.07 < rest[q, 2].mean() < 1.45) or (arm[q].min() >= 0.4 and reach[q].mean() < sleeve)]
    ids = np.unique(np.concatenate([np.array(q) for q in shirt]))
    v = H.smooth(f.off(shirt, 0.022), shirt, ids, 4)
    f.add(f.folds(v, shirt, ids, 0.006, 32), shirt, (1, 1, 1), TOP, 560, 0)
    feet = [q for q in tights if rest[q, 2].mean() < 0.09]
    f.add(H.smooth(f.off(feet, 0.008), feet, np.unique(np.concatenate([np.array(q) for q in feet])), 2), feet, (0.05, 0.05, 0.055), OWN, 130, 0)
    f.helmet(helmet)
    return f


# ---- who is about
def man(shorts=False, office=False, cap=False, pack=False, **build):
    f = Figure("male", **build)
    knee, ankle = f.j["lowerleg01.L"][2], 0.055
    collar = tee_collar(f)
    sleeve = 0.42 if not office else 0.44
    f.skin(sleeve, knee + 0.03 if shorts else 0.0, collar, shoes=not shorts)
    f.scalp(0.012)
    if shorts:
        f.bottoms(knee + 0.03, lambda t: 0.098 + 0.012 * t)
        f.shoes((0.05, 0.05, 0.055), top=0.022, thick=0.004, near=90, far=20)
    else:
        f.bottoms(ankle, lambda t: 0.09 - 0.012 * t if office else 0.084 - 0.013 * t, (1, 1, 1))
        f.shoes((0.022, 0.017, 0.014) if office else (0.32, 0.32, 0.33))
    f.top(f.j["upperleg01.L"][2] - 0.03, sleeve, collar, tuck=False)
    if office:  # collar, buttons
        n = f.j["neck01"]
        f.solid([((0, n[1] + 0.012, n[2] + 0.012), 0.072, 0.07, X, Y), ((0, n[1] + 0.016, n[2] + 0.045), 0.062, 0.062, X, Y)], (1, 1, 1), code=TOP, caps=False, n=12)
        f.solid([((0.25, 0.0, 0.93), 0.012, 0.13, X, Y), ((0.25, 0.0, 0.66), 0.045, 0.19, X, Y)][::-1], (0.025, 0.02, 0.018), (0, 0, -1, 0.4), n=8)
    if cap:
        eye = (f.j["eye.L"] + f.j["eye.R"]) / 2
        z = eye[2] + 0.045
        f.solid([((0, eye[1] - 0.075, z), 0.088, 0.108, X, Y), ((0, eye[1] - 0.078, z + 0.06), 0.083, 0.1, X, Y), ((0, eye[1] - 0.08, z + 0.095), 0.045, 0.055, X, Y)], (0.03, 0.04, 0.075), n=14)
        f.solid([((0, eye[1] + 0.03, z + 0.012), 0.006, 0.075, Z, X), ((0, eye[1] + 0.09, z - 0.004), 0.004, 0.05, Z, X)], (0.03, 0.04, 0.075), n=8)
    if pack:
        backpack(f, (0.03, 0.035, 0.05))
    return f


def backpack(f, colour):
    s = f.j["spine01"]
    y = f.v[(f.w["head"] < 0.1) & (np.abs(f.v[:, 2] - s[2]) < 0.05) & (np.abs(f.v[:, 0]) < 0.1)][:, 1].min() - 0.02
    f.solid([((0, y - 0.065, s[2] - 0.27), 0.12, 0.06, X, Y), ((0, y - 0.075, s[2] - 0.2), 0.145, 0.085, X, Y), ((0, y - 0.065, s[2] + 0.06), 0.14, 0.075, X, Y), ((0, y - 0.035, s[2] + 0.16), 0.09, 0.04, X, Y)], colour, n=12)
    for k in (1, -1):
        trunk = (f.w["arm"]["L"] + f.w["arm"]["R"] < 0.3) & (f.w["head"] + f.w["neck"] < 0.2) & (f.v[:, 2] < f.j["neck01"][2] + 0.02)
        top = f.v[(np.abs(f.v[:, 0] - k * 0.1) < 0.02) & trunk]
        z = top[:, 2].max() + 0.012
        front = f.v[trunk & (np.abs(f.v[:, 0] - k * 0.11) < 0.02) & (np.abs(f.v[:, 2] - s[2]) < 0.03)][:, 1].max() + 0.022
        pts = [(k * 0.1, y, s[2] + 0.1), (k * 0.1, y + 0.05, z + 0.005), (k * 0.1, front - 0.05, z - 0.01), (k * 0.115, front, s[2] + 0.02), (k * 0.14, front - 0.03, s[2] - 0.12)]
        for order in (1, -1):
            f.solid([(q, 0.018, 0.005, X, (0, 1, 0.4)) for q in pts[::order]], colour, n=6, caps=False)


def woman(kind, umbrella=False, bag=False, pack=False, hair=1.2, **build):
    turns = None
    if umbrella:
        turns = dict(STAND)
        turns["upperarm01.R"] = [(Z, 0.5), (X, -0.25)]
        turns["lowerarm01.R"] = [(X, -1.15)]
    f = Figure("female", turns, **build)
    knee, ankle = f.j["lowerleg01.L"][2], 0.055
    collar = tee_collar(f)
    sleeve = {"office": 0.62, "tee": 0.36, "dress": 0.3}[kind]
    f.skin(sleeve, knee + 0.02 if kind == "dress" else (0.0 if kind == "office" else ankle + 0.05), collar)
    if kind == "dress":
        f.skirt(knee + 0.0)
        f.shoes((0.03, 0.02, 0.02), top=0.03, thick=0.005)
    else:
        f.bottoms(ankle + (0.0 if kind == "office" else 0.04), (lambda t: 0.086 - 0.008 * t) if kind == "office" else (lambda t: 0.066 - 0.012 * t), ease=0.007)
        f.shoes((0.03, 0.022, 0.02) if kind == "office" else (0.42, 0.41, 0.4))
    f.top(f.j["upperleg01.L"][2] + (0.0 if kind != "tee" else -0.02), sleeve, collar, ease=0.01, flare=0.014)
    f.long_hair(hair)
    if bag:
        f.solid([((-0.215, 0.02, 0.99), 0.018, 0.12, X, Y), ((-0.225, 0.02, 0.93), 0.045, 0.15, X, Y), ((-0.225, 0.02, 0.76), 0.05, 0.16, X, Y)][::-1], (0.10, 0.045, 0.025), n=8)
        f.solid([((-0.13, 0.03, 1.375), 0.012, 0.004, X, Y), ((-0.2, 0.06, 1.2), 0.012, 0.004, X, Y), ((-0.215, 0.06, 0.98), 0.012, 0.004, X, Y)][::-1], (0.10, 0.045, 0.025), n=6, caps=False)
    if pack:
        backpack(f, (0.12, 0.03, 0.04))
    if umbrella:
        f.still_arm()
        w = f.j["wrist.R"]
        c = (w[0] - 0.0, w[1] + 0.06)
        lim = (0, 0, 0, 0)
        f.solid([((*c, w[2] - 0.1), 0.006, 0.006, X, Y), ((*c, 1.98), 0.006, 0.006, X, Y)], (0.2, 0.2, 0.2), lim, n=6)
        rings = [((*c, 1.76), 0.52), ((*c, 1.86), 0.42), ((*c, 1.93), 0.24), ((*c, 1.965), 0.01)]
        f.solid([(p, r, r, X, Y) for p, r in rings], (0.045, 0.05, 0.10), lim, n=8, caps=False)
        f.solid([((p[0], p[1], p[2] - 0.004), r, r, X, Y) for p, r in rings][::-1], (0.02, 0.022, 0.04), lim, n=8, caps=False)
    return f


CROWD = {
    "office": lambda: man(office=True),
    "shorts": lambda: man(shorts=True),
    "jeans": lambda: man(cap=True, pack=True, muscle="minmuscle"),
    "tee": lambda: woman("tee", bag=True),
    "clerk": lambda: woman("office", bag=True),
    "skirt": lambda: woman("dress", pack=True, hair=1.21),
    "umbrella": lambda: woman("tee", umbrella=True),
}


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    from kit import write_glb

    class M:
        pass

    out = {}
    only = sys.argv[1:] or list(CROWD)
    for name in only:
        fig = CROWD[name]()
        if name == "office":
            print({k: np.round(v, 3).tolist() for k, v in fig.j.items() if k in ("upperleg01.L", "lowerleg01.L", "upperarm01.L", "lowerarm01.L", "wrist.L")})
        for far in (False, True):
            d = finish(name, fig, far)
            m = M()
            m.p, m.n, m.i = d["p"], d["n"], d["i"].ravel()
            m.t, m.rgba, m.limb = np.zeros((len(d["p"]), 2)), d["rgba"], d["limb"]
            out[name + ("-far" if far else "")] = m
    os.makedirs(OUT, exist_ok=True)
    write_glb(os.path.join(OUT, "people.glb"), out)


if __name__ == "__main__":
    main()
