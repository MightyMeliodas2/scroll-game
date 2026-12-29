"""Cut game levels out of real scroll scans.

  python tools/make_levels.py --training 30 --real 30

Training levels come from PHerc. 1667, whose layers are already published, so each
one ships with the expert path. Real levels come from PHerc. 125, which nobody has
unrolled: they only have a starting point.
"""
import argparse
import json
import os

import numpy as np
from PIL import Image
from scipy import ndimage as ndi

import scrolldata as sd

SIZE = 512          # level image side, in pixels
RADIUS = 236        # playable lens radius
OUT = os.path.join(os.path.dirname(__file__), "..", "public", "levels")

TRAIN = dict(scroll="PHerc1667", volume="20251217075048", level=2,
             key="PHerc1667/volumes/20251217075048-2.399um-0.2m-78keV-masked.zarr")
REAL = dict(scroll="PHerc0125", volume="20250821151825", level=0,
            key="PHerc0125/volumes/20250821151825-9.362um-1.2m-113keV-masked.zarr")


def to_image(crop, reference=None):
    """8-bit contrast stretch, using the range of the reference crop if given."""
    inside = crop if reference is None else reference
    inside = inside[inside > 0]
    lo, hi = np.percentile(inside, [2, 99.6])
    return (np.clip((crop.astype(float) - lo) / (hi - lo), 0, 1) * 255).astype(np.uint8)


def tint(gray):
    """Gaps in fresco red, papyrus in cream."""
    stops = np.array([[74, 14, 16], [142, 40, 30], [226, 176, 128], [255, 246, 222]], float)
    x = gray.astype(float) / 255 * 3
    i = np.minimum(x.astype(int), 2)
    t = (x - i)[..., None]
    return (stops[i] * (1 - t) + stops[i + 1] * t).astype(np.uint8)


def save(meta, crop, levels):
    im = tint(to_image(crop))
    Image.fromarray(im).save(os.path.join(OUT, meta["id"] + ".webp"), quality=82, method=6)
    levels.append(meta)
    print(meta["id"], meta.get("difficulty", ""), flush=True)


def runs(points, max_gap):
    """Split an ordered polyline at NaNs and jumps."""
    ok = np.isfinite(points[:, 0])
    step = np.r_[0, np.hypot(*np.diff(points, axis=0).T)]
    cut = np.flatnonzero(~ok | (step > max_gap) | ~np.isfinite(step))
    out, a = [], 0
    for c in list(cut) + [len(points)]:
        if c - a > 8:
            out.append(points[a:c])
        a = c if c < len(points) and ok[c] else c + 1
    return out


def resample(p, step=6.0):
    s = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
    keep = np.r_[True, np.diff(s) > 0]
    t = np.arange(0, s[-1], step)
    return np.c_[np.interp(t, s[keep], p[keep, 0]), np.interp(t, s[keep], p[keep, 1])]


