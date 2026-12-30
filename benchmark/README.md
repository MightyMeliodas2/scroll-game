# Do game-sized traces help the spiral fit?

In this small test, yes. 200 traces cut the average layer error on unseen papyrus from 2.24 to 1.55 layers (31%).

| Inputs | Average error, in layers | Points on the right layer |
| --- | --- | --- |
| 24 annotated rays | 2.24 (2.61, 2.22, 1.91) | 19.0% |
| + 200 traces | 1.55 (1.90, 1.47, 1.29) | 24.8% |
| + 200 traces, 10% sliding onto a neighbour | 1.68 (1.98, 1.67, 1.40) | 23.2% |

Brackets give the three seeds. Traces lowered the error in all three.

## Setup

- Scroll: PHerc. 1667, 300 slices at 9.6 um (level 2 z 4600 to 4900). The published layer meshes are the answer key.
- Fit: `spiral-fitting` from ScrollPrize/villa at `c85d0ea3`, on a CPU, 500 steps at learning rate 3e-4.
- Baseline: 24 rays, each with a small verified patch and a layer number at every crossing (339 to 355 patches).
- Traces: 230 to 450 pixels along one layer in one slice, the size of one game round.
- Score: about 28,000 papyrus points per seed, the same for every arm, all at least 25 voxels from any input.

## Limits

- **The traces are simulated.** They follow the expert layers with 1.5 pixels of noise. No player made them.
- Three quarters of the points are still on the wrong layer, so this is not a usable unrolling.
- The baseline leaves out the automatic inputs a full fit uses (surface normals, spacing, fibers, tracks). Traces may add less on top of those.
- Fits are short. In longer trial runs the inputs kept fitting better while unseen points got slightly worse.
- One band of one scroll that is much looser than PHerc. 125.

## Run it

`vc_reader`, `vc_object_store` and `spiral-fitting` must be installed as their README describes.

```sh
python truth.py
SPIRAL_FITTING=/path/to/villa/spiral-fitting FIT_SPIRAL_DEVICE=cpu python fit.py r24t200 500 0
python summary.py
```

Arms: `r24`, `r24t200`, `r24t200bad`.
