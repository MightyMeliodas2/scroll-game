// Turn agreed traces into same-winding constraints that VC3D and the spiral fit read.
//   node tools/export.mjs data/traces.jsonl > same_windings.json
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { consensus, length } from '../public/score.js';

export function exportWindings(rows, levels, { quorum = 3, minClean = 3, minRate = 0.7, minLength = 60, every = 4 } = {}) {
  const record = new Map();
  for (const r of rows) if (r.clean != null) {
    const p = record.get(r.player) ?? { clean: 0, n: 0 };
    p.n++; if (r.clean) p.clean++;
    record.set(r.player, p);
  }
  const trusted = id => { const p = record.get(id); return !!p && p.clean >= minClean && p.clean / p.n >= minRate; };
  const collections = {};
  let point = 1, col = 1;
  for (const l of levels.filter(l => l.kind === 'real')) {
    const latest = new Map();                       // one vote per player
    for (const r of rows) if (r.level === l.id && trusted(r.player)) latest.set(r.player, r.path);
    if (latest.size < quorum) continue;
    const line = consensus([...latest.values()], { quorum });
    if (line.length < 2 || length(line) < minLength) continue;
    const points = {};
    line.filter((_, i) => i % every === 0).forEach(([x, y]) => {
      points[point++] = { creation_time: 0, p: [l.origin[0] + x * l.scale, l.origin[1] + y * l.scale, l.z], wind_a: null };
    });
    collections[col++] = { name: `unroll_${l.volume}_${l.id}`, color: [0.09, 0.34, 0.85], metadata: { winding_is_absolute: false }, points };
  }
  return { vc_pointcollections_json_version: '1', collections };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rows = fs.readFileSync(process.argv[2], 'utf8').split('\n').filter(Boolean).map(s => JSON.parse(s));
  const { levels } = JSON.parse(fs.readFileSync(new URL('../public/levels/levels.json', import.meta.url), 'utf8'));
  const out = exportWindings(rows, levels);
  console.error(`${Object.keys(out.collections).length} agreed layers from ${rows.length} traces`);
  console.log(JSON.stringify(out, null, 1));
}