def training(n, rng, levels):
    f = 2 ** TRAIN["level"]
    vol = sd.volume(TRAIN["key"], TRAIN["level"])
    meshes = sd.layer_meshes(TRAIN["scroll"], TRAIN["volume"])
    made, tries = 0, 0
    used = []
    while made < n and tries < n * 60:
        tries += 1
        z = int(rng.integers(9000, 34000)) // f * f
        lines = {k: [r for r in runs(sd.cross_section(m, z) / f, 30)] for k, m in meshes.items()}
        for _ in range(6):
            if made >= n:
                break
            k = rng.choice(list(lines))
            if not lines[k]:
                continue
            line = resample(max(lines[k], key=len), 3.0)
            if len(line) < 260:
                continue
            i = int(rng.integers(20, len(line) - 20))
            origin = np.round(line[i] - SIZE / 2 + rng.uniform(-60, 60, 2)).astype(int)
            if (origin < 0).any() or (origin + SIZE > vol.shape[1]).any():
                continue
            local = line - origin
            inside = np.hypot(*(local - SIZE / 2).T) < RADIUS
            a = i
            while a > 0 and inside[a - 1]:
                a -= 1
            b = i
            while b < len(line) - 1 and inside[b + 1]:
                b += 1
            if a == 0 or b == len(line) - 1 or (b - a) * 3 < 330:
                continue
            path = local[a:b + 1]
            crop = np.asarray(vol[z // f, origin[1]:origin[1] + SIZE, origin[0]:origin[0] + SIZE])
            if (crop > 0).mean() < 0.8:
                continue
            im = ndi.gaussian_filter(to_image(crop).astype(float), 1.2)
            on = ndi.map_coordinates(ndi.maximum_filter(im, 9), path.T[::-1], order=1)
            if np.percentile(on, 4) < 95:      # the expert path must sit on visible papyrus
                continue
            # Closest other layer along the way; the tighter the gap, the harder the level.
            others = [resample(r, 3.0) - origin for kk, rs in lines.items() for r in rs if kk != k]
            others += [local[:max(0, a - 60)], local[b + 60:]]
            others = np.concatenate([o for o in others if len(o)])
            gap = np.sqrt(((path[:, None] - others[None]) ** 2).sum(-1)).min(1)
            tight = float(np.percentile(gap, 10))
            if tight < 5:                      # published layers touch: no fair answer
                continue
            if rng.random() < .5:
                path = path[::-1]
            path = path[4:]
            made += 1
            save(dict(id=f"t{made:03d}", kind="training", scroll=TRAIN["scroll"],
                      volume=TRAIN["volume"], z=z, origin=[int(o) * f for o in origin], scale=f,
                      start=path[0].round(1).tolist(),
                      heading=(path[6] - path[0]).round(1).tolist(),
                      gap=round(tight, 1), layer=int(k),
                      truth=path[::2].round(1).tolist()), crop, levels)


def real(n, rng, levels):
    f = 2 ** REAL["level"]
    vol = sd.volume(REAL["key"], REAL["level"])
    small = sd.volume(REAL["key"], 4)
    made, tries = 0, 0
    while made < n and tries < n * 30:
        tries += 1
        zc = int(rng.integers(int(small.shape[0] * .2), int(small.shape[0] * .8)))
        ys, xs = np.nonzero(ndi.binary_erosion(np.asarray(small[zc]) > 60, iterations=10))
        if not len(ys):
            continue
        j = rng.integers(len(ys))
        z = zc * 16
        origin = np.array([xs[j], ys[j]]) * 16 - SIZE // 2
        crop = np.asarray(vol[z, origin[1]:origin[1] + SIZE, origin[0]:origin[0] + SIZE])
        if crop.shape != (SIZE, SIZE) or (crop > 0).mean() < .98:
            continue
        im = to_image(crop).astype(float)
        # Orientation and coherence from the structure tensor.
        g = ndi.gaussian_filter(im, 1.5)
        gy, gx = np.gradient(g)
        jxx, jyy, jxy = (ndi.gaussian_filter(a, 14) for a in (gx * gx, gy * gy, gx * gy))
        coherence = np.hypot(jxx - jyy, 2 * jxy) / (jxx + jyy + 1e-6)
        yy, xx = np.mgrid[:SIZE, :SIZE]
        lens = np.hypot(xx - SIZE / 2, yy - SIZE / 2)
        if coherence[lens < RADIUS].mean() < .55:
            continue
        angle = .5 * np.arctan2(2 * jxy, jxx - jyy) + np.pi / 2    # along the layers
        # Start on a bright ridge in the middle of the lens, trace either way out.
        ridge = (g == ndi.maximum_filter(g, 13)) & (lens < 60) & (coherence > .7)
        ry, rx = np.nonzero(ridge)
        if not len(ry):
            continue
        b = np.argmax(g[ry, rx])
        th = angle[ry[b], rx[b]] + (np.pi if rng.random() < .5 else 0)
        made += 1
        save(dict(id=f"r{made:03d}", kind="real", scroll=REAL["scroll"], volume=REAL["volume"],
                  z=z, origin=[int(o) * f for o in origin], scale=f,
                  start=[float(rx[b]), float(ry[b])],
                  heading=[round(18 * float(np.cos(th)), 1), round(18 * float(np.sin(th)), 1)]),
             crop, levels)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--training", type=int, default=30)
    ap.add_argument("--real", type=int, default=30)
    ap.add_argument("--seed", type=int, default=79)
    args = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)
    rng = np.random.default_rng(args.seed)
    levels = []
    training(args.training, rng, levels)
    t = sorted((l for l in levels), key=lambda l: -l["gap"])
    for i, l in enumerate(t):
        l["difficulty"] = 1 + 3 * i // len(t)
    real(args.real, rng, levels)
    with open(os.path.join(OUT, "levels.json"), "w") as fh:
        json.dump(dict(size=SIZE, radius=RADIUS, levels=levels), fh, separators=(",", ":"))
