// Moonlit Courier — a complete top-down stealth game in plain canvas.
// Slip past lantern guards and watch-crystals, steal the parcel, and reach
// the moon gate unseen. Keyboard + mouse, three hand-built levels, vision
// cones clipped by cover, suspicion meters, pebble distractions, smoke,
// locked doors, ratings — and no network, no build step, no dependencies.

import { LEVELS, TILE, COLS, ROWS } from './levels.js';
import { initAudio, toggleMute, isMuted, sfx } from './audio.js';

const W = 1280, H = 800, HUD = 80;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);
const angDiff = (a, b) => {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
};
const tileCenter = (tx, ty) => ({ x: tx * TILE + TILE / 2, y: HUD + ty * TILE + TILE / 2 });
// Deterministic per-tile hash so decoration never flickers between frames.
const hash = (x, y, s = 0) => {
  let h = (x * 374761393 + y * 668265263 + s * 1442695041) | 0;
  h = (h ^ (h >> 13)) | 0; h = Math.imul(h, 1274126177);
  return ((h ^ (h >> 16)) >>> 0) / 4294967295;
};

const SOLID = new Set(['#', 'C']);
const VISION_BLOCK = new Set(['#', 'C']);

let screen = 'title';           // title | intro | play | caught | complete | campaign
let levelIndex = 0;
let level = null;               // runtime level state
let showHelp = false;
let shotMode = null;
let elapsed = 0;                // global clock for animation
let campaign = { detections: 0, time: 0, levels: 0 };
let buttons = [];

const keys = new Set();
const mouse = { x: W / 2, y: H / 2, down: false };

addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  if (e.repeat) return;
  keys.add(k);
  initAudio();
  if (k === 'm') { toggleMute(); toast(isMuted() ? 'Sound off' : 'Sound on'); }
  if (screen === 'title') {
    if (k === 'enter' || k === ' ') startCampaign();
    if (k === 'h') showHelp = !showHelp;
    if (['1', '2', '3'].includes(k)) startLevel(Number(k) - 1, true);
  } else if (screen === 'intro') {
    if (k === 'enter' || k === ' ') { screen = 'play'; sfx.ui(); }
  } else if (screen === 'play') {
    if (k === 'f') dropSmoke();
    if (k === 'e') useDoor();
    if (k === 'r') restartLevel();
    if (k === 'escape') { screen = 'title'; }
  } else if (screen === 'caught') {
    if (k === 'r' || k === 'enter' || k === ' ') restartLevel();
    if (k === 'escape') screen = 'title';
  } else if (screen === 'complete') {
    if (k === 'enter' || k === ' ') nextLevel();
    if (k === 'r') restartLevel();
  } else if (screen === 'campaign') {
    if (k === 'enter' || k === ' ' || k === 'escape') screen = 'title';
  }
});
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));

function canvasPos(e) {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) * (W / r.width), y: (e.clientY - r.top) * (H / r.height) };
}
canvas.addEventListener('mousemove', (e) => { const p = canvasPos(e); mouse.x = p.x; mouse.y = p.y; });
canvas.addEventListener('mousedown', (e) => {
  initAudio();
  const p = canvasPos(e); mouse.x = p.x; mouse.y = p.y; mouse.down = true;
  for (const b of buttons) {
    if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) { b.action(); return; }
  }
  if (screen === 'play') throwPebble(p.x, p.y);
  else if (screen === 'intro') { screen = 'play'; sfx.ui(); }
});
addEventListener('mouseup', () => { mouse.down = false; });
canvas.addEventListener('contextmenu', (e) => { e.preventDefault(); if (screen === 'play') dropSmoke(); });

// ---------------------------------------------------------------- levels

function loadLevel(index) {
  const def = LEVELS[index];
  const grid = def.map.map((row) => row.split(''));
  const L = {
    def, grid, time: 0, detections: 0, pebblesUsed: 0,
    pebbles: def.pebbles, smoke: def.smoke,
    hasParcel: false, hasKey: false, doorOpen: false,
    player: { x: 60, y: HUD + 60, dir: 0, speed: 0, sneak: false, stepT: 0, moving: false },
    guards: [], cameras: [], particles: [], pebbleFlights: [], smokes: [],
    parcel: null, key: null, exit: null, lamps: [], toast: null, toastT: 0,
    shake: 0, flash: 0, seen: 0,
  };
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    const ch = grid[y][x]; const c = tileCenter(x, y);
    if (ch === 'P') { L.player.x = c.x; L.player.y = c.y; grid[y][x] = '.'; }
    if (ch === '*') L.parcel = { x: c.x, y: c.y, taken: false };
    if (ch === 'K') L.key = { x: c.x, y: c.y, taken: false };
    if (ch === 'X' && !L.exit) L.exit = { x: c.x, y: c.y };
    if (ch === 'L') L.lamps.push({ x: c.x, y: c.y, phase: hash(x, y, 7) * 6.28 });
  }
  L.guards = def.guards.map((g, i) => {
    const start = tileCenter(g.patrol[0][0], g.patrol[0][1]);
    return {
      x: start.x, y: start.y, dir: i * 1.7, patrol: g.patrol.map(([x, y]) => tileCenter(x, y)),
      wp: 1 % g.patrol.length, speedMul: g.speed, state: 'patrol', meter: 0,
      waitT: 0, lookDir: 0, target: null, lastSeen: null, loseT: 0, stepT: hash(i, 3) * 0.4,
      range: 235, fov: 1.15, id: i,
    };
  });
  L.cameras = def.cameras.map((c) => {
    const p = tileCenter(c.x, c.y);
    return { x: p.x, y: p.y, base: c.base, sweep: c.sweep, period: c.period, dir: c.base, meter: 0, range: 215, fov: 0.85, cooldown: 0 };
  });
  // Ambient fireflies drifting over the yard.
  for (let i = 0; i < 42; i++) {
    L.particles.push({
      kind: 'firefly', x: Math.random() * W, y: HUD + Math.random() * (H - HUD),
      vx: (Math.random() - 0.5) * 14, vy: (Math.random() - 0.5) * 10,
      life: 999, phase: Math.random() * 6.28,
    });
  }
  level = L;
  return L;
}

function tileAt(px, py) {
  const tx = Math.floor(px / TILE), ty = Math.floor((py - HUD) / TILE);
  if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) return '#';
  return level.grid[ty][tx];
}
function isSolidAt(px, py) {
  const ch = tileAt(px, py);
  if (SOLID.has(ch)) return true;
  if (ch === 'D' && !level.doorOpen) return true;
  return false;
}
function blocksVisionAt(px, py) {
  const ch = tileAt(px, py);
  if (VISION_BLOCK.has(ch)) return true;
  if (ch === 'D' && !level.doorOpen) return true;
  return false;
}
// Circle-vs-grid movement: try each axis so the courier slides along cover.
function moveCircle(e, dx, dy, r) {
  const tryPos = (nx, ny) => {
    for (const [ox, oy] of [[-r, -r], [r, -r], [-r, r], [r, r], [0, -r], [0, r], [-r, 0], [r, 0]]) {
      if (isSolidAt(nx + ox * 0.72, ny + oy * 0.72)) return false;
    }
    return true;
  };
  if (tryPos(e.x + dx, e.y)) e.x += dx;
  if (tryPos(e.x, e.y + dy)) e.y += dy;
  e.x = clamp(e.x, 18, W - 18);
  e.y = clamp(e.y, HUD + 18, H - 18);
}
function lineOfSight(ax, ay, bx, by) {
  const d = dist(ax, ay, bx, by);
  const steps = Math.max(1, Math.ceil(d / 7));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (blocksVisionAt(ax + (bx - ax) * t, ay + (by - ay) * t)) return false;
  }
  for (const s of level.smokes) {
    // A smoke cloud between watcher and courier breaks the line.
    const vx = bx - ax, vy = by - ay;
    const t = clamp(((s.x - ax) * vx + (s.y - ay) * vy) / (d * d || 1), 0, 1);
    if (dist(ax + vx * t, ay + vy * t, s.x, s.y) < s.r * 0.8) return false;
  }
  return true;
}
function toast(text) {
  if (!level) return;
  level.toast = text; level.toastT = 2.6;
}

// ---------------------------------------------------------------- actions

