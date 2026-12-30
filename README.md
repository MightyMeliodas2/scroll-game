# Unroll

Open source multiplayer browser game where players trace papyrus layers in CT scans of the sealed Herculaneum scrolls, to help unroll them virtually.

You steer a dot along one layer of a real scan and try not to slip onto the next. Where enough reliable players agree, the traces are exported as same-winding constraints for the [spiral fit](https://scrollprize.org/tutorial_spiral).

## Run it

Needs Node 20 or newer, nothing to install.

```sh
node server.js      # http://localhost:8080
npm test
```

The `public/` folder also works on any static host. Without the server there are no races, and traces stay in the player's browser.

## How it works

| Levels | Scroll | Answer |
| --- | --- | --- |
| 30 training | PHerc. 1667, 9.6 µm | The published layer meshes, cut at the same slice |
| 30 real | PHerc. 125, 9.4 µm | None. Nobody has unrolled it |

1. A training run is clean when 85% of the trace is on the expert layer, 85% of the layer is covered, and the end is on the right layer.
2. Three clean runs open the real scroll. Every fourth level there is a training level, so accuracy keeps being measured.
3. A player counts as reliable with at least three clean runs and a 70% clean rate.
4. A layer is exported only as far as three reliable players stay within 4 pixels (about 37 µm) of each other.

```sh
node tools/export.mjs data/traces.jsonl > same_windings.json
```

The output uses the `vc_pointcollections_json_version` 1 format, in full-resolution voxels of volume `20250821151825`.

To cut new levels from the public data:

```sh
pip install -r tools/requirements.txt
python tools/make_levels.py --training 30 --real 30
python tools/make_depth.py      # the slices above and below each level
```

## What is not proven yet

- Simulated traces improved a small spiral fit by 31% ([benchmark](benchmark/README.md)). Traces made by real players have not been tested in one.
- PHerc. 125 is packed much tighter than the training scroll, so training accuracy may not carry over.
- Real starting points are picked automatically and have not been checked by a person.
- Players can look about 0.3 mm above and below the slice they trace. Whether that makes traces more accurate has not been measured.

## Data and license

Code is MIT. Scans and layer meshes come from the [Vesuvius Challenge open data](https://scrollprize.org/data) and are [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/) unless noted otherwise. The level images in `public/levels/` are cropped and recoloured from them, so the same license applies: no commercial use.
