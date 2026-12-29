"""Read public Vesuvius Challenge data: CT slices and published layer meshes."""
import io
import os
import re

import numpy as np
import requests
import tifffile
import zarr

BASE = "https://vesuvius-challenge-open-data.s3.us-east-1.amazonaws.com/"
CACHE = os.environ.get("SCROLL_CACHE", os.path.join(os.path.dirname(__file__), "..", ".cache"))


def listing(prefix, delimiter="/"):
    """Return (keys, sub-prefixes) under a bucket prefix."""
    keys, dirs, token = [], [], None
    while True:
        q = {"list-type": "2", "prefix": prefix, "delimiter": delimiter}
        if token:
            q["continuation-token"] = token
        r = requests.get(BASE, params=q, timeout=60)
        r.raise_for_status()
        keys += re.findall(r"<Key>([^<]*)</Key>", r.text)
        dirs += re.findall(r"<CommonPrefixes><Prefix>([^<]*)</Prefix>", r.text)
        m = re.search(r"<NextContinuationToken>([^<]*)<", r.text)
        if not m:
            return keys, dirs
        token = m.group(1)


def fetch(key):
    path = os.path.join(CACHE, key.replace("/", "__"))
    if not os.path.exists(path):
        os.makedirs(CACHE, exist_ok=True)
        r = requests.get(BASE + key, timeout=300)
        r.raise_for_status()
        with open(path + ".part", "wb") as f:
            f.write(r.content)
        os.replace(path + ".part", path)
    with open(path, "rb") as f:
        return f.read()


def volume(key, level):
    return zarr.open_array(BASE + key.rstrip("/") + "/" + str(level), mode="r")


def layer_meshes(scroll, volume_id):
    """{layer number: (H, W, 3) xyz grid, NaN where empty} for numbered segments
    whose mesh is registered to volume_id. The first (oldest) mesh per layer wins."""
    out = {}
    for seg in listing(f"{scroll}/segments/")[1]:
        m = re.search(r"-w(\d+)_", seg)
        if not m or int(m.group(1)) in out:
            continue
        mesh = [d for d in listing(seg + "mesh/")[1]
                if f"-on-{volume_id}-" in d and d.endswith("um.tifxyz/")]
        if not mesh:
            continue
        xyz = np.stack([tifffile.imread(io.BytesIO(fetch(mesh[0] + a + ".tif")))
                        for a in "xyz"], -1).astype(np.float64)
        xyz[(xyz <= 0).any(-1)] = np.nan
        out[int(m.group(1))] = xyz
    return dict(sorted(out.items()))


def cross_section(xyz, z):
    """(N, 2) xy points where a layer mesh passes through the plane z, one per
    mesh column, in column order. NaN rows mark gaps."""
    zz = xyz[..., 2]
    a, b = zz[:-1], zz[1:]
    with np.errstate(invalid="ignore"):
        hit = (a - z) * (b - z) <= 0
        hit &= a != b
    rows = np.where(hit.any(0), hit.argmax(0), -1)
    pts = np.full((zz.shape[1], 2), np.nan)
    c = np.flatnonzero(rows >= 0)
    r = rows[c]
    t = (z - a[r, c]) / (b[r, c] - a[r, c])
    pts[c] = xyz[r, c, :2] * (1 - t)[:, None] + xyz[r + 1, c, :2] * t[:, None]
    return pts