function startCampaign() {
  campaign = { detections: 0, time: 0, levels: 0 };
  startLevel(0, false);
}
function startLevel(index, single) {
  levelIndex = index;
  if (single) campaign = { detections: 0, time: 0, levels: 0 };
  loadLevel(index);
  screen = 'intro';
  sfx.ui();
}
function restartLevel() {
  loadLevel(levelIndex);
  screen = 'play';
  sfx.ui();
}
function nextLevel() {
  if (levelIndex + 1 >= LEVELS.length) { screen = 'campaign'; return; }
  startLevel(levelIndex + 1, false);
}

function throwPebble(tx, ty) {
  const L = level, p = L.player;
  if (L.pebbles <= 0) { toast('No pebbles left'); return; }
  const d = dist(p.x, p.y, tx, ty);
  const maxRange = 330;
  const t = d > maxRange ? maxRange / d : 1;
  const gx = p.x + (tx - p.x) * t, gy = Math.max(HUD + 16, p.y + (ty - p.y) * t);
  L.pebbles--; L.pebblesUsed++;
  L.pebbleFlights.push({ x0: p.x, y0: p.y, x1: gx, y1: gy, t: 0, dur: 0.38 + d / 1400 });
  p.dir = Math.atan2(gy - p.y, gx - p.x);
  sfx.pebbleThrow();
}
function pebbleLands(x, y) {
  sfx.pebbleLand();
  ring(x, y, '#ffd98a');
  for (const g of level.guards) {
    if (g.state !== 'alert' && dist(g.x, g.y, x, y) < 285 && lineOfSight(g.x, g.y, x, y) !== null) {
      if (dist(g.x, g.y, x, y) < 285) investigate(g, x, y, 0.45);
    }
  }
}
function dropSmoke() {
  const L = level;
  if (L.smoke <= 0) { toast('No smoke bombs left'); return; }
  L.smoke--;
  L.smokes.push({ x: L.player.x, y: L.player.y, r: 30, life: 4.2 });
  for (let i = 0; i < 26; i++) {
    L.particles.push({
      kind: 'smoke', x: L.player.x + (Math.random() - 0.5) * 50, y: L.player.y + (Math.random() - 0.5) * 40,
      vx: (Math.random() - 0.5) * 36, vy: -14 - Math.random() * 22, life: 1.6 + Math.random() * 1.6, phase: Math.random() * 6.28,
    });
  }
  sfx.smoke();
  toast('Smoke! Break their line of sight');
}
function useDoor() {
  const L = level, p = L.player;
  if (L.doorOpen) return;
  let nearDoor = false;
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    if (L.grid[y][x] === 'D') {
      const c = tileCenter(x, y);
      if (dist(p.x, p.y, c.x, c.y) < 86) nearDoor = true;
    }
  }
  if (!nearDoor) return;
  if (L.hasKey) {
    L.doorOpen = true; sfx.door(); toast('The brass key turns. The vault is open.');
  } else {
    sfx.locked(); toast('Locked. You need the brass key.');
  }
}
function ring(x, y, color) {
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    level.particles.push({ kind: 'spark', x, y, vx: Math.cos(a) * 90, vy: Math.sin(a) * 90, life: 0.45, phase: 0, color });
  }
}
function investigate(g, x, y, meterFloor) {
  if (g.state === 'alert') return;
  g.state = 'investigate';
  g.target = { x, y };
  g.meter = Math.max(g.meter, meterFloor);
  g.waitT = 0;
}
function raiseAlert(g) {
  if (g.state !== 'alert') {
    level.detections++;
    level.flash = 0.35;
    sfx.alert();
    toast('Spotted! Break line of sight — or use smoke (F)');
  }
  g.state = 'alert';
  g.meter = 1;
  g.loseT = 0;
}

// ---------------------------------------------------------------- update

function playerVisibility() {
  // How exposed the courier is right now: 0 hidden .. 1.6 lamplit and loud.
  const L = level, p = L.player;
  const ch = tileAt(p.x, p.y);
  if (ch === 'B') return 0.06;                       // inside a hedge
  let v = p.sneak ? 0.45 : 1.0;
  if (ch === 'L') v *= 1.55;                        // standing in lantern light
  for (const lamp of L.lamps) {
    const d = dist(p.x, p.y, lamp.x, lamp.y);
    if (d < 105) v *= 1 + (1 - d / 105) * 0.55;
  }
  for (const s of L.smokes) if (dist(p.x, p.y, s.x, s.y) < s.r) v *= 0.08;
  return v;
}

function watcherSees(w, range, fov) {
  const p = level.player;
  const d = dist(w.x, w.y, p.x, p.y);
  if (d > range) return 0;
  const ang = Math.atan2(p.y - w.y, p.x - w.x);
  if (Math.abs(angDiff(ang, w.dir)) > fov / 2 && d > 34) return 0;
  if (!lineOfSight(w.x, w.y, p.x, p.y)) return 0;
  const vis = playerVisibility();
  if (vis < 0.1 && d > 52) return 0;                 // hedge / smoke hides you
  return clamp((1.25 - d / range) * vis, 0, 1.6);
}

function updateGuard(g, dt) {
  const L = level, p = L.player;
  const seen = watcherSees(g, g.range, g.fov);
  if (seen > 0) {
    const was = g.meter;
    g.meter = clamp(g.meter + seen * dt * 1.15, 0, 1);
    g.lastSeen = { x: p.x, y: p.y };
    if (g.meter >= 1) raiseAlert(g);
    else if (g.meter > 0.38 && g.state === 'patrol') {
      investigate(g, p.x, p.y, g.meter);
      if (was <= 0.38) sfx.suspicious();
    }
  } else {
    g.meter = clamp(g.meter - dt * (g.state === 'alert' ? 0.05 : 0.16), 0, 1);
  }

  let tx = null, ty = null, speed = 0;
  if (g.state === 'patrol') {
    const wp = g.patrol[g.wp];
    if (g.waitT > 0) {
      g.waitT -= dt;
      g.dir += Math.sin(elapsed * 0.9 + g.id * 2.1) * dt * 0.85;   // scanning look
    } else if (dist(g.x, g.y, wp.x, wp.y) < 12) {
      g.wp = (g.wp + 1) % g.patrol.length;
      g.waitT = 1.1;
    } else { tx = wp.x; ty = wp.y; speed = 74 * g.speedMul; }
  } else if (g.state === 'investigate') {
    const t = g.target || g.patrol[g.wp];
    if (dist(g.x, g.y, t.x, t.y) > 16) { tx = t.x; ty = t.y; speed = 104 * g.speedMul; }
    else {
      g.waitT += dt;
      g.dir += Math.sin(elapsed * 2.2 + g.id) * dt * 2.4;
      if (g.waitT > 1.9) { g.state = 'patrol'; g.waitT = 0; g.meter = Math.min(g.meter, 0.3); }
    }
  } else if (g.state === 'alert') {
    const t = seen > 0 ? p : (g.lastSeen || p);
    if (seen > 0) g.loseT = 0; else g.loseT += dt;
    if (dist(g.x, g.y, t.x, t.y) > 8) { tx = t.x; ty = t.y; speed = 168 * g.speedMul; }
    if (g.loseT > 3.4) {
      g.state = 'investigate'; g.target = { x: t.x, y: t.y }; g.waitT = 0; g.meter = 0.55;
      toast('You shook them off… stay quiet');
    }
  }

  if (tx !== null) {
    const ang = Math.atan2(ty - g.y, tx - g.x);
    g.dir += clamp(angDiff(ang, g.dir), -dt * 3.4, dt * 3.4);
    const step = speed * dt;
    const before = { x: g.x, y: g.y };
    moveCircle(g, Math.cos(g.dir) * step, Math.sin(g.dir) * step, 13);
    if (dist(before.x, before.y, g.x, g.y) < step * 0.25) {
      // Blocked by cover: nudge around it, or give up the waypoint.
      moveCircle(g, Math.cos(g.dir + Math.PI / 2) * step, Math.sin(g.dir + Math.PI / 2) * step, 13);
      if (g.state === 'patrol') g.waitT = Math.max(g.waitT, 0.4);
    }
    g.stepT -= dt;
    if (g.stepT <= 0) { g.stepT = 0.42; dust(g.x, g.y, 'rgba(150,165,220,'); }
  }

  // Running feet carry. Sneaking feet do not.
  if (!p.sneak && p.moving && g.state === 'patrol' && dist(g.x, g.y, p.x, p.y) < 92) {
    investigate(g, p.x, p.y, 0.4);
  }
  if (dist(g.x, g.y, p.x, p.y) < 27) caught(g);
}

