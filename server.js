// Static files, trace storage and race rooms. No dependencies: node server.js
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { grade, validPath } from './public/score.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const DATA = process.env.DATA_FILE || path.join(ROOT, '..', 'data', 'traces.jsonl');
const { levels, size } = JSON.parse(fs.readFileSync(path.join(ROOT, 'levels', 'levels.json'), 'utf8'));
const byId = new Map(levels.map(l => [l.id, l]));
const training = levels.filter(l => l.kind === 'training');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.webp': 'image/webp' };
const rooms = new Map();
fs.mkdirSync(path.dirname(DATA), { recursive: true });

const reply = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
function body(req) {
  return new Promise((ok, fail) => {
    let s = '';
    req.on('data', d => { s += d; if (s.length > 200_000) { req.destroy(); fail(new Error('too large')); } });
    req.on('end', () => { try { ok(JSON.parse(s)); } catch (e) { fail(e); } });
    req.on('error', fail);
  });
}

function publish(room) {
  const players = [...room.players.values()].map(({ name, score, progress }) => ({ name, score, progress }));
  const msg = `data: ${JSON.stringify({ round: room.round, level: room.level, players })}\n\n`;
  for (const p of room.players.values()) p.res.write(msg);
}
function nextRound(room) {
  clearTimeout(room.timer); room.timer = null;
  room.round++;
  room.level = room.order[room.round % room.order.length];
  for (const p of room.players.values()) { p.progress = 0; p.done = false; }
  publish(room);
}
function checkRound(room) {
  if (room.timer || !room.players.size) return;
  const waiting = [...room.players.values()].filter(p => !p.done).length;
  if (!waiting) room.timer = setTimeout(nextRound, 4000, room);     // time to see the answer
}

function join(req, res, code, url) {
  const id = url.searchParams.get('player') ?? '', name = (url.searchParams.get('name') ?? '').trim().slice(0, 16);
  if (!/^[0-9a-f]{16}$/.test(id) || !name || !/^[A-Z0-9]{1,8}$/.test(code)) return reply(res, 400, { error: 'bad room, name or player' });
  let room = rooms.get(code);
  if (!room) {
    const order = training.map(l => l.id).sort(() => Math.random() - .5);
    rooms.set(code, room = { round: 0, order, level: order[0], players: new Map(), timer: null });
  }
  if (room.players.size >= 12 && !room.players.has(id)) return reply(res, 409, { error: 'room is full' });
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'x-accel-buffering': 'no' });
  const old = room.players.get(id);
  const me = { name, score: old?.score ?? 0, progress: 0, done: old?.done ?? false, res };
  room.players.set(id, me); old?.res.end();
  publish(room);
  const beat = setInterval(() => res.write(': beat\n\n'), 20_000);
  res.on('close', () => {
    clearInterval(beat);
    if (room.players.get(id) !== me) return;
    room.players.delete(id);
    if (!room.players.size) { clearTimeout(room.timer); rooms.delete(code); } else { publish(room); checkRound(room); }
  });
}

export const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/api/health') return reply(res, 200, { app: 'unroll' });
    if (req.method === 'GET' && url.pathname.startsWith('/api/room/')) return join(req, res, decodeURIComponent(url.pathname.slice(10)), url);
    if (req.method === 'POST' && url.pathname === '/api/progress') {
      const b = await body(req), room = rooms.get(b.room), p = room?.players.get(b.player);
      if (p && !p.done && Number.isFinite(b.progress)) { p.progress = Math.max(0, Math.min(1, b.progress)); publish(room); }
      return reply(res, 200, {});
    }
    if (req.method === 'POST' && url.pathname === '/api/trace') {
      const b = await body(req), level = byId.get(b.level);
      if (!level || !/^[0-9a-f]{16}$/.test(b.player ?? '') || !validPath(b.path, size)) return reply(res, 400, { error: 'bad trace' });
      const g = level.truth ? grade(b.path, level) : null;
      const row = { at: new Date().toISOString(), player: b.player, level: level.id, seconds: Number(b.seconds) || null, accuracy: g?.accuracy, clean: g?.clean, path: b.path };
      await fs.promises.appendFile(DATA, JSON.stringify(row) + '\n');
      const room = rooms.get(b.room), p = room?.players.get(b.player);
      if (p && !p.done && room.level === level.id) {
        const finished = [...room.players.values()].filter(q => q.done).length;
        p.done = true; p.progress = 1;
        p.score += g.clean ? Math.round(g.accuracy * 100) + Math.max(0, 30 - 10 * finished) : 0;   // speed only counts if clean
        publish(room); checkRound(room);
      }
      return reply(res, 200, { accuracy: g?.accuracy ?? null, clean: g?.clean ?? null });
    }
    if (req.method !== 'GET') return reply(res, 405, { error: 'method' });
    const file = path.normalize(path.join(ROOT, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)));
    if (!file.startsWith(ROOT + path.sep)) return reply(res, 404, { error: 'not found' });
    const data = await fs.promises.readFile(file);
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    res.end(data);
  } catch (e) {
    if (!res.headersSent) reply(res, e.code === 'ENOENT' || e.code === 'EISDIR' ? 404 : 400, { error: 'bad request' });
  }
});
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8080;
  server.listen(port, () => console.log(`Unroll on http://localhost:${port}`));
}
