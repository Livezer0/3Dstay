"""People from the MakeHuman base body (assets CC0): a body of a given build, a pose, and clothes cut from its own skin.

`DATA` points at makehuman/data of https://github.com/makehumancommunity/makehuman (set MAKEHUMAN_DATA).
Space here: x to the person's right, y forward, z up, metres, feet on z = 0.
"""
import json
import os
from collections import defaultdict

import numpy as np

DATA = os.environ.get("MAKEHUMAN_DATA", "/home/user/makehumancommunity/makehuman/makehuman/data")


class Base:
    """The base mesh with its groups, joints and bone weights, read once."""

    def __init__(self):
        v, self.groups, name = [], defaultdict(list), None
        with open(f"{DATA}/3dobjs/base.obj", encoding="utf-8") as f:
            for line in f:
                p = line.split()
                if not p:
                    continue
                if p[0] == "v":
                    v.append([float(q) for q in p[1:4]])
                elif p[0] == "g":
                    name = p[1]
                elif p[0] == "f":
                    self.groups[name].append([int(q.split("/")[0]) - 1 for q in p[1:]])
        self.v = np.array(v)
        with open(f"{DATA}/rigs/default.mhskel", encoding="utf-8") as f:
            rig = json.load(f)
        self.bones, self.joints = rig["bones"], rig["joints"]
        self.order = []
        while len(self.order) < len(self.bones):
            for b, d in self.bones.items():
                if b not in self.order and (d["parent"] is None or d["parent"] in self.order):
                    self.order.append(b)
        with open(f"{DATA}/rigs/default_weights.mhw", encoding="utf-8") as f:
            w = json.load(f)["weights"]
        self.w = np.zeros((len(self.v), len(self.order)))
        for b, pairs in w.items():
            if b in self.order:
                for i, x in pairs:
                    self.w[i, self.order.index(b)] = x
        total = self.w.sum(1, keepdims=True)
        self.w = np.where(total > 0, self.w / np.maximum(total, 1e-9), 0)
        # what the rig leaves out (hair, tights, skirt) follows the nearest skin
        body = np.unique(np.concatenate([np.array(f) for f in self.groups["body"]]))
        body = body[total[body, 0] > 0]
        loose = np.nonzero(total[:, 0] <= 0)[0]
        for part in np.array_split(loose, max(1, len(loose) // 400)):
            d = ((self.v[part, None] - self.v[None, body]) ** 2).sum(2)
            self.w[part] = self.w[body[d.argmin(1)]]


def target(name, n):
    d = np.zeros((n, 3))
    with open(f"{DATA}/targets/{name}.target", encoding="utf-8") as f:
        for line in f:
            p = line.split()
            if p and p[0][0] != "#":
                d[int(p[0])] = [float(q) for q in p[1:4]]
    return d


BASE = None


def body(sex, age="young", muscle="averagemuscle", weight="averageweight", extra=()):
    """The base mesh shaped to a build; Southeast Asian features come from the kit's own `asian` set."""
    global BASE
    BASE = BASE or Base()
    n = len(BASE.v)
    v = BASE.v + target(f"macrodetails/asian-{sex}-{age}", n) + target(f"macrodetails/universal-{sex}-{age}-{muscle}-{weight}", n)
    for name, k in extra:
        v = v + target(name, n) * k
    return v


def turn(axis, a):
    axis = np.array(axis, float) / np.linalg.norm(axis)
    x, y, z = axis
    c, s = np.cos(a), np.sin(a)
    return np.array([[c + x * x * (1 - c), x * y * (1 - c) - z * s, x * z * (1 - c) + y * s],
                     [y * x * (1 - c) + z * s, c + y * y * (1 - c), y * z * (1 - c) - x * s],
                     [z * x * (1 - c) - y * s, z * y * (1 - c) + x * s, c + z * z * (1 - c)]])


def pose_joints(v, turns):
    return pose(v, turns, True)


def pose(v, turns, only_joints=False):
    """Turns bones about their heads. `turns`: bone -> list of (axis in the base's own space, radians)."""
    J = {b: v[BASE.joints[BASE.bones[b]["head"]]].mean(0) for b in BASE.order}
    M = {}
    for b in BASE.order:
        R = np.eye(3)
        for axis, a in turns.get(b, ()):
            R = turn(axis, a) @ R
        local = np.eye(4)
        local[:3, :3] = R
        local[:3, 3] = J[b] - R @ J[b]
        up = BASE.bones[b]["parent"]
        M[b] = (M[up] @ local) if up else local
    if only_joints:
        return {b: M[b][:3, :3] @ J[b] + M[b][:3, 3] for b in BASE.order}
    A = np.stack([M[b] for b in BASE.order])
    T = np.einsum("vb,bij->vij", BASE.w, A)
    return np.einsum("vij,vj->vi", T[:, :3, :3], v) + T[:, :3, 3], {b: M[b][:3, :3] @ J[b] + M[b][:3, 3] for b in BASE.order}


def upright(v, height):
    """From the kit's space (y up, z forward, decimetres) to ours, scaled to a height with the feet on the ground."""
    skin = np.unique(np.concatenate([np.array(f) for f in BASE.groups["body"]]))
    lo, hi = v[skin, 1].min(), v[skin, 1].max()
    k = height / (hi - lo)
    return lambda p: np.stack([-p[..., 0] * k, p[..., 2] * k, (p[..., 1] - lo) * k], -1)


def normals(v, faces):
    n = np.zeros_like(v)
    for f in faces:
        q = v[f]
        c = np.cross(q[2] - q[0], q[3 if len(f) > 3 else 1] - q[1 if len(f) > 3 else 0])
        if len(f) == 3:
            c = np.cross(q[1] - q[0], q[2] - q[0])
        n[f] += c
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


def smooth(v, faces, ids, times, k=0.5):
    """Evens out the given corners among their neighbours."""
    near = defaultdict(set)
    for f in faces:
        for a, b in zip(f, [*f[1:], f[0]]):
            near[a].add(b)
            near[b].add(a)
    v = v.copy()
    ids = [i for i in ids if near[i]]
    lists = [list(near[i]) for i in ids]
    for _ in range(times):
        new = [v[q].mean(0) for q in lists]
        v[ids] = v[ids] * (1 - k) + np.array(new) * k
    return v