function dust(x, y, prefix) {
  level.particles.push({
    kind: 'dust', x: x + (Math.random() - 0.5) * 10, y: y + 10,
    vx: (Math.random() - 0.5) * 12, vy: -6 - Math.random() * 8, life: 0.7, phase: 0, prefix,
  });
}

function caught() {
  if (screen !== 'play') return;
  screen = 'caught';
  level.shake = 0.5;
  sfx.caught();
}

function update(dt) {
  elapsed += dt;
  if (!level) return;
  const L = level, p = L.player;

  for (const pt of L.particles) {
    pt.life -= dt;
    pt.x += pt.vx * dt; pt.y += pt.vy * dt;
    if (pt.kind === 'firefly') {
      pt.vx += Math.sin(elapsed * 0.7 + pt.phase) * dt * 7;
      pt.vy += Math.cos(elapsed * 0.55 + pt.phase) * dt * 6;
      pt.x = clamp(pt.x, 8, W - 8); pt.y = clamp(pt.y, HUD + 8, H - 8);
      pt.life = 999;
    }
  }
  L.particles = L.particles.filter((pt) => pt.life > 0);
  if (L.toastT > 0) L.toastT -= dt;
  L.shake = Math.max(0, L.shake - dt);
  L.flash = Math.max(0, L.flash - dt);

  if (screen !== 'play') return;
  L.time += dt;

  // --- courier movement (WASD / arrows, Shift sneaks)
  let mx = 0, my = 0;
  if (keys.has('a') || keys.has('arrowleft')) mx -= 1;
  if (keys.has('d') || keys.has('arrowright')) mx += 1;
  if (keys.has('w') || keys.has('arrowup')) my -= 1;
  if (keys.has('s') || keys.has('arrowdown')) my += 1;
  p.sneak = keys.has('shift');
  p.moving = mx !== 0 || my !== 0;
  if (p.moving) {
    const len = Math.hypot(mx, my);
    const speed = (p.sneak ? 104 : 196) * (tileAt(p.x, p.y) === 'B' ? 0.62 : 1);
    moveCircle(p, (mx / len) * speed * dt, (my / len) * speed * dt, 12);
    p.dir = Math.atan2(my, mx);
    p.speed = speed;
    p.stepT -= dt;
    if (p.stepT <= 0) { p.stepT = p.sneak ? 0.5 : 0.3; sfx.step(p.sneak); dust(p.x, p.y, 'rgba(190,205,255,'); }
  } else p.speed = 0;

  // --- pebble flights
  for (const f of L.pebbleFlights) {
    f.t += dt / f.dur;
    if (f.t >= 1 && !f.landed) { f.landed = true; pebbleLands(f.x1, f.y1); }
  }
  L.pebbleFlights = L.pebbleFlights.filter((f) => f.t < 1.05);

  // --- smoke clouds grow, then thin out
  for (const s of L.smokes) {
    s.life -= dt;
    s.r = Math.min(96, s.r + dt * 130);
  }
  L.smokes = L.smokes.filter((s) => s.life > 0);

  // --- watchers
  L.seen = 0;
  for (const g of L.guards) { updateGuard(g, dt); L.seen = Math.max(L.seen, g.meter); }
  for (const c of L.cameras) {
    c.dir = c.base + Math.sin(elapsed * (Math.PI * 2 / c.period)) * c.sweep;
    c.cooldown = Math.max(0, c.cooldown - dt);
    const seen = watcherSees(c, c.range, c.fov);
    if (seen > 0 && c.cooldown <= 0) {
      c.meter = clamp(c.meter + seen * dt * 0.95, 0, 1);
      if (c.meter >= 1) {
        c.meter = 0.35; c.cooldown = 3;
        L.detections++; L.flash = 0.35; sfx.alert();
        toast('A watch-crystal saw you! Guards are coming');
        for (const g of L.guards) investigate(g, p.x, p.y, 0.7);
      }
    } else c.meter = clamp(c.meter - dt * 0.22, 0, 1);
    L.seen = Math.max(L.seen, c.meter);
  }

  // --- pickups and the gate
  if (L.parcel && !L.parcel.taken && dist(p.x, p.y, L.parcel.x, L.parcel.y) < 30) {
    L.parcel.taken = true; L.hasParcel = true;
    sfx.pickup(); ring(L.parcel.x, L.parcel.y, '#ffd98a');
    toast('Parcel secured. Now reach the moon gate — unseen.');
  }
  if (L.key && !L.key.taken && dist(p.x, p.y, L.key.x, L.key.y) < 30) {
    L.key.taken = true; L.hasKey = true;
    sfx.key(); ring(L.key.x, L.key.y, '#ffe9a8');
    toast('Brass key lifted. Press E at the locked door.');
  }
  if (L.exit && dist(p.x, p.y, L.exit.x, L.exit.y) < 34) {
    if (L.hasParcel) completeLevel();
    else if (!L.exitHintT || L.time - L.exitHintT > 3) {
      L.exitHintT = L.time;
      toast('The gate is open, but the parcel is still inside.');
    }
  }
}

function rating() {
  const L = level;
  if (L.detections === 0) return { grade: 'S', label: 'Ghost — never seen' };
  if (L.detections <= 2) return { grade: 'A', label: 'Shadow — barely a rumour' };
  if (L.detections <= 5) return { grade: 'B', label: 'Whisper — seen, but gone' };
  return { grade: 'C', label: 'Ruckus — the whole yard knows' };
}
function completeLevel() {
  const L = level;
  campaign.detections += L.detections;
  campaign.time += L.time;
  campaign.levels++;
  screen = levelIndex + 1 >= LEVELS.length ? 'campaign' : 'complete';
  sfx.win();
  for (let i = 0; i < 60; i++) {
    L.particles.push({
      kind: 'spark', x: L.exit.x, y: L.exit.y,
      vx: (Math.random() - 0.5) * 260, vy: -Math.random() * 240,
      life: 1 + Math.random(), phase: 0, color: ['#ffd98a', '#9fd8ff', '#c8ffb0'][i % 3],
    });
  }
}

// ---------------------------------------------------------------- render

function conePolygon(x, y, dir, range, fov) {
  // Ray-march the cone so cover genuinely clips what a guard can see.
  const pts = [{ x, y }];
  const rays = 26;
  for (let i = 0; i <= rays; i++) {
    const a = dir - fov / 2 + (fov * i) / rays;
    let d = range;
    for (let s = 10; s <= range; s += 9) {
      if (blocksVisionAt(x + Math.cos(a) * s, y + Math.sin(a) * s)) { d = s; break; }
    }
    pts.push({ x: x + Math.cos(a) * d, y: y + Math.sin(a) * d });
  }
  return pts;
}
function drawCone(w, range, fov, meter, alert) {
  const pts = conePolygon(w.x, w.y, w.dir, range, fov);
  const grad = ctx.createRadialGradient(w.x, w.y, 8, w.x, w.y, range);
  const heat = alert ? 1 : meter;
  const rC = Math.round(255), gC = Math.round(214 - heat * 130), bC = Math.round(120 - heat * 80);
  grad.addColorStop(0, `rgba(${rC},${gC},${bC},${0.34 + heat * 0.22})`);
  grad.addColorStop(1, `rgba(${rC},${gC},${bC},0.03)`);
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = `rgba(${rC},${gC},${bC},0.28)`;
  ctx.lineWidth = 1.2;
  ctx.stroke();
}

