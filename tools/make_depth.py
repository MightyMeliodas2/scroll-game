"""Add slices above and below each level, so players can look through the scan.

  python tools/make_depth.py

Reads public/levels/levels.json and writes one 3 x 3 sheet per level. Tiles run from
the lowest z to the highest; the middle tile is the slice being traced.
"""
import json
import os
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image

import scrolldata as sd
from make_levels import OUT, RADIUS, REAL, SIZE, TRAIN, tint, to_image

STEP = 8        # slices between tiles, about 75 um
GRID = 3
HALF = GRID * GRID // 2


def sheet(level):
    src = TRAIN if level["kind"] == "training" else REAL
    f = level["scale"]
    vol = sd.volume(src["key"], src["level"])
    x, y = (o // f for o in level["origin"])
    z = level["z"] // f
    lo = z - HALF * STEP
    block = np.asarray(vol[lo:z + HALF * STEP + 1, y:y + SIZE, x:x + SIZE])[::STEP]
    assert block.shape == (GRID * GRID, SIZE, SIZE), (level["id"], block.shape)
    yy, xx = np.mgrid[:SIZE, :SIZE]
    lens = np.hypot(xx - SIZE / 2, yy - SIZE / 2) < RADIUS + 6      # only the lens is played
    out = np.zeros((GRID * SIZE, GRID * SIZE, 3), np.uint8)
    out[:] = tint(np.zeros((1, 1)))[0, 0]
    for i, crop in enumerate(block):
        r, c = divmod(i, GRID)
        im = tint(to_image(crop, block[HALF]))
        out[r * SIZE:(r + 1) * SIZE, c * SIZE:(c + 1) * SIZE][lens] = im[lens]
    Image.fromarray(out).save(os.path.join(OUT, level["id"] + "-depth.webp"), quality=62, method=5)
    print(level["id"], flush=True)


if __name__ == "__main__":
    path = os.path.join(OUT, "levels.json")
    with open(path) as fh:
        data = json.load(fh)
    todo = [l for l in data["levels"] if not os.path.exists(os.path.join(OUT, l["id"] + "-depth.webp"))]
    with ThreadPoolExecutor(3) as pool:
        list(pool.map(sheet, todo))
    data["depth"] = dict(step=STEP, grid=GRID)
    with open(path, "w") as fh:
        json.dump(data, fh, separators=(",", ":"))
