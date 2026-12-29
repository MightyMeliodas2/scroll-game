import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { grade, consensus } from '../public/score.js';
import { exportWindings } from '../tools/export.mjs';

const { levels } = JSON.parse(fs.readFileSync(new URL('../public/levels/levels.json', import.meta.url), 'utf8'));
const training = levels.filter(l => l.truth), real = levels.find(l => l.kind === 'real');
const straight = (dy, bend = 0) => Array.from({ length: 60 }, (_, i) => [100 + i * 5, 200 + dy + Math.max(0, i - 30) * bend]);

test('the expert path scores clean on every training level', () => {
  for (const l of training) assert.ok(grade(l.truth, l).clean, l.id);
});
test('a straight line does not pass as a trace on most levels', () => {
  const passed = training.filter(l => grade([l.truth[0], l.truth.at(-1)], l).clean).length;
  assert.ok(passed < training.length / 2, `${passed} of ${training.length} passed`);
});
test('sliding onto a neighbour is caught', () => {
  for (const l of training) {
    const half = l.truth.length / 2;
    const slid = l.truth.map(([x, y], i, t) => {
      const a = t[Math.max(0, i - 3)], b = t[Math.min(t.length - 1, i + 3)];
      const dx = b[0] - a[0], dy = b[1] - a[1], n = Math.hypot(dx, dy), k = Math.max(0, Math.min(1, (i - half) / 8)) * 18;
      return [x - dy / n * k, y + dx / n * k];
    });
    assert.ok(!grade(slid, l).clean, l.id);
  }
});
test('consensus stops where players part ways', () => {
  const line = consensus([straight(0), straight(1), straight(-1, 2)]);
  assert.ok(line.at(-1)[0] > 240 && line.at(-1)[0] < 275);
});
test('only reliable players count towards an export', () => {
  const ids = ['a', 'b', 'c'], rows = ids.map(player => ({ player, level: real.id, path: straight(0) }));
  assert.equal(Object.keys(exportWindings(rows, levels).collections).length, 0);
  for (const player of ids) for (let i = 0; i < 3; i++) rows.push({ player, level: 't001', clean: true });
  const [c] = Object.values(exportWindings(rows, levels).collections);
  const p = Object.values(c.points)[0].p;
  assert.deepEqual(p, [real.origin[0] + 100 * real.scale, real.origin[1] + 200 * real.scale, real.z]);
});
test('server stores traces, refuses junk and runs a race round', async () => {
  process.env.DATA_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'unroll-')), 't.jsonl');
  const { server } = await import('../server.js');
  await new Promise(r => server.listen(0, r));
  const base = `http://localhost:${server.address().port}`;
  const post = b => fetch(base + '/api/trace', { method: 'POST', body: JSON.stringify(b) });
  const player = '0123456789abcdef';
  const stop = new AbortController();
  const stream = await fetch(`${base}/api/room/ABC?player=${player}&name=Test`, { signal: stop.signal });
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
  const first = JSON.parse((await reader.read()).value.slice(6));
  const l = levels.find(x => x.id === first.level);
  const res = await (await post({ player, level: l.id, path: l.truth, room: 'ABC' })).json();
  assert.equal(res.clean, true);
  assert.equal(JSON.parse((await reader.read()).value.slice(6)).players[0].score, 130);
  assert.equal((await post({ player, level: 'nope', path: l.truth })).status, 400);
  assert.equal((await fetch(base + '/..%2fserver.js')).status, 404);
  assert.equal(fs.readFileSync(process.env.DATA_FILE, 'utf8').trim().split('\n').length, 1);
  stop.abort(); await reader.cancel().catch(() => {});
  server.closeAllConnections(); server.close();
});