function drawFloorAndProps() {
  const L = level;
  // Night yard floor: deep blue stone with a whisper of checker + wear.
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    const px = x * TILE, py = HUD + y * TILE;
    const ch = L.grid[y][x];
    const even = (x + y) % 2 === 0;
    ctx.fillStyle = even ? '#1a2447' : '#17203f';
    ctx.fillRect(px, py, TILE, TILE);
    if (hash(x, y, 1) > 0.72) {
      ctx.fillStyle = 'rgba(255,255,255,0.035)';
      ctx.fillRect(px + 6 + hash(x, y, 2) * 22, py + 6 + hash(x, y, 3) * 22, 5, 3);
    }
    if (ch === 'L') {
      const g = ctx.createRadialGradient(px + 20, py + 20, 4, px + 20, py + 20, 118);
      g.addColorStop(0, 'rgba(255,205,120,0.34)');
      g.addColorStop(1, 'rgba(255,205,120,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(px + 20, py + 20, 118, 0, 6.29); ctx.fill();
    }
  }
  // Rugs / worn paths for warmth in the stone.
  ctx.fillStyle = 'rgba(122,52,74,0.30)';
  ctx.fillRect(TILE * 8, HUD + TILE * 8, TILE * 16, TILE * 1);
  ctx.strokeStyle = 'rgba(255,205,140,0.22)';
  ctx.strokeRect(TILE * 8 + 4, HUD + TILE * 8 + 4, TILE * 16 - 8, TILE - 8);

  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    const ch = L.grid[y][x];
    const px = x * TILE, py = HUD + y * TILE;
    if (ch === '#') drawWall(x, y, px, py);
    else if (ch === 'C') drawCrate(px, py, hash(x, y, 5));
    else if (ch === 'B') drawHedge(px, py, x, y);
    else if (ch === 'D') drawDoor(px, py);
    else if (ch === 'L') drawLamp(px + 20, py + 20, hash(x, y, 7) * 6.28);
    else if (ch === 'c') drawCrystalBase(px + 20, py + 20);
  }
  drawExit();
  if (L.parcel && !L.parcel.taken) drawParcel(L.parcel.x, L.parcel.y);
  if (L.key && !L.key.taken) drawKey(L.key.x, L.key.y);
}

