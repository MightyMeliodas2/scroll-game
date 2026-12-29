import { grade, length, dist } from './score.js';

const $ = id => document.getElementById(id);
const view = $('view'), ctx = view.getContext('2d'), map = $('map').getContext('2d');
const NEED = 3;                       // clean training runs before the real scroll opens
const SPEED = 62;                     // level pixels per second at full tilt

const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('unroll.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('unroll.' + k, JSON.stringify(v)); } catch { /* private mode */ } },
};
const save = store.get('save', { id: null, clean: 0, played: 0, train: 0, real: 0, traces: [] });
save.id ??= Array.from({ length: 16 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
const persist = () => store.set('save', save);

const { size: SIZE, radius: RADIUS, levels, depth: DEPTH } = await (await fetch('levels/levels.json')).json();
const training = levels.filter(l => l.kind === 'training').sort((a, b) => a.difficulty - b.difficulty || b.gap - a.gap);
const unread = levels.filter(l => l.kind === 'real');
const images = new Map();
function image(level, kind = '') {
  const key = level.id + kind;
  if (!images.has(key)) {
    const im = new Image();
    im.src = `levels/${key}.webp`;
    images.set(key, im);
    // Depth sheets are large once decoded, so keep only the last few.
    const sheets = [...images.keys()].filter(k => k.endsWith('-depth'));
    if (sheets.length > 3) images.delete(sheets[0]);
  }
  return images.get(key);
}
const ready = im => im?.complete && im.naturalWidth > 0;
const HALF = (DEPTH.grid ** 2 - 1) / 2;

let level, img, path = [], state = 'menu', mode = 'training', zoom = 3, cam = [256, 256];
let sheet, peek = 0, peekTo = 0, sliding = false, scrolled = 0;     // depth, in tiles from the traced slice
let pointer = null, backing = false, startedAt = 0, room = null;
const keys = new Set();

function load(l) {
  level = l; img = image(l); sheet = image(l, '-depth');
  peek = peekTo = 0; sliding = false;
  path = [l.start.slice()]; cam = l.start.slice(); startedAt = 0;
  pointer = null; backing = false; keys.clear();
  state = 'play';
  $('menu').hidden = $('result').hidden = true;
  $('hud').hidden = $('tools').hidden = $('depth').hidden = false;
  $('where').textContent = l.kind === 'real' ? 'PHerc. 125, unread' : 'Training, PHerc. 1667';
  $('hint').textContent = 'Hold and steer the blue dot along its layer';
  view.focus({ preventScroll: true });
}

function start(m) {
  mode = m;
  if (m === 'training') { load(training[save.train % training.length]); image(training[(save.train + 1) % training.length]); }
  else {
    // Every fourth real level is a training one, to keep checking that the player is reliable.
    save.realTurn = (save.realTurn ?? 0) + 1;
    load(save.realTurn % 4 === 0 ? training[Math.floor(Math.random() * training.length)] : unread[save.real % unread.length]);
  }
}

function menu() {
  state = 'menu'; leaveRoom();
  $('menu').hidden = false;
  $('result').hidden = $('hud').hidden = $('tools').hidden = $('depth').hidden = true;
  const open = save.clean >= NEED;
  $('real').hidden = !open;
  $('play').textContent = open ? 'Train' : save.played ? 'Keep training' : 'Play';
  $('tally').textContent = open
    ? `${save.traces.length} ${save.traces.length === 1 ? 'trace' : 'traces'} made on the unread scroll.`
    : `${NEED - save.clean} clean ${NEED - save.clean === 1 ? 'run' : 'runs'} to go before you can trace a scroll nobody has read.`;
  level = training[4]; img = image(level); path = []; cam = [256, 256]; peek = peekTo = 0;
}

function finish() {
  state = 'done';
  const seconds = (performance.now() - startedAt) / 1000;
  const trace = path.map(p => p.map(v => Math.round(Math.max(0, Math.min(SIZE, v)) * 10) / 10));
  send(trace, seconds);
  $('hud').hidden = $('tools').hidden = $('depth').hidden = true; peek = peekTo = 0;
  $('result').hidden = false;
  $('copy').hidden = true;
  $('again').hidden = !!room;
  $('next').hidden = false;
  $('next').textContent = 'Next';
  if (level.kind === 'training') {
    const g = grade(trace, level), pct = Math.round(g.accuracy * 100);
    save.played++;
    if (g.clean) save.clean++;
    if (mode === 'training' && !room) save.train++;
    $('verdict').textContent = g.clean ? `${pct}% on the layer` : g.switched ? 'You switched layers' : `${pct}%, too loose`;
    $('why').textContent = g.clean
      ? (save.clean === NEED ? 'Three clean runs. The unread scroll is open to you now.' : 'Yellow is the published expert path. Yours stayed with it.')
      : 'Yellow is the published expert path. Slow down where two layers touch, and back up if you slip.';
  } else {
    save.traces.push({ level: level.id, path: trace });
    save.traces = save.traces.slice(-200);
    save.real++;
    $('verdict').textContent = 'Traced';
    $('why').textContent = 'There is no answer key for this one. When three reliable players take the same route, it can be used to help unroll the scroll.';
    $('copy').hidden = online;
  }
  persist();
  if (room) { $('next').hidden = true; $('why').textContent += ' Waiting for the others.'; }
}

// ---- Server: optional. Without one the game runs solo and keeps traces in the browser.
let online = false;
fetch('api/health').then(r => r.ok ? r.json() : null).then(j => {
  online = j?.app === 'unroll'; $('friends').hidden = !online;
}).catch(() => {});
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
function send(trace, seconds) {
  if (!online) return;
  post('api/trace', { player: save.id, level: level.id, path: trace, seconds, room: room?.code }).catch(() => {});
}
function leaveRoom() { room?.events.close(); room = null; $('race').hidden = true; }
function joinRoom(code, name) {
  leaveRoom();
  const events = new EventSource(`api/room/${encodeURIComponent(code)}?player=${save.id}&name=${encodeURIComponent(name)}`);
  room = { code, events, round: -1, sent: 0 };
  events.onmessage = e => {
    const s = JSON.parse(e.data);
    if (s.round !== room.round) { room.round = s.round; load(levels.find(l => l.id === s.level)); }
    const box = $('race'); box.hidden = false; box.textContent = '';
    for (const p of s.players) {
      const d = document.createElement('div'), n = document.createElement('span'), v = document.createElement('span'), bar = document.createElement('i');
      n.textContent = p.name; v.textContent = p.score; bar.style.width = Math.round(p.progress * 100) + '%';
      d.append(n, v, bar); box.append(d);
    }
  };
}

// ---- Steering
const at = e => [e.clientX, e.clientY];
view.addEventListener('pointerdown', e => { if (state !== 'play') return; view.setPointerCapture(e.pointerId); pointer = at(e); if (!sliding) peekTo = 0; });
view.addEventListener('pointermove', e => { if (pointer) pointer = at(e); });
for (const t of ['pointerup', 'pointercancel']) view.addEventListener(t, () => { pointer = null; });
const ARROWS = { ArrowUp: [0, -1], w: [0, -1], ArrowDown: [0, 1], s: [0, 1], ArrowLeft: [-1, 0], a: [-1, 0], ArrowRight: [1, 0], d: [1, 0] };
view.addEventListener('keydown', e => {
  if (ARROWS[e.key]) { keys.add(e.key); e.preventDefault(); }
  if (e.key === 'q' || e.key === 'e') { sliding = true; peekTo = clampPeek(peekTo + (e.key === 'e' ? .5 : -.5)); }
  if (e.key === 'Backspace') { backing = true; e.preventDefault(); }
});
addEventListener('keyup', e => { keys.delete(e.key); if (e.key === 'q' || e.key === 'e') endPeek(); if (e.key === 'Backspace') backing = false; });
addEventListener('blur', () => { endPeek(); keys.clear(); pointer = null; backing = false; });
$('back').addEventListener('pointerdown', e => { $('back').setPointerCapture(e.pointerId); backing = true; });
for (const t of ['pointerup', 'pointercancel']) $('back').addEventListener(t, () => { backing = false; });
$('back').addEventListener('contextmenu', e => e.preventDefault());
$('back').addEventListener('click', e => { if (e.detail === 0) rewind(24); });

// Depth: look through the scan, then spring back to the slice being traced.
const clampPeek = v => Math.max(-HALF, Math.min(HALF, v));
function endPeek() { sliding = false; peekTo = 0; }
const slider = $('depth');
const slideTo = e => { const b = slider.getBoundingClientRect(); peekTo = clampPeek(((e.clientY - b.top - 26) / (b.height - 52) * 2 - 1) * HALF); };
slider.addEventListener('pointerdown', e => { slider.setPointerCapture(e.pointerId); sliding = true; pointer = null; slideTo(e); });
slider.addEventListener('pointermove', e => { if (slider.hasPointerCapture(e.pointerId)) slideTo(e); });
for (const t of ['pointerup', 'pointercancel']) slider.addEventListener(t, endPeek);
slider.addEventListener('keydown', e => {
  const by = { ArrowDown: .5, ArrowRight: .5, ArrowUp: -.5, ArrowLeft: -.5 }[e.key];
  if (by) { sliding = true; peekTo = clampPeek(peekTo + by); e.preventDefault(); e.stopPropagation(); }
});
slider.addEventListener('keyup', endPeek);
view.addEventListener('wheel', e => {
  if (state !== 'play') return;
  e.preventDefault(); sliding = true; scrolled = performance.now();
  peekTo = clampPeek(peekTo + Math.sign(e.deltaY) * .5);
}, { passive: false });

function rewind(px) {
  while (path.length > 1 && px > 0) { px -= dist(path.at(-1), path.at(-2)); path.pop(); }
}

function steer(dt) {
  if (scrolled && (performance.now() - scrolled > 900 || pointer || keys.size)) { scrolled = 0; endPeek(); }
  peek += (peekTo - peek) * Math.min(1, dt * 14);
  if (Math.abs(peek - peekTo) < .02) peek = peekTo;
  $('knob').style.top = `${(peek / HALF + 1) * 50}%`;
  slider.setAttribute('aria-valuenow', Math.round(peek * 10) / 10);
  $('peeking').hidden = !peek;
  if (sliding || Math.abs(peek) > .15) return;      // tracing only happens on its own slice
  if (backing) return rewind(150 * dt);
  let v = [0, 0];
  if (pointer) {
    const dx = pointer[0] - innerWidth / 2, dy = pointer[1] - innerHeight / 2, d = Math.hypot(dx, dy);
    if (d < 8) return;
    const push = Math.min(1, d / (Math.min(innerWidth, innerHeight) * 0.32));
    v = [dx / d * push, dy / d * push];
  } else if (keys.size) {
    for (const k of keys) { v[0] += ARROWS[k][0]; v[1] += ARROWS[k][1]; }
    const d = Math.hypot(...v) || 1; v = v.map(x => x / d * 0.6);
  }
  if (!v[0] && !v[1]) return;
  startedAt ||= performance.now();
  if (length(path) > 60) $('hint').textContent = 'Slipped onto the wrong one? Back up';
  const head = path.at(-1);
  let p = [head[0] + v[0] * SPEED * dt, head[1] + v[1] * SPEED * dt];
  const r = Math.hypot(p[0] - SIZE / 2, p[1] - SIZE / 2);
  if (r > RADIUS) {
    const far = dist(p, level.start) > 120 && length(path) > 120;
    p = [SIZE / 2 + (p[0] - SIZE / 2) * RADIUS / r, SIZE / 2 + (p[1] - SIZE / 2) * RADIUS / r];
    if (far) { path.push(p); return finish(); }
  }
  if (path.length > 1 && dist(path.at(-2), p) < 2) path[path.length - 1] = p; else path.push(p);
}

// ---- Drawing
function line(c, pts, color, width) {
  c.beginPath(); pts.forEach((p, i) => i ? c.lineTo(...p) : c.moveTo(...p));
  c.strokeStyle = color; c.lineWidth = width; c.lineJoin = c.lineCap = 'round'; c.stroke();
}
function draw() {
  const dpr = Math.min(2, devicePixelRatio || 1), w = innerWidth, h = innerHeight;
  if (view.width !== Math.round(w * dpr) || view.height !== Math.round(h * dpr)) { view.width = Math.round(w * dpr); view.height = Math.round(h * dpr); }
  const short = Math.min(w, h);
  const want = state === 'play' ? Math.max(2.6, short / 190) : state === 'done' ? Math.min(w, h * 0.62) / (2 * RADIUS + 20) : Math.max(w, h) / 440;
  const aim = state === 'play' ? path.at(-1) : state === 'done' ? [SIZE / 2, SIZE / 2 + h * 0.17 / want] : [256, 256];
  const calm = matchMedia('(prefers-reduced-motion:reduce)').matches || state === 'play' && Math.abs(zoom - want) < .02 ? 1 : 0.14;
  zoom += (want - zoom) * calm; cam = cam.map((c, i) => c + (aim[i] - c) * calm);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#4a0e10'; ctx.fillRect(0, 0, w, h);
  ctx.translate(w / 2, h / 2); ctx.scale(zoom, zoom); ctx.translate(-cam[0], -cam[1]);
  if (ready(img)) ctx.drawImage(img, 0, 0, SIZE, SIZE);
  if (peek && ready(sheet)) {
    // Blend the two nearest slices so layers appear to move instead of jump.
    const t = peek + HALF, i = Math.min(DEPTH.grid ** 2 - 2, Math.floor(t));
    for (const [k, a] of [[i, 1], [i + 1, t - i]]) {
      if (!a) continue;
      ctx.globalAlpha = a;
      ctx.drawImage(sheet, k % DEPTH.grid * SIZE, Math.floor(k / DEPTH.grid) * SIZE, SIZE, SIZE, 0, 0, SIZE, SIZE);
    }
    ctx.globalAlpha = 1;
  }
  if (state === 'menu') return;
  ctx.beginPath(); ctx.rect(-900, -900, 2400, 2400); ctx.moveTo(SIZE / 2 + RADIUS, SIZE / 2); ctx.arc(SIZE / 2, SIZE / 2, RADIUS, 0, 7, true);
  ctx.fillStyle = '#4a0e10d9'; ctx.fill();
  const u = 1 / zoom;
  if (state === 'done' && level.truth) { line(ctx, level.truth, '#4a0e10', 15 * u); line(ctx, level.truth, '#f4b63f', 11 * u); }
  if (peek) ctx.globalAlpha = .45;
  if (path.length > 1) { if (state === 'play') line(ctx, path, '#fff', 7 * u); line(ctx, path, '#1757d8', 4 * u); }
  ctx.globalAlpha = 1;
  const p = path.at(-1);
  if (state === 'play') {
    if (path.length === 1) {
      const a = Math.atan2(level.heading[1], level.heading[0]);
      ctx.save(); ctx.translate(...p); ctx.rotate(a); ctx.beginPath();
      ctx.moveTo(44 * u, 0); ctx.lineTo(24 * u, -11 * u); ctx.lineTo(24 * u, 11 * u); ctx.closePath();
      ctx.fillStyle = '#1757d8'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 3 * u; ctx.stroke(); ctx.fill(); ctx.restore();
    }
    ctx.beginPath(); ctx.arc(...p, 7 * u, 0, 7); ctx.fillStyle = '#1757d8'; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 3 * u; ctx.stroke();
  }
  if (state === 'play') {
    const k = 224 / SIZE; map.setTransform(k, 0, 0, k, 0, 0); map.clearRect(0, 0, SIZE, SIZE);
    if (ready(img)) map.drawImage(img, 0, 0, SIZE, SIZE);
    line(map, path, '#fff', 14); line(map, path, '#1757d8', 9);
    map.beginPath(); map.arc(...p, 13, 0, 7); map.fillStyle = '#1757d8'; map.fill(); map.strokeStyle = '#fff'; map.lineWidth = 6; map.stroke();
  }
}
let last = performance.now();
function frame(now) {
  const dt = Math.min(.05, (now - last) / 1000); last = now;
  if (state === 'play') steer(dt);
  if (room && state === 'play' && now - room.sent > 400) {
    room.sent = now;
    post('api/progress', { player: save.id, room: room.code, progress: Math.min(1, length(path) / 430) }).catch(() => {});
  }
  draw(); requestAnimationFrame(frame);
}

$('play').onclick = () => start('training');
$('real').onclick = () => start('real');
$('next').onclick = () => start(mode === 'training' && save.clean === NEED && save.traces.length === 0 ? 'real' : mode);
$('again').onclick = () => load(level);
$('home').onclick = menu;
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText(JSON.stringify({ player: save.id, clean: save.clean, played: save.played, traces: save.traces })); $('copy').textContent = 'Copied'; }
  catch { $('copy').textContent = 'Copy blocked here'; }
};
$('friends').onclick = () => { $('join').hidden = false; $('name').focus(); };
$('join').onsubmit = e => { e.preventDefault(); const c = $('code').value.trim().toUpperCase(), n = $('name').value.trim(); if (c && n) joinRoom(c, n); };

menu();
if (location.hostname === 'localhost') window.__test = { get level() { return level; }, get state() { return state; }, get path() { return path; }, get save() { return save; }, get peek() { return peek; } };
requestAnimationFrame(frame);
