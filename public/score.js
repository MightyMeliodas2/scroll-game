// Shared by the page, the server and the tools. A path is [[x, y], ...] in level pixels.
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function length(path) {
  let s = 0;
  for (let i = 1; i < path.length; i++) s += dist(path[i - 1], path[i]);
  return s;
}

export function resample(path, step = 3) {
  const out = [path[0].slice()];
  let need = step;
  for (let i = 1; i < path.length; i++) {
    let a = path[i - 1];
    let d = dist(a, path[i]);
    while (d >= need) {
      const t = need / d;
      a = [a[0] + (path[i][0] - a[0]) * t, a[1] + (path[i][1] - a[1]) * t];
      out.push(a);
      d -= need;
      need = step;
    }
    need -= d;
  }
  return out;
}

export function distToPath(p, path) {
  let best = Infinity;
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1];
    const dx = path[i][0] - ax, dy = path[i][1] - ay;
    const l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / l)) : 0;
    best = Math.min(best, Math.hypot(p[0] - ax - t * dx, p[1] - ay - t * dy));
  }
  return best;
}

export const tolerance = level => Math.max(6, Math.min(10, level.gap * 0.7));

// Compare a trace with the expert path of a training level.
export function grade(path, level) {
  const tol = tolerance(level);
  const mine = resample(path), truth = resample(level.truth);
  const off = mine.map(p => distToPath(p, truth) > tol);
  const precision = off.filter(x => !x).length / mine.length;
  const coverage = truth.filter(p => distToPath(p, mine) <= tol).length / truth.length;
  const accuracy = Math.min(precision, coverage);
  const switched = off.slice(-8).every(Boolean);
  return { accuracy, switched, clean: accuracy >= 0.85 && !switched };
}

export function validPath(path, size) {
  return Array.isArray(path) && path.length > 10 && path.length < 4000 && path.every(p =>
    Array.isArray(p) && p.length === 2 && p.every(v => Number.isFinite(v) && v >= 0 && v <= size));
}

// Follow the traces of one real level from the start for as long as enough of them agree.
export function consensus(paths, { quorum = 3, tol = 4, step = 3 } = {}) {
  let best = [];
  const all = paths.map(p => resample(p, step));
  for (const lead of all) {
    const line = [];
    let voters = all;
    for (const p of lead) {
      // A trace that has left the group does not get to vote again further along.
      const near = voters.map(v => {
        let m = null, d = tol;
        for (const q of v) if (dist(p, q) <= d) { d = dist(p, q); m = q; }
        return m;
      });
      voters = voters.filter((_, i) => near[i]);
      if (voters.length < quorum) break;
      const hit = near.filter(Boolean);
      line.push([0, 1].map(k => hit.reduce((s, q) => s + q[k], 0) / hit.length));
    }
    if (line.length > best.length) best = line;
  }
  return best;
}