function drawWall(x, y, px, py) {
  const below = y + 1 < ROWS ? level.grid[y + 1][x] : '#';
  ctx.fillStyle = '#2c3a6e';
  ctx.fillRect(px, py, TILE, TILE);
  ctx.fillStyle = '#3a4c8c';
  ctx.fillRect(px, py, TILE, 12);
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  ctx.fillRect(px, py, TILE, 2);
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  if (hash(x, y, 4) > 0.5) ctx.fillRect(px + 4, py + 22, 14, 3);
  else ctx.fillRect(px + 20, py + 28, 13, 3);
  ctx.strokeStyle = 'rgba(8,12,30,0.55)';
  ctx.lineWidth = 1;
  ctx.strokeRect(px + 0.5, py + 0.5, TILE - 1, TILE - 1);
  if (below !== '#') {   // moonlit lip where wall meets floor
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(px, py + TILE - 5, TILE, 5);
  }
}
function drawCrate(px, py, seed) {
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath(); ctx.ellipse(px + 21, py + 36, 19, 6, 0, 0, 6.29); ctx.fill();
  const g = ctx.createLinearGradient(px, py, px, py + TILE);
  g.addColorStop(0, '#9a6b3d'); g.addColorStop(1, '#6f4a28');
  ctx.fillStyle = g;
  ctx.fillRect(px + 3, py + 4, TILE - 6, TILE - 8);
  ctx.strokeStyle = '#4e3319'; ctx.lineWidth = 2;
  ctx.strokeRect(px + 3, py + 4, TILE - 6, TILE - 8);
  ctx.beginPath();
  ctx.moveTo(px + 3, py + 4); ctx.lineTo(px + TILE - 3, py + TILE - 4);
  ctx.moveTo(px + TILE - 3, py + 4); ctx.lineTo(px + 3, py + TILE - 4);
  ctx.strokeStyle = 'rgba(78,51,25,0.65)'; ctx.lineWidth = 3; ctx.stroke();
  ctx.fillStyle = 'rgba(255,230,180,0.20)';
  ctx.fillRect(px + 3, py + 4, TILE - 6, 4);
  if (seed > 0.62) {   // a stencilled moon on some crates
    ctx.fillStyle = 'rgba(255,240,200,0.5)';
    ctx.beginPath(); ctx.arc(px + 20, py + 20, 6, 0, 6.29); ctx.fill();
    ctx.fillStyle = '#7d5730';
    ctx.beginPath(); ctx.arc(px + 23, py + 18, 5, 0, 6.29); ctx.fill();
  }
}
function drawHedge(px, py, tx, ty) {
  ctx.fillStyle = 'rgba(0,0,0,0.32)';
  ctx.beginPath(); ctx.ellipse(px + 20, py + 35, 20, 6, 0, 0, 6.29); ctx.fill();
  for (let i = 0; i < 9; i++) {
    const cx = px + 8 + hash(tx, ty, 10 + i) * 24;
    const cy = py + 9 + hash(tx, ty, 30 + i) * 22;
    const r = 8 + hash(tx, ty, 50 + i) * 7;
    const g = ctx.createRadialGradient(cx - 3, cy - 4, 2, cx, cy, r);
    g.addColorStop(0, '#3f7d4e'); g.addColorStop(1, '#1d4630');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, 6.29); ctx.fill();
  }
  ctx.fillStyle = 'rgba(190,255,200,0.5)';
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.arc(px + 8 + hash(tx, ty, 70 + i) * 24, py + 8 + hash(tx, ty, 80 + i) * 20, 1.6, 0, 6.29);
    ctx.fill();
  }
}
function drawDoor(px, py) {
  if (level.doorOpen) {
    ctx.fillStyle = 'rgba(255,217,138,0.14)';
    ctx.fillRect(px, py, TILE, TILE);
    ctx.fillStyle = '#5a3d22';
    ctx.fillRect(px, py, 7, TILE);
    return;
  }
  const g = ctx.createLinearGradient(px, py, px + TILE, py);
  g.addColorStop(0, '#6b4a2a'); g.addColorStop(1, '#4a3018');
  ctx.fillStyle = g;
  ctx.fillRect(px + 2, py + 2, TILE - 4, TILE - 4);
  ctx.strokeStyle = '#2e1d0d'; ctx.lineWidth = 2;
  ctx.strokeRect(px + 2, py + 2, TILE - 4, TILE - 4);
  ctx.fillStyle = '#c9a227';
  ctx.beginPath(); ctx.arc(px + 20, py + 18, 5, 0, 6.29); ctx.fill();
  ctx.fillRect(px + 18.4, py + 20, 3.2, 7);
  ctx.fillStyle = 'rgba(255,233,168,0.9)';
  ctx.font = 'bold 9px Georgia, serif'; ctx.textAlign = 'center';
  ctx.fillText('LOCKED', px + 20, py + 37);
}
function drawLamp(x, y, phase) {
  const flicker = 0.9 + Math.sin(elapsed * 7 + phase) * 0.06 + Math.sin(elapsed * 13 + phase * 2) * 0.04;
  ctx.fillStyle = '#232c52';
  ctx.fillRect(x - 2, y - 2, 4, 16);
  const g = ctx.createRadialGradient(x, y - 8, 2, x, y - 8, 30 * flicker);
  g.addColorStop(0, 'rgba(255,226,160,0.95)');
  g.addColorStop(0.35, 'rgba(255,196,96,0.55)');
  g.addColorStop(1, 'rgba(255,196,96,0)');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(x, y - 8, 30 * flicker, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#ffe9b0';
  ctx.beginPath(); ctx.arc(x, y - 8, 5.5, 0, 6.29); ctx.fill();
  ctx.strokeStyle = '#3a2c14'; ctx.lineWidth = 1.6;
  ctx.strokeRect(x - 7, y - 16, 14, 15);
  ctx.beginPath(); ctx.moveTo(x - 9, y - 16); ctx.lineTo(x, y - 22); ctx.lineTo(x + 9, y - 16); ctx.closePath();
  ctx.fillStyle = '#2c3a6e'; ctx.fill();
}
function drawCrystalBase(x, y) {
  ctx.fillStyle = '#232c52';
  ctx.beginPath(); ctx.arc(x, y, 11, 0, 6.29); ctx.fill();
  ctx.strokeStyle = '#7fd4ff'; ctx.lineWidth = 1.6; ctx.stroke();
}
function drawExit() {
  const L = level;
  if (!L.exit) return;
  const x = Math.min(L.exit.x, W - 44), y = L.exit.y;
  const ready = L.hasParcel;
  const pulse = 0.75 + Math.sin(elapsed * 2.6) * 0.25;
  const g = ctx.createRadialGradient(x, y, 4, x, y, 92);
  g.addColorStop(0, ready ? `rgba(150,255,190,${0.4 * pulse})` : 'rgba(140,170,255,0.22)');
  g.addColorStop(1, 'rgba(120,255,190,0)');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(x, y, 92, 0, 6.29); ctx.fill();
  // Stone arch with a crescent keystone: the moon gate.
  ctx.fillStyle = '#46589c';
  ctx.fillRect(x - 26, y - 44, 10, 88);
  ctx.fillRect(x + 16, y - 44, 10, 88);
  ctx.beginPath(); ctx.arc(x, y - 40, 27, Math.PI, 0); ctx.lineTo(x + 27, y - 30); ctx.lineTo(x - 27, y - 30); ctx.closePath();
  ctx.fill();
  ctx.fillStyle = ready ? '#c8ffd8' : '#aebfff';
  ctx.beginPath(); ctx.arc(x, y - 52, 9, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#46589c';
  ctx.beginPath(); ctx.arc(x + 4, y - 55, 7.5, 0, 6.29); ctx.fill();
  ctx.font = 'bold 13px Georgia, serif'; ctx.textAlign = 'right';
  ctx.fillStyle = ready ? '#c8ffd8' : '#aebfff';
  ctx.fillText(ready ? 'MOON GATE — GO!' : 'MOON GATE', W - 12, y + 58);
}
function drawParcel(x, y) {
  const bob = Math.sin(elapsed * 3) * 3;
  const g = ctx.createRadialGradient(x, y + bob, 2, x, y + bob, 52);
  g.addColorStop(0, 'rgba(255,217,138,0.55)'); g.addColorStop(1, 'rgba(255,217,138,0)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y + bob, 52, 0, 6.29); ctx.fill();
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath(); ctx.ellipse(x, y + 15, 17, 5, 0, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#b07a45';
  ctx.fillRect(x - 16, y - 12 + bob, 32, 24);
  ctx.fillStyle = '#c98d54';
  ctx.fillRect(x - 16, y - 12 + bob, 32, 7);
  ctx.strokeStyle = '#7a4d24'; ctx.lineWidth = 2;
  ctx.strokeRect(x - 16, y - 12 + bob, 32, 24);
  ctx.strokeStyle = '#e8c87a'; ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(x, y - 12 + bob); ctx.lineTo(x, y + 12 + bob);
  ctx.moveTo(x - 16, y + bob); ctx.lineTo(x + 16, y + bob);
  ctx.stroke();
  ctx.fillStyle = '#ffe9a8';
  ctx.font = 'bold 12px Georgia, serif'; ctx.textAlign = 'center';
  ctx.fillText('THE PARCEL', x, y - 24 + bob);
}
function drawKey(x, y) {
  const bob = Math.sin(elapsed * 3.4) * 3;
  const g = ctx.createRadialGradient(x, y + bob, 2, x, y + bob, 44);
  g.addColorStop(0, 'rgba(255,233,168,0.5)'); g.addColorStop(1, 'rgba(255,233,168,0)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y + bob, 44, 0, 6.29); ctx.fill();
  ctx.strokeStyle = '#f2c94c'; ctx.lineWidth = 4; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.arc(x - 8, y + bob, 7, 0, 6.29); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x - 2, y + bob); ctx.lineTo(x + 16, y + bob); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x + 11, y + bob); ctx.lineTo(x + 11, y + 7 + bob); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x + 16, y + bob); ctx.lineTo(x + 16, y + 9 + bob); ctx.stroke();
  ctx.fillStyle = '#ffe9a8';
  ctx.font = 'bold 12px Georgia, serif'; ctx.textAlign = 'center';
  ctx.fillText('BRASS KEY', x, y - 20 + bob);
}

function drawCourier(p) {
  const hidden = tileAt(p.x, p.y) === 'B';
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.beginPath(); ctx.ellipse(0, 13, 15, 6, 0, 0, 6.29); ctx.fill();
  if (hidden) ctx.globalAlpha = 0.55;
  const crouch = p.sneak ? 0.86 : 1;
  ctx.scale(1, crouch);
  // Teal cloak, seen from above, hem swaying as she moves.
  const sway = p.moving ? Math.sin(elapsed * (p.sneak ? 7 : 11)) * 2.2 : 0;
  const cloak = ctx.createRadialGradient(-4, -6, 3, 0, 0, 19);
  cloak.addColorStop(0, '#2fa8a0'); cloak.addColorStop(1, '#14524e');
  ctx.fillStyle = cloak;
  ctx.beginPath();
  ctx.moveTo(Math.cos(p.dir) * 15, Math.sin(p.dir) * 15);
  ctx.quadraticCurveTo(Math.cos(p.dir + 2.2) * 16 + sway, Math.sin(p.dir + 2.2) * 16, Math.cos(p.dir + Math.PI) * 17, Math.sin(p.dir + Math.PI) * 17);
  ctx.quadraticCurveTo(Math.cos(p.dir - 2.2) * 16 - sway, Math.sin(p.dir - 2.2) * 16, Math.cos(p.dir) * 15, Math.sin(p.dir) * 15);
  ctx.fill();
  ctx.strokeStyle = 'rgba(6,40,38,0.8)'; ctx.lineWidth = 1.6; ctx.stroke();
  // Hood + face shadow + amber scarf trailing behind.
  ctx.strokeStyle = '#f2a541'; ctx.lineWidth = 4.5; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(Math.cos(p.dir + Math.PI) * 8, Math.sin(p.dir + Math.PI) * 8);
  ctx.quadraticCurveTo(
    Math.cos(p.dir + Math.PI + 0.5) * 20 + sway * 1.6, Math.sin(p.dir + Math.PI + 0.5) * 20,
    Math.cos(p.dir + Math.PI + 0.9) * 26 + sway * 2.4, Math.sin(p.dir + Math.PI + 0.9) * 26);
  ctx.stroke();
  ctx.fillStyle = '#1b7a72';
  ctx.beginPath(); ctx.arc(Math.cos(p.dir) * 4, Math.sin(p.dir) * 4, 9.5, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#f4c99b';
  ctx.beginPath(); ctx.arc(Math.cos(p.dir) * 8, Math.sin(p.dir) * 8, 5.4, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#123f3c';
  ctx.beginPath(); ctx.arc(Math.cos(p.dir) * 6.4, Math.sin(p.dir) * 6.4, 5.8, p.dir + 2.2, p.dir + 4.1); ctx.fill();
  if (level.hasParcel) {
    ctx.fillStyle = '#b07a45';
    ctx.fillRect(-7, -4, 14, 11);
    ctx.strokeStyle = '#e8c87a'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, -4); ctx.lineTo(0, 7); ctx.stroke();
  }
  ctx.restore();
  if (p.sneak && screen === 'play') {
    ctx.fillStyle = 'rgba(190,230,255,0.85)';
    ctx.font = '11px Georgia, serif'; ctx.textAlign = 'center';
    ctx.fillText('sneaking', p.x, p.y - 26);
  }
}

function drawGuard(g) {
  ctx.save();
  ctx.translate(g.x, g.y);
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.beginPath(); ctx.ellipse(0, 13, 15, 6, 0, 0, 6.29); ctx.fill();
  const bob = Math.sin(elapsed * 8 + g.id * 2) * 1.1;
  // Navy uniform coat with brass buttons, from above.
  const coat = ctx.createRadialGradient(-4, -6, 3, 0, 0, 18);
  coat.addColorStop(0, g.state === 'alert' ? '#7a3049' : '#3d4f96');
  coat.addColorStop(1, g.state === 'alert' ? '#4a1c2e' : '#232f5e');
  ctx.fillStyle = coat;
  ctx.beginPath(); ctx.arc(0, bob * 0.4, 15.5, 0, 6.29); ctx.fill();
  ctx.strokeStyle = 'rgba(10,14,38,0.85)'; ctx.lineWidth = 1.6; ctx.stroke();
  // Shoulder boards.
  for (const s of [-1, 1]) {
    const sx = Math.cos(g.dir + s * 1.85) * 13, sy = Math.sin(g.dir + s * 1.85) * 13;
    ctx.fillStyle = '#c9a227';
    ctx.beginPath(); ctx.arc(sx, sy + bob * 0.4, 4.2, 0, 6.29); ctx.fill();
  }
  // Cap with a brass badge, facing the way he looks.
  ctx.fillStyle = '#f0c297';
  ctx.beginPath(); ctx.arc(Math.cos(g.dir) * 5, Math.sin(g.dir) * 5 + bob * 0.4, 6.4, 0, 6.29); ctx.fill();
  ctx.fillStyle = g.state === 'alert' ? '#5e2438' : '#2c3a6e';
  ctx.beginPath(); ctx.arc(Math.cos(g.dir) * 3.4, Math.sin(g.dir) * 3.4 + bob * 0.4, 7.6, g.dir + 1.7, g.dir + 4.6); ctx.fill();
  ctx.fillStyle = '#ffd98a';
  ctx.beginPath(); ctx.arc(Math.cos(g.dir) * 9.5, Math.sin(g.dir) * 9.5 + bob * 0.4, 2.2, 0, 6.29); ctx.fill();
  // Lantern in hand — the source of his cone.
  const lx = Math.cos(g.dir + 0.62) * 17, ly = Math.sin(g.dir + 0.62) * 17 + bob;
  const lg = ctx.createRadialGradient(lx, ly, 1, lx, ly, 26);
  lg.addColorStop(0, 'rgba(255,230,170,0.95)'); lg.addColorStop(1, 'rgba(255,200,100,0)');
  ctx.fillStyle = lg;
  ctx.beginPath(); ctx.arc(lx, ly, 26, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#ffe9b0';
  ctx.fillRect(lx - 3.4, ly - 4.4, 6.8, 8.8);
  ctx.strokeStyle = '#3a2c14'; ctx.lineWidth = 1.4;
  ctx.strokeRect(lx - 3.4, ly - 4.4, 6.8, 8.8);
  ctx.restore();

  // Suspicion / alert marker + meter above his head.
  if (g.meter > 0.03 || g.state !== 'patrol') {
    const mx = g.x, my = g.y - 34;
    ctx.font = 'bold 21px Georgia, serif'; ctx.textAlign = 'center';
    ctx.fillStyle = g.state === 'alert' ? '#ff5d5d' : '#ffd98a';
    ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 3;
    const mark = g.state === 'alert' ? '!' : '?';
    ctx.strokeText(mark, mx, my);
    ctx.fillText(mark, mx, my);
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(mx - 17, my + 5, 34, 5);
    ctx.fillStyle = g.meter > 0.75 ? '#ff5d5d' : '#ffd98a';
    ctx.fillRect(mx - 16, my + 6, 32 * clamp(g.meter, 0, 1), 3);
  }
}

function drawCamera(c) {
  ctx.save();
  ctx.translate(c.x, c.y);
  const eyeX = Math.cos(c.dir) * 7, eyeY = Math.sin(c.dir) * 7;
  const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 17);
  g.addColorStop(0, '#bfe9ff'); g.addColorStop(1, '#2c6e9e');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(0, -15); ctx.lineTo(11, 0); ctx.lineTo(0, 15); ctx.lineTo(-11, 0); ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#dff4ff'; ctx.lineWidth = 1.6; ctx.stroke();
  ctx.fillStyle = c.meter > 0.05 ? '#ff5d5d' : '#123a56';
  ctx.beginPath(); ctx.arc(eyeX, eyeY, 4.4, 0, 6.29); ctx.fill();
  ctx.restore();
  if (c.meter > 0.03) {
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(c.x - 17, c.y - 30, 34, 5);
    ctx.fillStyle = c.meter > 0.75 ? '#ff5d5d' : '#9fd8ff';
    ctx.fillRect(c.x - 16, c.y - 29, 32 * clamp(c.meter, 0, 1), 3);
  }
}

function drawParticles() {
  for (const pt of level.particles) {
    if (pt.kind === 'firefly') {
      const a = 0.25 + 0.55 * Math.abs(Math.sin(elapsed * 1.4 + pt.phase));
      ctx.fillStyle = `rgba(255,240,170,${a})`;
      ctx.beginPath(); ctx.arc(pt.x, pt.y, 2, 0, 6.29); ctx.fill();
    } else if (pt.kind === 'smoke') {
      ctx.fillStyle = `rgba(200,212,240,${clamp(pt.life / 2.4, 0, 0.4)})`;
      ctx.beginPath(); ctx.arc(pt.x, pt.y, 17 + (2.4 - pt.life) * 9, 0, 6.29); ctx.fill();
    } else if (pt.kind === 'dust') {
      ctx.fillStyle = `${pt.prefix}${clamp(pt.life * 0.32, 0, 0.3)})`;
      ctx.beginPath(); ctx.arc(pt.x, pt.y, 4.5, 0, 6.29); ctx.fill();
    } else if (pt.kind === 'spark') {
      ctx.fillStyle = pt.color || '#ffd98a';
      ctx.globalAlpha = clamp(pt.life, 0, 1);
      ctx.beginPath(); ctx.arc(pt.x, pt.y, 2.6, 0, 6.29); ctx.fill();
      ctx.globalAlpha = 1;
    }
  }
  for (const s of level.smokes) {
    const g = ctx.createRadialGradient(s.x, s.y, 6, s.x, s.y, s.r);
    g.addColorStop(0, 'rgba(212,224,250,0.62)');
    g.addColorStop(0.7, 'rgba(205,218,245,0.34)');
    g.addColorStop(1, 'rgba(205,218,245,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.29); ctx.fill();
  }
  for (const f of level.pebbleFlights) {
    const t = clamp(f.t, 0, 1);
    const x = f.x0 + (f.x1 - f.x0) * t;
    const y = f.y0 + (f.y1 - f.y0) * t - Math.sin(t * Math.PI) * 42;
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath(); ctx.ellipse(f.x0 + (f.x1 - f.x0) * t, f.y0 + (f.y1 - f.y0) * t + 4, 5, 2.4, 0, 0, 6.29); ctx.fill();
    ctx.fillStyle = '#d8deee';
    ctx.beginPath(); ctx.arc(x, y, 4, 0, 6.29); ctx.fill();
  }
}

function fmtTime(s) {
  const m = Math.floor(s / 60), ss = Math.floor(s % 60);
  return `${m}:${String(ss).padStart(2, '0')}`;
}

function drawHUD() {
  const L = level;
  const g = ctx.createLinearGradient(0, 0, 0, HUD);
  g.addColorStop(0, '#101a3d'); g.addColorStop(1, '#0b1226');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, HUD);
  ctx.fillStyle = 'rgba(255,217,138,0.5)';
  ctx.fillRect(0, HUD - 2, W, 2);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#f2d492';
  ctx.font = 'bold 21px Georgia, serif';
  ctx.fillText(L.def.name, 22, 32);
  ctx.fillStyle = '#c7d4ff';
  ctx.font = '15.5px Georgia, serif';
  const objective = !L.hasParcel
    ? (L.key && !L.hasKey && !L.doorOpen ? 'Objective: lift the brass key, open the vault, steal the parcel'
      : 'Objective: steal the parcel')
    : 'Objective: reach the moon gate unseen';
  ctx.fillText(objective, 22, 58);

  // Alert eye: the fullest suspicion meter anywhere.
  const ex = W / 2 - 90, ey = 24;
  ctx.fillStyle = '#93a5d8';
  ctx.font = '13px Georgia, serif'; ctx.textAlign = 'center';
  ctx.fillText(L.seen > 0.97 ? 'SPOTTED' : L.seen > 0.38 ? 'SUSPICIOUS' : 'UNSEEN', W / 2, 20);
  ctx.strokeStyle = 'rgba(160,180,255,0.6)'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.ellipse(W / 2, ey + 16, 34, 15, 0, 0, 6.29); ctx.stroke();
  ctx.fillStyle = L.seen > 0.75 ? '#ff5d5d' : L.seen > 0.38 ? '#ffd98a' : '#7fd4a8';
  ctx.beginPath(); ctx.arc(W / 2, ey + 16, 4 + L.seen * 7, 0, 6.29); ctx.fill();
  ctx.fillStyle = 'rgba(0,0,0,0.5)';
  ctx.fillRect(ex, 62, 180, 7);
  ctx.fillStyle = L.seen > 0.75 ? '#ff5d5d' : '#ffd98a';
  ctx.fillRect(ex + 1, 63, 178 * clamp(L.seen, 0, 1), 5);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#dfe7ff';
  ctx.font = '16px Georgia, serif';
  ctx.fillText(`Pebbles ${'●'.repeat(L.pebbles)}${'○'.repeat(Math.max(0, L.def.pebbles - L.pebbles))}   Smoke ${'◆'.repeat(L.smoke)}${'◇'.repeat(Math.max(0, L.def.smoke - L.smoke))}`, W - 22, 32);
  ctx.fillStyle = '#93a5d8';
  ctx.font = '14.5px Georgia, serif';
  ctx.fillText(`${L.hasKey && !L.doorOpen ? 'Brass key in pocket · ' : ''}Time ${fmtTime(L.time)} · Detections ${L.detections}${isMuted() ? ' · muted' : ''}`, W - 22, 58);

  if (L.toast && L.toastT > 0) {
    ctx.globalAlpha = clamp(L.toastT, 0, 1);
    ctx.font = 'bold 19px Georgia, serif'; ctx.textAlign = 'center';
    const wdt = ctx.measureText(L.toast).width + 44;
    ctx.fillStyle = 'rgba(8,12,30,0.82)';
    ctx.beginPath(); ctx.roundRect(W / 2 - wdt / 2, HUD + 14, wdt, 38, 10); ctx.fill();
    ctx.strokeStyle = 'rgba(255,217,138,0.55)'; ctx.stroke();
    ctx.fillStyle = '#ffe9b0';
    ctx.fillText(L.toast, W / 2, HUD + 39);
    ctx.globalAlpha = 1;
  }
}

function drawAim() {
  if (screen !== 'play' || level.pebbles <= 0) return;
  const p = level.player;
  const d = dist(p.x, p.y, mouse.x, mouse.y);
  if (d < 40 || mouse.y < HUD) return;
  const t = Math.min(1, 330 / d);
  const gx = p.x + (mouse.x - p.x) * t, gy = p.y + (mouse.y - p.y) * t;
  ctx.strokeStyle = 'rgba(255,233,176,0.55)';
  ctx.setLineDash([4, 7]); ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(gx, gy); ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = 'rgba(255,233,176,0.9)';
  ctx.beginPath(); ctx.arc(gx, gy, 9 + Math.sin(elapsed * 5) * 2, 0, 6.29); ctx.stroke();
  ctx.fillStyle = 'rgba(255,233,176,0.9)';
  ctx.beginPath(); ctx.arc(gx, gy, 2.4, 0, 6.29); ctx.fill();
}

function drawWorld() {
  ctx.save();
  if (level.shake > 0) {
    ctx.translate((Math.random() - 0.5) * level.shake * 16, (Math.random() - 0.5) * level.shake * 16);
  }
  drawFloorAndProps();
  for (const c of level.cameras) drawCone(c, c.range, c.fov, c.meter, c.meter > 0.97);
  for (const g of level.guards) drawCone(g, g.range, g.fov, g.meter, g.state === 'alert');
  drawAim();
  drawCourier(level.player);
  for (const g of level.guards) drawGuard(g);
  for (const c of level.cameras) drawCamera(c);
  drawParticles();
  // Vignette to pull the eye to the lantern light.
  const v = ctx.createRadialGradient(W / 2, H / 2 + 40, 380, W / 2, H / 2 + 40, 860);
  v.addColorStop(0, 'rgba(2,4,14,0)');
  v.addColorStop(1, 'rgba(2,4,14,0.5)');
  ctx.fillStyle = v;
  ctx.fillRect(0, HUD, W, H - HUD);
  if (level.flash > 0) {
    ctx.fillStyle = `rgba(255,70,70,${level.flash * 0.5})`;
    ctx.fillRect(0, HUD, W, H - HUD);
  }
  ctx.restore();
  drawHUD();
}

// ---------------------------------------------------------------- screens

function button(x, y, w, h, label, action, primary = false) {
  buttons.push({ x, y, w, h, action });
  const hover = mouse.x >= x && mouse.x <= x + w && mouse.y >= y && mouse.y <= y + h;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 12);
  ctx.fillStyle = primary ? (hover ? '#f2c94c' : '#e0b13e') : (hover ? 'rgba(70,92,170,0.9)' : 'rgba(38,52,110,0.85)');
  ctx.fill();
  ctx.strokeStyle = primary ? '#ffe9a8' : 'rgba(160,180,255,0.55)';
  ctx.lineWidth = 1.6; ctx.stroke();
  ctx.fillStyle = primary ? '#2a1e05' : '#e8eeff';
  ctx.font = 'bold 19px Georgia, serif'; ctx.textAlign = 'center';
  ctx.fillText(label, x + w / 2, y + h / 2 + 7);
}
function panel(w, h) {
  const x = W / 2 - w / 2, y = H / 2 - h / 2;
  ctx.fillStyle = 'rgba(7,11,26,0.78)';
  ctx.fillRect(0, 0, W, H);
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 18);
  const g = ctx.createLinearGradient(x, y, x, y + h);
  g.addColorStop(0, '#16204a'); g.addColorStop(1, '#0d1531');
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = 'rgba(255,217,138,0.6)'; ctx.lineWidth = 2; ctx.stroke();
  return { x, y, w, h };
}
function centerText(text, y, font, color) {
  ctx.font = font; ctx.fillStyle = color; ctx.textAlign = 'center';
  ctx.fillText(text, W / 2, y);
}

function drawTitle() {
  // A painted night: moon, rooftops, and two lantern cones sweeping below.
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#0a1130'); sky.addColorStop(0.62, '#14204e'); sky.addColorStop(1, '#1a2447');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 130; i++) {
    const sx = hash(i, 11) * W, sy = hash(i, 23) * 430;
    ctx.fillStyle = `rgba(255,255,255,${0.25 + hash(i, 31) * 0.65})`;
    ctx.fillRect(sx, sy, hash(i, 41) > 0.85 ? 2.4 : 1.4, hash(i, 41) > 0.85 ? 2.4 : 1.4);
  }
  const mg = ctx.createRadialGradient(1168, 104, 10, 1168, 104, 170);
  mg.addColorStop(0, 'rgba(255,240,200,0.55)'); mg.addColorStop(1, 'rgba(255,240,200,0)');
  ctx.fillStyle = mg; ctx.beginPath(); ctx.arc(1168, 104, 170, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#f7ead0';
  ctx.beginPath(); ctx.arc(1168, 104, 48, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#0d1638';
  ctx.beginPath(); ctx.arc(1194, 86, 43, 0, 6.29); ctx.fill();
  // Rooftops with lit windows.
  for (let i = 0; i < 9; i++) {
    const bx = i * 152 - 30, bh = 150 + hash(i, 51) * 130, by = H - bh;
    ctx.fillStyle = i % 2 ? '#0c1430' : '#0a1128';
    ctx.fillRect(bx, by, 158, bh);
    ctx.beginPath();
    ctx.moveTo(bx - 8, by); ctx.lineTo(bx + 79, by - 46 - hash(i, 61) * 26); ctx.lineTo(bx + 166, by); ctx.closePath();
    ctx.fill();
    for (let wy = 0; wy < 4; wy++) for (let wx = 0; wx < 4; wx++) {
      if (hash(i * 17 + wx, wy, 71) > 0.55) {
        ctx.fillStyle = 'rgba(255,205,120,0.85)';
        ctx.fillRect(bx + 20 + wx * 34, by + 26 + wy * 38, 13, 17);
      }
    }
  }
  // Decorative sweeping cones on the street.
  for (const [cx, phase] of [[300, 0], [980, 2.4]]) {
    const dir = -Math.PI / 2 + Math.sin(elapsed * 0.45 + phase) * 0.85;
    const grad = ctx.createRadialGradient(cx, 700, 8, cx, 700, 300);
    grad.addColorStop(0, 'rgba(255,214,120,0.34)'); grad.addColorStop(1, 'rgba(255,214,120,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(cx, 700);
    ctx.arc(cx, 700, 300, dir - 0.5, dir + 0.5);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#ffe9b0';
    ctx.beginPath(); ctx.arc(cx, 700, 6, 0, 6.29); ctx.fill();
  }

  centerText('MOONLIT COURIER', 196, 'bold 76px Georgia, serif', '#f7ead0');
  centerText('Steal the parcel. Reach the moon gate. Never be seen.', 244, 'italic 25px Georgia, serif', '#c7d4ff');
  centerText('A tiny stealth game of lantern guards, watch-crystals, hedges and thrown pebbles.', 282, '17px Georgia, serif', '#93a5d8');

  if (showHelp) {
    const p = panel(760, 400);
    centerText('How to vanish', p.y + 58, 'bold 32px Georgia, serif', '#f2d492');
    const lines = [
      'WASD / arrows — move        Shift — sneak (slow, quiet, harder to spot)',
      'Mouse — aim        Click — throw a pebble to lure guards away',
      'F / right-click — smoke bomb        E — unlock a door        R — restart',
      '',
      'Yellow cones are eyes. Cover, crates and hedges break line of sight;',
      'lantern light exposes you, darkness and smoke hide you.',
      'A ? means curious, a ! means run. Cameras summon every guard.',
      'Steal the parcel in each of the three districts, then slip out',
      'the moon gate. Fewer detections earn a ghostlier grade.',
    ];
    lines.forEach((line, i) => centerText(line, p.y + 112 + i * 30, '17.5px Georgia, serif', '#dfe7ff'));
    button(W / 2 - 110, p.y + 330, 220, 48, 'Back', () => { showHelp = false; });
    return;
  }
  button(W / 2 - 150, 330, 300, 58, 'Begin the night  ▶', startCampaign, true);
  button(W / 2 - 150, 404, 300, 50, 'How to play', () => { showHelp = true; sfx.ui(); });
  centerText('or jump straight to a district:', 496, '15px Georgia, serif', '#93a5d8');
  ['I · Lantern Yard', 'II · Warehouse', 'III · Moon Gate'].forEach((label, i) => {
    button(W / 2 - 330 + i * 228, 512, 212, 46, label, () => startLevel(i, true));
  });
  centerText('Keyboard + mouse · sound on for lantern-light footsteps · M mutes', 606, '15px Georgia, serif', '#7d90c4');
}

function drawIntro() {
  drawWorld();
  const p = panel(720, 330);
  centerText(level.def.name, p.y + 70, 'bold 40px Georgia, serif', '#f7ead0');
  centerText(level.def.brief, p.y + 122, '19px Georgia, serif', '#dfe7ff');
  centerText(level.def.tip, p.y + 162, 'italic 17px Georgia, serif', '#ffd98a');
  centerText(`Guards ${level.guards.length} · Watch-crystals ${level.cameras.length} · Pebbles ${level.pebbles} · Smoke ${level.smoke}`, p.y + 212, '16px Georgia, serif', '#93a5d8');
  button(W / 2 - 130, p.y + 242, 260, 54, 'Slip in  ▶', () => { screen = 'play'; sfx.ui(); }, true);
}
function drawCaught() {
  drawWorld();
  const p = panel(640, 320);
  centerText('CAUGHT IN THE LANTERN LIGHT', p.y + 78, 'bold 36px Georgia, serif', '#ff8d8d');
  centerText('A hand closes on your cloak. The parcel stays behind… this time.', p.y + 128, '18px Georgia, serif', '#dfe7ff');
  centerText(`Survived ${fmtTime(level.time)} · Detections ${level.detections}`, p.y + 168, '16px Georgia, serif', '#93a5d8');
  button(W / 2 - 260, p.y + 206, 240, 54, 'Try again  (R)', restartLevel, true);
  button(W / 2 + 20, p.y + 206, 240, 54, 'Title', () => { screen = 'title'; });
}
function statsLines() {
  const r = rating();
  return { r, lines: [
    `Time ${fmtTime(level.time)}      Detections ${level.detections}      Pebbles thrown ${level.pebblesUsed}`,
  ] };
}
function drawComplete() {
  drawWorld();
  const { r, lines } = statsLines();
  const p = panel(680, 360);
  centerText('THROUGH THE MOON GATE', p.y + 66, 'bold 36px Georgia, serif', '#c8ffd8');
  centerText(r.grade, p.y + 168, 'bold 96px Georgia, serif', '#f2c94c');
  centerText(r.label, p.y + 208, 'italic 20px Georgia, serif', '#dfe7ff');
  lines.forEach((line, i) => centerText(line, p.y + 246 + i * 28, '16.5px Georgia, serif', '#93a5d8'));
  button(W / 2 - 260, p.y + 282, 240, 52, 'Next district  ▶', nextLevel, true);
  button(W / 2 + 20, p.y + 282, 240, 52, 'Replay for S', restartLevel);
}
function drawCampaign() {
  if (level) drawWorld();
  const p = panel(720, 400);
  centerText('THE NIGHT IS YOURS', p.y + 70, 'bold 42px Georgia, serif', '#f7ead0');
  centerText('Three parcels delivered, and the lanterns never learned your name.', p.y + 118, '18px Georgia, serif', '#dfe7ff');
  const grade = campaign.detections === 0 ? 'S' : campaign.detections <= 4 ? 'A' : campaign.detections <= 10 ? 'B' : 'C';
  centerText(grade, p.y + 228, 'bold 100px Georgia, serif', '#f2c94c');
  centerText(`Total time ${fmtTime(campaign.time)} · Total detections ${campaign.detections} · Districts ${campaign.levels}/${LEVELS.length}`, p.y + 272, '17px Georgia, serif', '#93a5d8');
  button(W / 2 - 140, p.y + 306, 280, 54, 'Back to title', () => { screen = 'title'; }, true);
}

// Screenshot staging: ?shot=cover|alert|title|complete renders a real,
// deterministic moment of the game for the entry's screenshots.
function stageShot(name) {
  shotMode = name;
  if (name === 'title') { screen = 'title'; elapsed = 1.4; return; }
  if (name === 'cover') {
    loadLevel(0); screen = 'play'; elapsed = 2.2;
    const p = level.player;
    const c = tileCenter(13, 8); p.x = c.x; p.y = c.y; p.dir = -0.5; p.sneak = true; p.moving = true;
    level.guards[0].x = tileCenter(16, 5).x; level.guards[0].y = tileCenter(16, 5).y;
    level.guards[0].dir = 2.55; level.guards[0].meter = 0.42; level.guards[0].state = 'investigate';
    level.guards[1].x = tileCenter(21, 8).x; level.guards[1].y = tileCenter(21, 8).y; level.guards[1].dir = Math.PI;
    level.guards[2].x = tileCenter(12, 15).x; level.guards[2].y = tileCenter(12, 15).y; level.guards[2].dir = 0.15;
    mouse.x = tileCenter(18, 6).x; mouse.y = tileCenter(18, 6).y;
    level.seen = 0.42; level.time = 47;
    toast('Stay out of the lantern light…');
  } else if (name === 'alert') {
    loadLevel(2); screen = 'play'; elapsed = 3.1;
    const p = level.player;
    const c = tileCenter(16, 9); p.x = c.x; p.y = c.y; p.dir = 0.2; p.moving = true;
    level.hasParcel = true; level.parcel.taken = true; level.hasKey = true; level.doorOpen = true;
    level.guards[2].x = tileCenter(12, 9).x; level.guards[2].y = tileCenter(12, 9).y;
    level.guards[2].dir = 0; level.guards[2].state = 'alert'; level.guards[2].meter = 1;
    level.guards[0].x = tileCenter(11, 3).x; level.guards[0].y = tileCenter(11, 3).y; level.guards[0].dir = 1.35; level.guards[0].meter = 0.55;
    level.guards[3].x = tileCenter(19, 13).x; level.guards[3].y = tileCenter(19, 13).y; level.guards[3].dir = -1.5;
    level.cameras[1].meter = 0.7;
    level.smokes.push({ x: tileCenter(14, 10).x, y: tileCenter(14, 10).y, r: 88, life: 4 });
    level.seen = 1; level.time = 96; level.detections = 1; level.pebbles = 4; level.smoke = 2;
    toast('Spotted! Break line of sight — or use smoke (F)');
  } else if (name === 'complete') {
    loadLevel(1); screen = 'complete'; elapsed = 2.6;
    level.hasParcel = true; level.parcel.taken = true; level.doorOpen = true; level.hasKey = true;
    level.player.x = level.exit.x - 60; level.player.y = level.exit.y; level.player.dir = 0;
    level.time = 83; level.detections = 0; level.pebblesUsed = 2; level.seen = 0;
    for (let i = 0; i < 40; i++) {
      level.particles.push({
        kind: 'spark', x: level.exit.x + (hash(i, 91) - 0.5) * 190, y: level.exit.y - hash(i, 93) * 170,
        vx: 0, vy: 0, life: 2, phase: 0, color: ['#ffd98a', '#9fd8ff', '#c8ffb0'][i % 3],
      });
    }
  }
}

function draw() {
  buttons = [];
  ctx.clearRect(0, 0, W, H);
  if (screen === 'title') drawTitle();
  else if (screen === 'intro') drawIntro();
  else if (screen === 'play') drawWorld();
  else if (screen === 'caught') drawCaught();
  else if (screen === 'complete') drawComplete();
  else if (screen === 'campaign') drawCampaign();
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!shotMode) update(dt);
  else { elapsed += dt * 0.25; if (level && level.toastT > 0) level.toastT = 2; }
  draw();
  requestAnimationFrame(frame);
}

const shot = new URLSearchParams(location.search).get('shot');
if (shot) stageShot(shot);
else { loadLevel(0); screen = 'title'; }
window.__moonlit = { get screen() { return screen; }, get level() { return level; }, startLevel, restartLevel };
requestAnimationFrame(frame);
