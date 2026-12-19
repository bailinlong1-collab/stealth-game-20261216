// Moonlit Courier — a complete top-down stealth game in plain canvas.
// Slip past lantern guards and watch-crystals, steal the parcel, and reach
// the moon gate unseen. Keyboard + mouse, three hand-built levels, vision
// cones clipped by cover, suspicion meters, pebble distractions, smoke,
// locked doors, ratings — and no network, no build step, no dependencies.

import { LEVELS, TILE, COLS, ROWS } from './levels.js';
import { initAudio, toggleMute, isMuted, sfx } from './audio.js';
import { drawCloseView, closeCamera } from './close-view.js';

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
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};

const SOLID = new Set(['#', 'C']);
const HEAR_RUN = 92; // how far running footsteps carry, in pixels
const VISION_BLOCK = new Set(['#', 'C']);

let screen = 'title';           // title | intro | play | caught | complete | campaign
let levelIndex = 0;
let level = null;               // runtime level state
let showHelp = false;
let shotMode = null;
let elapsed = 0;                // global clock for animation
// Campaign bookkeeping is per-district so replaying a district overwrites
// that district's result instead of double-counting it (the old 4/3 bug).
let runMode = 'campaign';       // 'campaign' | 'single'
let results = [];               // results[levelIndex] = {time, detections, pebblesUsed}
let buttons = [];

// Holding V swaps the tactical map for a close tracking camera; the cover
// screenshot is staged through that same camera.
const closeViewOn = () =>
  shotMode === 'cover' || (!shotMode && screen === 'play' && keys.has('v'));

function campaignTotals() {
  const t = { detections: 0, time: 0, levels: 0, pebblesUsed: 0 };
  for (const r of results) {
    if (!r) continue;
    t.detections += r.detections;
    t.time += r.time;
    t.pebblesUsed += r.pebblesUsed;
    t.levels += 1;
  }
  return t;
}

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
    if (showHelp) {
      // While help is open it swallows keys, so Enter cannot start a run
      // from underneath the panel.
      if (['escape', 'enter', ' ', 'h'].includes(k)) { showHelp = false; sfx.ui(); }
      return;
    }
    if (k === 'enter' || k === ' ') startCampaign();
    if (k === 'h') { showHelp = true; sfx.ui(); }
    if (['1', '2', '3'].includes(k)) startLevel(Number(k) - 1, true);
  } else if (screen === 'intro') {
    if (k === 'enter' || k === ' ') { screen = 'play'; sfx.ui(); }
    if (k === 'escape') { showHelp = false; screen = 'title'; }
  } else if (screen === 'play') {
    if (k === 'f') dropSmoke();
    if (k === 'e') useDoor();
    if (k === 'r') restartLevel();
    if (k === 'escape') { showHelp = false; screen = 'title'; }
  } else if (screen === 'caught') {
    if (k === 'r' || k === 'enter' || k === ' ') restartLevel();
    if (k === 'escape') { showHelp = false; screen = 'title'; }
  } else if (screen === 'complete') {
    if (k === 'enter' || k === ' ') nextLevel();
    if (k === 'r') restartLevel();
    if (k === 'escape') { showHelp = false; screen = 'title'; }
  } else if (screen === 'campaign') {
    if (k === 'enter' || k === ' ' || k === 'escape') { showHelp = false; screen = 'title'; }
  }
});
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
// Losing focus must not leave movement keys stuck down.
const clearInput = () => { keys.clear(); mouse.down = false; };
addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => { if (document.hidden) clearInput(); });

function canvasPos(e) {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) * (W / r.width), y: (e.clientY - r.top) * (H / r.height) };
}
// Pointer positions are screen-space; when the close camera is up they must
// be unprojected into world space before aiming a pebble.
function aimTarget(p) {
  if (!closeViewOn() || p.y < HUD || !level) return p;
  const cam = closeCamera(level.player, W, H, HUD);
  return { x: cam.x + p.x / cam.z, y: cam.y + (p.y - HUD) / cam.z };
}
canvas.addEventListener('mousemove', (e) => { const p = canvasPos(e); mouse.x = p.x; mouse.y = p.y; });
canvas.addEventListener('mousedown', (e) => {
  initAudio();
  const p = canvasPos(e); mouse.x = p.x; mouse.y = p.y;
  // Only the left button throws / clicks. Right-click is smoke (below) and
  // must never also spend a pebble.
  if (e.button !== 0) return;
  mouse.down = true;
  for (const b of buttons) {
    if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) { b.action(); return; }
  }
  if (screen === 'play') {
    if (p.y >= HUD) {
      const t = aimTarget(p);
      throwPebble(t.x, t.y);
    }
  } else if (screen === 'intro') { screen = 'play'; sfx.ui(); }
});
addEventListener('mouseup', (e) => { if (e.button === 0) mouse.down = false; });
canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  initAudio();
  if (screen === 'play') dropSmoke();
});

// ---------------------------------------------------------------- levels

// --- grid navigation -------------------------------------------------------
// Guards used to walk in straight lines and wedge on corners (one patrol
// waypoint even sat inside a wall). They now route over the tile grid:
// BFS gives a tile path, steering follows it with line-of-sight shortcuts.

function tileOf(px, py) {
  return {
    tx: clamp(Math.floor(px / TILE), 0, COLS - 1),
    ty: clamp(Math.floor((py - HUD) / TILE), 0, ROWS - 1),
  };
}

function walkable(L, tx, ty) {
  if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) return false;
  const ch = L.grid[ty][tx];
  if (SOLID.has(ch)) return false;
  if (ch === 'D' && !L.doorOpen) return false;
  return true;
}

// Nearest standable tile, searching outward ring by ring. Used to repair
// authored waypoints/targets that land in masonry instead of trusting them.
function snapTile(L, tx, ty) {
  if (walkable(L, tx, ty)) return { tx, ty };
  for (let ring = 1; ring <= 7; ring++) {
    let best = null;
    let bestD = Infinity;
    for (let dy = -ring; dy <= ring; dy++) {
      for (let dx = -ring; dx <= ring; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const nx = tx + dx;
        const ny = ty + dy;
        if (!walkable(L, nx, ny)) continue;
        const d = dx * dx + dy * dy;
        if (d < bestD) { bestD = d; best = { tx: nx, ty: ny }; }
      }
    }
    if (best) return best;
  }
  return { tx: clamp(tx, 1, COLS - 2), ty: clamp(ty, 1, ROWS - 2) };
}

// Breadth-first route between tiles. Returns world-space waypoints (tile
// centres, start excluded), [] when already there, null when unreachable.
function routeTiles(L, sx, sy, gx, gy) {
  if (sx === gx && sy === gy) return [];
  if (!walkable(L, gx, gy)) return null;
  const key = (x, y) => y * COLS + x;
  const cameFrom = new Map([[key(sx, sy), -1]]);
  const queue = [[sx, sy]];
  for (let head = 0; head < queue.length; head++) {
    const [cx, cy] = queue[head];
    if (cx === gx && cy === gy) break;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (!walkable(L, nx, ny) || cameFrom.has(key(nx, ny))) continue;
      cameFrom.set(key(nx, ny), key(cx, cy));
      queue.push([nx, ny]);
    }
  }
  if (!cameFrom.has(key(gx, gy))) return null;
  const path = [];
  for (let cur = key(gx, gy); cur !== -1 && cur !== key(sx, sy); cur = cameFrom.get(cur)) {
    path.push(tileCenter(cur % COLS, Math.floor(cur / COLS)));
  }
  return path.reverse();
}

// Validate an authored patrol: snap blocked waypoints to standable tiles
// and warn about legs with no route, so level data errors surface loudly.
function checkedPatrol(L, label, raw, warnings) {
  const tiles = raw.map(([tx, ty], i) => {
    if (walkable(L, tx, ty)) return [tx, ty];
    const s = snapTile(L, tx, ty);
    warnings.push(`${label} waypoint ${i} (${tx},${ty}) blocked, snapped to (${s.tx},${s.ty})`);
    return [s.tx, s.ty];
  });
  for (let i = 0; i < tiles.length; i++) {
    const [ax, ay] = tiles[i];
    const [bx, by] = tiles[(i + 1) % tiles.length];
    if (routeTiles(L, ax, ay, bx, by) === null) {
      warnings.push(`${label} leg ${i} (${ax},${ay})->(${bx},${by}) has no route`);
    }
  }
  return tiles.map(([tx, ty]) => tileCenter(tx, ty));
}

// Can a guard body of radius r travel the straight segment without clipping
// cover? Samples the centre line plus four shoulder offsets.
function clearRun(ax, ay, bx, by, r = 12) {
  const steps = Math.max(1, Math.ceil(dist(ax, ay, bx, by) / 6));
  const off = r * 0.75;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const x = ax + (bx - ax) * t;
    const y = ay + (by - ay) * t;
    if (isSolidAt(x, y)) return false;
    if (isSolidAt(x - off, y - off) || isSolidAt(x + off, y - off)) return false;
    if (isSolidAt(x - off, y + off) || isSolidAt(x + off, y + off)) return false;
  }
  return true;
}

function wallBetween(ax, ay, bx, by) {
  const steps = Math.max(1, Math.ceil(dist(ax, ay, bx, by) / 5));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (isSolidAt(ax + (bx - ax) * t, ay + (by - ay) * t)) return true;
  }
  return false;
}

function loadLevel(index) {
  const def = LEVELS[index];
  const grid = def.map.map((row) => row.split(''));
  const L = {
    def, grid, time: 0, detections: 0, pebblesUsed: 0,
    pebbles: def.pebbles, smoke: def.smoke,
    hasParcel: false, hasKey: false, doorOpen: false,
    player: { x: 60, y: HUD + 60, dir: 0, speed: 0, sneak: false, stepT: 0, moving: false },
    guards: [], cameras: [], particles: [], pebbleFlights: [], smokes: [], ripples: [],
    parcel: null, key: null, exit: null, exits: [], lamps: [], toast: null, toastT: 0,
    shake: 0, flash: 0, seen: 0, warnings: [],
  };
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    const ch = grid[y][x]; const c = tileCenter(x, y);
    if (ch === 'P') { L.player.x = c.x; L.player.y = c.y; grid[y][x] = '.'; }
    if (ch === '*') L.parcel = { x: c.x, y: c.y, taken: false };
    if (ch === 'K') L.key = { x: c.x, y: c.y, taken: false };
    if (ch === 'X') L.exits.push({ x: c.x, y: c.y });
    if (ch === 'L') L.lamps.push({ x: c.x, y: c.y, phase: hash(x, y, 7) * 6.28 });
  }
  // The gate drawing anchors on the middle exit cell; any exit cell counts
  // for escaping, so a three-cell gate never has dead edges.
  if (L.exits.length) L.exit = { ...L.exits[Math.floor(L.exits.length / 2)] };
  L.guards = def.guards.map((g, i) => {
    const patrol = checkedPatrol(L, `district ${index + 1} guard ${i}`, g.patrol, L.warnings);
    const parcelPatrol = g.parcelPatrol
      ? checkedPatrol(L, `district ${index + 1} guard ${i} post-parcel`, g.parcelPatrol, L.warnings)
      : null;
    let parcelTarget = null;
    if (g.parcelTarget) {
      const s = snapTile(L, g.parcelTarget[0], g.parcelTarget[1]);
      parcelTarget = tileCenter(s.tx, s.ty);
    }
    const start = patrol[0];
    const facing = patrol.length > 1
      ? Math.atan2(patrol[1].y - start.y, patrol[1].x - start.x)
      : i * 1.7;
    return {
      x: start.x, y: start.y, dir: facing, patrol, parcelPatrol, parcelTarget,
      wp: 1 % patrol.length, speedMul: g.speed, state: 'patrol', meter: 0,
      waitT: 0, lookDir: 0, target: null, lastSeen: null, loseT: 0, stepT: hash(i, 3) * 0.4,
      route: [], routeKey: '', stuckT: 0, giveUpT: 0, rerouted: false,
      sentinel: g.sentinel === true,
      // A Sentinel sees farther down a narrower lane than a watchman.
      range: g.sentinel ? 300 : 235, fov: g.sentinel ? 0.75 : 1.15, id: i,
    };
  });
  if (L.warnings.length) console.warn('[Moonlit Courier] patrol checks:', L.warnings);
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
  runMode = 'campaign';
  results = [];
  startLevel(0, false);
}
function startLevel(index, single) {
  levelIndex = index;
  showHelp = false;
  runMode = single ? 'single' : 'campaign';
  if (single) results = [];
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
  if (runMode === 'single') {
    // A district picked from the title settles on its own; walking forward
    // from it stays in single-district mode instead of inventing a campaign.
    if (levelIndex + 1 < LEVELS.length) startLevel(levelIndex + 1, true);
    else { showHelp = false; screen = 'title'; }
    return;
  }
  if (levelIndex + 1 >= LEVELS.length) { screen = 'campaign'; return; }
  startLevel(levelIndex + 1, false);
}

function throwPebble(tx, ty) {
  const L = level, p = L.player;
  if (ty < HUD) return;
  if (L.pebbles <= 0) { toast('No pebbles left'); return; }
  const d = dist(p.x, p.y, tx, ty);
  const maxRange = 330;
  const t = d > maxRange ? maxRange / d : 1;
  let gx = clamp(p.x + (tx - p.x) * t, 20, W - 20);
  let gy = clamp(p.y + (ty - p.y) * t, HUD + 20, H - 20);
  // A pebble stops at the first stone wall or closed door on its arc, so it
  // can never land inside masonry and lure guards to an unreachable tile.
  const steps = Math.max(1, Math.ceil(dist(p.x, p.y, gx, gy) / 6));
  let lx = p.x;
  let ly = p.y;
  for (let i = 1; i <= steps; i++) {
    const k = i / steps;
    const nx = p.x + (gx - p.x) * k;
    const ny = p.y + (gy - p.y) * k;
    const ch = tileAt(nx, ny);
    if (ch === '#' || (ch === 'D' && !L.doorOpen)) { gx = lx; gy = ly; break; }
    lx = nx; ly = ny;
  }
  if (isSolidAt(gx, gy)) {
    const s = snapTile(L, tileOf(gx, gy).tx, tileOf(gx, gy).ty);
    const c = tileCenter(s.tx, s.ty);
    gx = c.x; gy = c.y;
  }
  L.pebbles--; L.pebblesUsed++;
  L.pebbleFlights.push({
    x0: p.x, y0: p.y, x1: gx, y1: gy, t: 0,
    dur: 0.34 + dist(p.x, p.y, gx, gy) / 1400,
  });
  p.dir = Math.atan2(gy - p.y, gx - p.x);
  sfx.pebbleThrow();
}
function pebbleLands(x, y) {
  sfx.pebbleLand();
  ring(x, y, '#ffd98a');
  // Expanding sound rings show exactly how far the clink carries.
  level.ripples.push(
    { x, y, r: 10, maxR: 155, life: 0.95, maxLife: 0.95 },
    { x, y, r: 4, maxR: 105, life: 0.72, maxLife: 0.72 },
  );
  for (const g of level.guards) {
    if (!g.sentinel && g.state !== 'alert' && dist(g.x, g.y, x, y) < 285) {
      investigate(g, x, y, 0.45);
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
  // Targets inside walls (a last-seen point behind a crate, say) snap to the
  // nearest standable tile so the guard investigates beside the cover.
  const t = tileOf(x, y);
  g.target = walkable(level, t.tx, t.ty)
    ? { x, y }
    : tileCenter(snapTile(level, t.tx, t.ty).tx, snapTile(level, t.tx, t.ty).ty);
  g.state = 'investigate';
  g.meter = Math.max(g.meter, meterFloor);
  g.waitT = 0;
  g.giveUpT = 0;
  g.route = [];
  g.routeKey = '';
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
  g.route = [];
  g.routeKey = '';
}

function backToPatrol(g) {
  g.state = 'patrol';
  g.waitT = 0;
  g.giveUpT = 0;
  g.meter = Math.min(g.meter, 0.3);
  g.route = [];
  g.routeKey = '';
  // Rejoin the patrol at whichever waypoint is closest, so recovery looks
  // like a guard returning to his rounds rather than teleporting attention.
  let best = g.wp;
  let bestD = Infinity;
  g.patrol.forEach((wp, i) => {
    const d = dist(g.x, g.y, wp.x, wp.y);
    if (d < bestD) { bestD = d; best = i; }
  });
  g.wp = best;
}

// Move a guard toward a goal, routing around cover when the straight line
// is blocked. Returns 'moving' | 'arrived' | 'unreachable'.
function steerGuard(g, goalX, goalY, speed, dt) {
  const L = level;
  let sx = goalX;
  let sy = goalY;
  if (g.stuckT <= 0.15 && clearRun(g.x, g.y, goalX, goalY)) {
    g.route = [];
    g.routeKey = '';
  } else {
    const goalTile = snapTile(L, tileOf(goalX, goalY).tx, tileOf(goalX, goalY).ty);
    const key = `${goalTile.tx},${goalTile.ty}:${L.doorOpen ? 1 : 0}`;
    if (g.routeKey !== key || g.route.length === 0 || g.stuckT > 0.3) {
      const here = tileOf(g.x, g.y);
      const start = walkable(L, here.tx, here.ty) ? here : snapTile(L, here.tx, here.ty);
      const route = routeTiles(L, start.tx, start.ty, goalTile.tx, goalTile.ty);
      if (route === null) {
        g.route = [];
        g.routeKey = key;
        return 'unreachable';
      }
      g.route = route;
      g.routeKey = key;
      g.stuckT = 0;
    }
    // Drop reached waypoints, and skip ahead whenever a later waypoint is
    // directly reachable — that keeps paths from looking like grid steps.
    while (g.route.length && dist(g.x, g.y, g.route[0].x, g.route[0].y) < 12) g.route.shift();
    while (g.route.length > 1 && clearRun(g.x, g.y, g.route[1].x, g.route[1].y)) g.route.shift();
    if (g.route.length) { sx = g.route[0].x; sy = g.route[0].y; }
  }

  const dx = sx - g.x;
  const dy = sy - g.y;
  const d = Math.hypot(dx, dy);
  if (d < 1) return 'arrived';
  const turn = angDiff(Math.atan2(dy, dx), g.dir);
  g.dir += clamp(turn, -dt * 6, dt * 6);
  // Sharp turns bleed speed, so guards pivot instead of orbiting corners.
  const step = speed * (Math.abs(turn) > 1.35 ? 0.45 : 1) * dt;
  const beforeX = g.x;
  const beforeY = g.y;
  moveCircle(g, (dx / d) * step, (dy / d) * step, 12);
  if (dist(beforeX, beforeY, g.x, g.y) < step * 0.25) {
    g.stuckT += dt;
    // Snagged on a corner: ease toward the tile centre to clear the lip.
    const c = tileCenter(tileOf(g.x, g.y).tx, tileOf(g.x, g.y).ty);
    const cd = dist(g.x, g.y, c.x, c.y);
    if (cd > 1) moveCircle(g, ((c.x - g.x) / cd) * step * 0.65, ((c.y - g.y) / cd) * step * 0.65, 12);
  } else {
    g.stuckT = Math.max(0, g.stuckT - dt * 2);
  }
  g.stepT -= dt;
  if (g.stepT <= 0) { g.stepT = 0.42; dust(g.x, g.y, 'rgba(150,165,220,'); }
  return 'moving';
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
      g.route = [];
      g.routeKey = '';
    } else { tx = wp.x; ty = wp.y; speed = 74 * g.speedMul; }
  } else if (g.state === 'investigate') {
    const t = g.target || g.patrol[g.wp];
    g.giveUpT += dt;
    if (dist(g.x, g.y, t.x, t.y) > 16 && g.giveUpT < 8.5) {
      tx = t.x; ty = t.y; speed = 104 * g.speedMul;
    } else {
      g.waitT += dt;
      g.dir += Math.sin(elapsed * 2.2 + g.id) * dt * 2.4;
      if (g.waitT > 1.9) backToPatrol(g);
    }
  } else if (g.state === 'alert') {
    const t = seen > 0 ? p : (g.lastSeen || p);
    if (seen > 0) g.loseT = 0; else g.loseT += dt;
    if (dist(g.x, g.y, t.x, t.y) > 8) { tx = t.x; ty = t.y; speed = 168 * g.speedMul; }
    if (g.loseT > 3.4) {
      g.state = 'investigate'; g.target = { x: t.x, y: t.y };
      g.waitT = 0; g.giveUpT = 0; g.meter = 0.55;
      g.route = []; g.routeKey = '';
      toast('You shook them off… stay quiet');
    }
  }

  if (tx !== null) {
    const status = steerGuard(g, tx, ty, speed, dt);
    if (status === 'unreachable') {
      // No route exists (locked vault, say): give up gracefully instead of
      // pressing against the wall forever.
      if (g.state === 'investigate') g.giveUpT = 9;
      else if (g.state === 'patrol') {
        g.wp = (g.wp + 1) % g.patrol.length;
        g.waitT = 0.6;
      }
    }
  }

  // Running feet carry; sneaking feet do not, and neither does
  // pressing into a wall without actually going anywhere.
  if (!p.sneak && p.moving && g.state === 'patrol' && dist(g.x, g.y, p.x, p.y) < HEAR_RUN) {
    investigate(g, p.x, p.y, 0.4);
  }
  // A guard cannot grab through a wall corner.
  if (dist(g.x, g.y, p.x, p.y) < 27 && !wallBetween(g.x, g.y, p.x, p.y)) caught(g);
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
  if (mx !== 0 || my !== 0) {
    const len = Math.hypot(mx, my);
    const speed = (p.sneak ? 104 : 196) * (tileAt(p.x, p.y) === 'B' ? 0.62 : 1);
    const startX = p.x, startY = p.y;
    moveCircle(p, (mx / len) * speed * dt, (my / len) * speed * dt, 12);
    // Noise, dust and speed all key off how far the courier truly
    // travelled after collisions, not off which keys are held.
    const travelled = Math.hypot(p.x - startX, p.y - startY);
    p.moving = travelled > 0.01;
    p.speed = p.moving && dt > 0 ? travelled / dt : 0;
    p.dir = Math.atan2(my, mx);
    if (p.moving) {
      p.stepT -= dt;
      if (p.stepT <= 0) { p.stepT = p.sneak ? 0.5 : 0.3; sfx.step(p.sneak); dust(p.x, p.y, 'rgba(190,205,255,'); }
    }
  } else {
    p.moving = false;
    p.speed = 0;
  }

  // --- pebble flights
  for (const f of L.pebbleFlights) {
    f.t += dt / f.dur;
    if (f.t >= 1 && !f.landed) { f.landed = true; pebbleLands(f.x1, f.y1); }
  }
  L.pebbleFlights = L.pebbleFlights.filter((f) => f.t < 1.05);

  // --- pebble sound rings expand and fade
  for (const rp of L.ripples) {
    rp.life -= dt;
    const prog = 1 - clamp(rp.life / rp.maxLife, 0, 1);
    rp.r = 10 + prog * (rp.maxR - 10);
  }
  L.ripples = L.ripples.filter((rp) => rp.life > 0);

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
    // District III answers the theft: its east guard abandons his rounds
    // and watches the lamplit shortcut to the gate, so the short way out
    // stops being the free way out.
    let shifted = false;
    for (const g of L.guards) {
      if (!g.parcelPatrol || g.rerouted) continue;
      g.rerouted = true;
      g.patrol = g.parcelPatrol;
      g.wp = 0;
      g.route = [];
      g.routeKey = '';
      g.waitT = 0;
      if (g.state !== 'alert' && g.parcelTarget) {
        investigate(g, g.parcelTarget.x, g.parcelTarget.y, 0.35);
      }
      shifted = true;
    }
    toast(shifted
      ? 'Parcel secured! A guard shifts to the lamplit east lane — slip to the moon gate.'
      : 'Parcel secured. Now reach the moon gate — unseen.');
  }
  if (L.key && !L.key.taken && dist(p.x, p.y, L.key.x, L.key.y) < 30) {
    L.key.taken = true; L.hasKey = true;
    sfx.key(); ring(L.key.x, L.key.y, '#ffe9a8');
    toast('Brass key lifted. Press E at the locked door.');
  }
  const atGate = L.exits.some((ex) => dist(p.x, p.y, ex.x, ex.y) < 34);
  if (L.exit && atGate) {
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
  if (screen !== 'play') return;
  const L = level;
  if (runMode === 'campaign') {
    // Overwrite this district's slot: replaying for a better grade replaces
    // the old result rather than adding a phantom fourth district.
    results[levelIndex] = {
      time: L.time,
      detections: L.detections,
      pebblesUsed: L.pebblesUsed,
    };
    const done = campaignTotals().levels === LEVELS.length;
    screen = levelIndex + 1 >= LEVELS.length && done ? 'campaign' : 'complete';
  } else {
    screen = 'complete';
  }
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
  // Smoke clips it too: the drawn cone must match the simulated one, or
  // players would distrust the very tool meant to save them. The close
  // camera magnifies everything, so it gets more rays and a bisection
  // refine on the first blocking contact to hide the march step.
  const detail = closeViewOn();
  const rays = detail ? 128 : 48;
  const smokes = level ? level.smokes : [];
  const pts = [{ x, y }];
  for (let i = 0; i <= rays; i++) {
    const a = dir - fov / 2 + (fov * i) / rays;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    let d = range;
    for (let s = 10; s <= range; s += 5) {
      const rx = x + ca * s;
      const ry = y + sa * s;
      if (blocksVisionAt(rx, ry)) { d = s; break; }
      if (!detail && smokes.some((sm) => Math.hypot(rx - sm.x, ry - sm.y) < sm.r * 0.78)) {
        d = s;
        break;
      }
    }
    if (detail) {
      if (d < range) {
        let lo = Math.max(0, d - 5);
        for (let n = 0; n < 5; n++) {
          const mid = (lo + d) / 2;
          if (blocksVisionAt(x + ca * mid, y + sa * mid)) d = mid;
          else lo = mid;
        }
      }
      // Exact ray-vs-disc entry for each smoke cloud.
      for (const cloud of smokes) {
        const dx = cloud.x - x;
        const dy = cloud.y - y;
        const along = dx * ca + dy * sa;
        const across = dx * sa - dy * ca;
        const rad = cloud.r * 0.78;
        const disc = rad * rad - across * across;
        if (disc < 0) continue;
        const half = Math.sqrt(disc);
        if (along + half >= 0) d = Math.min(d, Math.max(0, along - half));
      }
    }
    pts.push({ x: x + ca * d, y: y + sa * d });
  }
  return pts;
}
function drawCone(w, range, fov, meter, alert) {
  const pts = conePolygon(w.x, w.y, w.dir, range, fov);
  const grad = ctx.createRadialGradient(w.x, w.y, 8, w.x, w.y, range);
  const heat = alert ? 1 : meter;
  // Sentinel lanterns burn rose-red so his lane reads at a glance.
  const rC = 255;
  const gC = Math.round((w.sentinel ? 154 : 214) - heat * (w.sentinel ? 70 : 130));
  const bC = Math.round((w.sentinel ? 128 : 120) - heat * (w.sentinel ? 88 : 80));
  grad.addColorStop(0, `rgba(${rC},${gC},${bC},${0.34 + heat * 0.22})`);
  grad.addColorStop(1, `rgba(${rC},${gC},${bC},0.03)`);
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = alert ? 'rgba(255,96,96,0.68)' : w.sentinel ? 'rgba(255,134,116,0.52)' : `rgba(${rC},${gC},${bC},0.32)`;
  ctx.lineWidth = alert ? 2 : w.sentinel ? 1.5 : 1.2;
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
  // Rugs / worn paths for warmth in the stone (row is per-district).
  const rugRow = L.def.rugRow ?? 8;
  ctx.fillStyle = 'rgba(122,52,74,0.30)';
  ctx.fillRect(TILE * 8, HUD + TILE * rugRow, TILE * 16, TILE * 1);
  ctx.strokeStyle = 'rgba(255,205,140,0.22)';
  ctx.strokeRect(TILE * 8 + 4, HUD + TILE * rugRow + 4, TILE * 16 - 8, TILE - 8);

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
  // Context prompt when the courier is close enough to try the door.
  if (screen === 'play' && dist(level.player.x, level.player.y, px + 20, py + 20) < 86) {
    const label = level.hasKey ? 'Press E to unlock' : 'Need brass key';
    ctx.font = 'bold 12px Georgia, serif';
    const tw = ctx.measureText(label).width + 18;
    const bx = clamp(px + 20 - tw / 2, 8, W - tw - 8);
    const by = py - 24;
    ctx.fillStyle = 'rgba(8,12,30,0.88)';
    ctx.beginPath(); ctx.roundRect(bx, by, tw, 20, 6); ctx.fill();
    ctx.strokeStyle = level.hasKey ? 'rgba(255,222,120,0.8)' : 'rgba(160,180,255,0.45)';
    ctx.lineWidth = 1.2; ctx.stroke();
    ctx.fillStyle = level.hasKey ? '#ffe9a8' : '#c7d4ff';
    ctx.fillText(label, bx + tw / 2, by + 14);
  }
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
  // District III's gate sits low; keep its label on-canvas.
  const labelY = y + 58 > H - 14 ? y - 62 : y + 58;
  ctx.fillText(ready ? 'MOON GATE — GO!' : 'MOON GATE', W - 12, labelY);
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
  // A cyan rim aura keeps the courier readable inside a crimson alert cone;
  // hidden in a hedge it dims with her.
  if (!hidden) {
    const rim = ctx.createRadialGradient(0, 0, 10, 0, 0, 27);
    rim.addColorStop(0, 'rgba(120,245,255,0.30)');
    rim.addColorStop(1, 'rgba(120,245,255,0)');
    ctx.fillStyle = rim;
    ctx.beginPath(); ctx.arc(0, 0, 27, 0, 6.29); ctx.fill();
  }
  // Teal cloak, seen from above, hem swaying as she moves.
  const sway = p.moving ? Math.sin(elapsed * (p.sneak ? 7 : 11)) * 2.2 : 0;
  const cloak = ctx.createRadialGradient(-4, -6, 3, 0, 0, 19);
  cloak.addColorStop(0, '#36c2b8'); cloak.addColorStop(1, '#14524e');
  ctx.fillStyle = cloak;
  ctx.beginPath();
  ctx.moveTo(Math.cos(p.dir) * 15, Math.sin(p.dir) * 15);
  ctx.quadraticCurveTo(Math.cos(p.dir + 2.2) * 16 + sway, Math.sin(p.dir + 2.2) * 16, Math.cos(p.dir + Math.PI) * 17, Math.sin(p.dir + Math.PI) * 17);
  ctx.quadraticCurveTo(Math.cos(p.dir - 2.2) * 16 - sway, Math.sin(p.dir - 2.2) * 16, Math.cos(p.dir) * 15, Math.sin(p.dir) * 15);
  ctx.fill();
  ctx.strokeStyle = hidden ? 'rgba(110,235,240,0.45)' : 'rgba(126,249,255,0.92)';
  ctx.lineWidth = 2.2; ctx.stroke();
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
    ctx.fillStyle = '#c98d54';
    ctx.fillRect(-8, -5, 16, 12);
    ctx.strokeStyle = '#ffe28a'; ctx.lineWidth = 2.2;
    ctx.strokeRect(-8, -5, 16, 12);
    ctx.beginPath(); ctx.moveTo(0, -5); ctx.lineTo(0, 7); ctx.stroke();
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
  // Navy uniform coat with brass buttons, from above; the Sentinel
  // wears crimson with a gold rim so he is never mistaken for a watchman.
  const coat = ctx.createRadialGradient(-4, -6, 3, 0, 0, 18);
  coat.addColorStop(0, g.sentinel ? (g.state === 'alert' ? '#e03c55' : '#b82b47') : (g.state === 'alert' ? '#7a3049' : '#3d4f96'));
  coat.addColorStop(1, g.sentinel ? (g.state === 'alert' ? '#6a1428' : '#561224') : (g.state === 'alert' ? '#4a1c2e' : '#232f5e'));
  ctx.fillStyle = coat;
  ctx.beginPath(); ctx.arc(0, bob * 0.4, 15.5, 0, 6.29); ctx.fill();
  ctx.strokeStyle = g.sentinel ? 'rgba(255,198,136,0.8)' : 'rgba(10,14,38,0.85)'; ctx.lineWidth = g.sentinel ? 1.9 : 1.6; ctx.stroke();
  // Shoulder boards.
  for (const s of [-1, 1]) {
    const sx = Math.cos(g.dir + s * 1.85) * 13, sy = Math.sin(g.dir + s * 1.85) * 13;
    ctx.fillStyle = g.sentinel ? '#ffe28a' : '#c9a227';
    ctx.beginPath(); ctx.arc(sx, sy + bob * 0.4, 4.2, 0, 6.29); ctx.fill();
  }
  // Cap with a brass badge, facing the way he looks.
  ctx.fillStyle = '#f0c297';
  ctx.beginPath(); ctx.arc(Math.cos(g.dir) * 5, Math.sin(g.dir) * 5 + bob * 0.4, 6.4, 0, 6.29); ctx.fill();
  ctx.fillStyle = g.sentinel ? (g.state === 'alert' ? '#a12440' : '#7e1d33') : (g.state === 'alert' ? '#5e2438' : '#2c3a6e');
  ctx.beginPath(); ctx.arc(Math.cos(g.dir) * 3.4, Math.sin(g.dir) * 3.4 + bob * 0.4, 7.6, g.dir + 1.7, g.dir + 4.6); ctx.fill();
  ctx.fillStyle = '#ffd98a';
  ctx.beginPath(); ctx.arc(Math.cos(g.dir) * 9.5, Math.sin(g.dir) * 9.5 + bob * 0.4, 2.2, 0, 6.29); ctx.fill();
  if (g.sentinel) {
    // A diamond crest on his back: the mark of a pebble-immune Sentinel.
    const crestX = -Math.cos(g.dir) * 7.5;
    const crestY = -Math.sin(g.dir) * 7.5 + bob * 0.4;
    ctx.fillStyle = '#ff6b72';
    ctx.strokeStyle = '#ffe59c';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(crestX, crestY - 5);
    ctx.lineTo(crestX + 5, crestY);
    ctx.lineTo(crestX, crestY + 5);
    ctx.lineTo(crestX - 5, crestY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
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
  // Pebble sound rings: dashed gold circles expanding from the clink.
  for (const rp of level.ripples) {
    const a = clamp(rp.life / rp.maxLife, 0, 1);
    ctx.save();
    ctx.strokeStyle = `rgba(255,222,135,${a * 0.85})`;
    ctx.lineWidth = 2.4;
    ctx.setLineDash([7, 5]);
    ctx.beginPath(); ctx.arc(rp.x, rp.y, rp.r, 0, 6.29); ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = `rgba(255,238,185,${a * 0.42})`;
    ctx.lineWidth = 1.3;
    ctx.beginPath(); ctx.arc(rp.x, rp.y, rp.r * 0.62, 0, 6.29); ctx.stroke();
    ctx.restore();
  }
  for (const s of level.smokes) {
    // Layered soft puffs read as billowing mist rather than a hard disc,
    // with a dashed rim marking the true hiding radius.
    const g = ctx.createRadialGradient(s.x, s.y, 4, s.x, s.y, s.r);
    g.addColorStop(0, 'rgba(222,235,255,0.78)');
    g.addColorStop(0.55, 'rgba(196,216,248,0.48)');
    g.addColorStop(0.85, 'rgba(182,206,245,0.16)');
    g.addColorStop(1, 'rgba(180,204,245,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.29); ctx.fill();
    const puffs = [
      [-0.36, -0.22, 0.56, 0.34], [0.34, -0.28, 0.52, 0.30],
      [-0.24, 0.32, 0.54, 0.30], [0.38, 0.24, 0.48, 0.28],
      [0.04, -0.38, 0.46, 0.26], [-0.06, 0.10, 0.62, 0.28],
    ];
    puffs.forEach(([ox, oy, rad, alpha], i) => {
      const px = s.x + ox * s.r + Math.sin(elapsed * 0.9 + i * 1.7) * 3.5;
      const py = s.y + oy * s.r + Math.cos(elapsed * 0.8 + i * 2.1) * 3;
      const pr = s.r * rad;
      const pg = ctx.createRadialGradient(px, py, 2, px, py, pr);
      pg.addColorStop(0, `rgba(232,242,255,${alpha})`);
      pg.addColorStop(0.65, `rgba(204,222,250,${alpha * 0.45})`);
      pg.addColorStop(1, 'rgba(190,212,248,0)');
      ctx.fillStyle = pg;
      ctx.beginPath(); ctx.arc(px, py, pr, 0, 6.29); ctx.fill();
    });
    ctx.strokeStyle = 'rgba(200,228,255,0.36)';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([7, 7]);
    ctx.beginPath(); ctx.arc(s.x, s.y, s.r * 0.82, 0, 6.29); ctx.stroke();
    ctx.setLineDash([]);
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
      : (L.key && L.hasKey && !L.doorOpen ? 'Objective: unlock the vault door (E) and steal the parcel'
        : 'Objective: steal the parcel'))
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
  if (screen !== 'play' || shotMode === 'cover' || level.pebbles <= 0) return;
  const p = level.player;
  const target = aimTarget(mouse);
  const d = dist(p.x, p.y, target.x, target.y);
  if (d < 40 || target.y < HUD) return;
  const t = Math.min(1, 330 / d);
  const gx = p.x + (target.x - p.x) * t, gy = p.y + (target.y - p.y) * t;
  ctx.strokeStyle = 'rgba(255,233,176,0.55)';
  ctx.setLineDash([4, 7]); ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(gx, gy); ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = 'rgba(255,233,176,0.9)';
  ctx.beginPath(); ctx.arc(gx, gy, 9 + Math.sin(elapsed * 5) * 2, 0, 6.29); ctx.stroke();
  ctx.fillStyle = 'rgba(255,233,176,0.9)';
  ctx.beginPath(); ctx.arc(gx, gy, 2.4, 0, 6.29); ctx.fill();
}

// A dashed gold ring shows exactly how far running footsteps carry.
// It vanishes the moment the courier sneaks or stops.
function drawNoiseRing(p) {
  if (screen !== 'play' || p.sneak || !p.moving) return;
  const breathe = 0.55 + Math.sin(elapsed * 9) * 0.13;
  ctx.save();
  ctx.strokeStyle = `rgba(255,222,135,${breathe * 0.62})`;
  ctx.lineWidth = closeViewOn() ? 1.1 : 1.5;
  ctx.setLineDash([7, 6]);
  ctx.beginPath();
  ctx.arc(p.x, p.y, HEAR_RUN, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawWorld() {
  if (closeViewOn()) {
    drawCloseView({
      ctx, L: level, W, H, HUD, TILE, elapsed, hash, conePolygon, tileAt,
      fmtTime, drawAim, drawNoiseRing, drawDoor, drawParcel, drawKey, drawCamera, drawHUD, isMuted,
    });
    return;
  }
  ctx.save();
  if (level.shake > 0) {
    ctx.translate((Math.random() - 0.5) * level.shake * 16, (Math.random() - 0.5) * level.shake * 16);
  }
  drawFloorAndProps();
  for (const c of level.cameras) drawCone(c, c.range, c.fov, c.meter, c.meter > 0.97);
  for (const g of level.guards) drawCone(g, g.range, g.fov, g.meter, g.state === 'alert');
  drawNoiseRing(level.player);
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
    const p = panel(780, 470);
    centerText('How to vanish', p.y + 54, 'bold 32px Georgia, serif', '#f2d492');
    const lines = [
      'WASD / arrows — move        Shift — sneak (slow, quiet, harder to spot)',
      'Mouse — aim        Left-click — throw a pebble to lure guards away',
      'F / Right-click — smoke bomb        E — unlock door        R — restart',
      'Hold V — close tracking camera        M — mute',
      '',
      'Yellow cones are eyes. Cover, crates and hedges break line of sight;',
      'lantern light exposes you, darkness and smoke hide you.',
      'A ? means curious, a ! means run. Cameras summon every guard.',
      'Steal the parcel in each of the three districts, then slip out',
      'the moon gate. Fewer detections earn a ghostlier grade.',
    ];
    lines.forEach((line, i) => centerText(line, p.y + 104 + i * 29, '17.5px Georgia, serif', '#dfe7ff'));
    button(W / 2 - 110, p.y + 392, 220, 48, 'Back', () => { showHelp = false; });
    return;
  }
  button(W / 2 - 150, 330, 300, 58, 'Begin the night  ▶', startCampaign, true);
  button(W / 2 - 150, 404, 300, 50, 'How to play', () => { showHelp = true; sfx.ui(); });
  centerText('or jump straight to a district:', 496, '15px Georgia, serif', '#93a5d8');
  ['I · Lantern Yard', 'II · Warehouse', 'III · Moon Gate'].forEach((label, i) => {
    button(W / 2 - 330 + i * 228, 512, 212, 46, label, () => startLevel(i, true));
  });
  // Hint line on a dark pill so rooftops never swallow the text.
  const hint = 'Keyboard + mouse · sound on for lantern-light footsteps · M mutes · hold V for close-up';
  ctx.font = '15px Georgia, serif';
  const hw = ctx.measureText(hint).width + 34;
  ctx.fillStyle = 'rgba(7,11,26,0.82)';
  ctx.beginPath(); ctx.roundRect(W / 2 - hw / 2, 586, hw, 30, 15); ctx.fill();
  ctx.strokeStyle = 'rgba(160,180,255,0.28)'; ctx.lineWidth = 1; ctx.stroke();
  centerText(hint, 606, '15px Georgia, serif', '#a9bce8');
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
  const p = panel(680, 380);
  centerText('THROUGH THE MOON GATE', p.y + 62, 'bold 36px Georgia, serif', '#c8ffd8');
  centerText(level.def.name, p.y + 94, '16px Georgia, serif', '#93a5d8');
  centerText(r.grade, p.y + 190, 'bold 96px Georgia, serif', '#f2c94c');
  centerText(r.label, p.y + 230, 'italic 20px Georgia, serif', '#dfe7ff');
  lines.forEach((line, i) => centerText(line, p.y + 266 + i * 28, '16.5px Georgia, serif', '#93a5d8'));
  const lastSingle = runMode === 'single' && levelIndex + 1 >= LEVELS.length;
  if (lastSingle) {
    button(W / 2 - 260, p.y + 302, 240, 52, 'Back to title', () => { showHelp = false; screen = 'title'; }, true);
  } else {
    button(W / 2 - 260, p.y + 302, 240, 52, 'Next district  ▶', nextLevel, true);
  }
  button(W / 2 + 20, p.y + 302, 240, 52, 'Replay for S', restartLevel);
}
function drawCampaign() {
  if (level) drawWorld();
  const totals = campaignTotals();
  const p = panel(720, 400);
  centerText('THE NIGHT IS YOURS', p.y + 70, 'bold 42px Georgia, serif', '#f7ead0');
  centerText('Three parcels delivered, and the lanterns never learned your name.', p.y + 118, '18px Georgia, serif', '#dfe7ff');
  const grade = totals.detections === 0 ? 'S' : totals.detections <= 4 ? 'A' : totals.detections <= 10 ? 'B' : 'C';
  centerText(grade, p.y + 228, 'bold 100px Georgia, serif', '#f2c94c');
  centerText(`Total time ${fmtTime(totals.time)} · Total detections ${totals.detections} · Districts ${totals.levels}/${LEVELS.length}`, p.y + 272, '17px Georgia, serif', '#93a5d8');
  button(W / 2 - 140, p.y + 306, 280, 54, 'Back to title', () => { showHelp = false; screen = 'title'; }, true);
}

// Screenshot staging: ?shot=cover|lure|escape|complete|title|help renders a
// real, deterministic moment of the game for the entry's screenshots. Every
// staged count (pebbles, smoke, key, parcel) matches what the HUD shows.
function place(entity, tx, ty, dir) {
  const c = tileCenter(tx, ty);
  entity.x = c.x;
  entity.y = c.y;
  if (dir !== undefined) entity.dir = dir;
  return entity;
}

function stageShot(name) {
  shotMode = name;
  mouse.x = 0;
  mouse.y = 0;
  if (name === 'title' || name === 'help') {
    screen = 'title';
    showHelp = name === 'help';
    elapsed = 1.4;
    return;
  }
  if (name === 'cover') {
    // District III just after the theft, through the close camera: the
    // rerouted east guard's crimson cone breaks on the smoke the courier
    // dropped, and she is already sprinting for the south-east gate.
    loadLevel(2);
    screen = 'play';
    elapsed = 3.0;
    const p = level.player;
    Object.assign(p, { x: 1147, y: 683, dir: 0, moving: true, speed: 196 });
    level.hasParcel = level.parcel.taken = true;
    level.hasKey = level.key.taken = level.doorOpen = true;
    const east = level.guards[5];
    const smokeAge = (p.x - 1092) / p.speed;
    Object.assign(east, {
      x: 972, y: 655, dir: 0.2292, state: 'alert',
      meter: 1 - 0.05 * smokeAge, lastSeen: { x: 1092, y: 683 },
      loseT: smokeAge, rerouted: true, patrol: east.parcelPatrol, wp: 0,
    });
    level.cameras[2].dir = 2.35;
    level.smokes.push({ x: 1092, y: 683, r: 30 + 130 * smokeAge, life: 4.2 - smokeAge });
    level.seen = east.meter;
    level.time = 96;
    level.detections = 1;
    level.pebblesUsed = 1;
    level.pebbles = level.def.pebbles - 1;
    level.smoke = level.def.smoke - 1;
    // Deterministic fireflies so the cover never changes between captures.
    level.particles.forEach((pt, i) => {
      pt.x = hash(i, 37) * W;
      pt.y = HUD + hash(i, 38) * (H - HUD);
      pt.phase = 6.28 * hash(i, 39);
    });
  } else if (name === 'lure') {
    // A pebble's sound rings pull two guards toward the noise while the
    // courier slips past behind them.
    loadLevel(0);
    screen = 'play';
    elapsed = 2.4;
    const p = place(level.player, 11, 8, 0.05);
    p.y += 4;
    p.sneak = true;
    p.moving = true;
    const lurePt = tileCenter(21, 5);
    level.ripples.push(
      { x: lurePt.x, y: lurePt.y, r: 78, maxR: 155, life: 0.55, maxLife: 0.95 },
      { x: lurePt.x, y: lurePt.y, r: 42, maxR: 105, life: 0.48, maxLife: 0.72 },
    );
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      level.particles.push({
        kind: 'spark',
        x: lurePt.x + Math.cos(a) * 18,
        y: lurePt.y + Math.sin(a) * 18,
        vx: 0, vy: 0, life: 0.9, phase: 0, color: '#ffd98a',
      });
    }
    const g0 = place(level.guards[0], 16, 5, 0.02);
    g0.state = 'investigate';
    g0.meter = 0.52;
    const g1 = place(level.guards[1], 23, 8, -1.8);
    g1.state = 'investigate';
    g1.meter = 0.38;
    place(level.guards[2], 14, 15, 0.1);
    level.seen = 0.52;
    level.time = 38;
    level.detections = 0;
    level.pebblesUsed = 1;
    level.pebbles = level.def.pebbles - 1;
  } else if (name === 'escape') {
    // Parcel secured in district III: the rerouted guard watches the
    // lamplit east lane while the hedge detour winds south to the gate.
    loadLevel(2);
    screen = 'play';
    elapsed = 2.8;
    const p = place(level.player, 19, 9, 2.45);
    p.x += 12;
    p.sneak = true;
    p.moving = true;
    level.hasParcel = level.parcel.taken = true;
    level.hasKey = level.key.taken = level.doorOpen = true;
    const east = place(level.guards[5], 28, 11, -1.78);
    east.state = 'investigate';
    east.meter = 0.42;
    east.rerouted = true;
    place(level.guards[2], 11, 9, Math.PI);
    place(level.guards[3], 13, 15, 0.05);
    place(level.guards[1], 25, 4, 1.65);
    level.cameras[2].dir = 1.02;
    level.seen = 0.42;
    level.time = 74;
    level.detections = 0;
    level.pebblesUsed = 2;
    level.pebbles = level.def.pebbles - 2;
    level.smoke = level.def.smoke - 1;
  } else if (name === 'complete') {
    // S-rank ghost settlement, counts consistent with the HUD behind it.
    loadLevel(1);
    screen = 'complete';
    elapsed = 2.6;
    level.hasParcel = level.parcel.taken = true;
    level.hasKey = level.key.taken = level.doorOpen = true;
    level.player.x = level.exit.x - 60;
    level.player.y = level.exit.y;
    level.player.dir = 0;
    level.time = 83;
    level.detections = 0;
    level.pebblesUsed = 2;
    level.pebbles = level.def.pebbles - 2;
    level.smoke = level.def.smoke;
    level.seen = 0;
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
  else if (shotMode !== 'cover') {
    elapsed += dt * 0.25;
    if (level && level.toastT > 0) level.toastT = 2;
  }
  draw();
  // The cover is a frozen staged moment; one frame is the whole capture.
  if (shotMode !== 'cover') requestAnimationFrame(frame);
}

const shot = new URLSearchParams(location.search).get('shot');
if (shot) stageShot(shot);
else { loadLevel(0); screen = 'title'; }
// Small handle for automated playtests; not used by the game itself.
window.__moonlit = {
  get screen() { return screen; },
  get level() { return level; },
  get levelIndex() { return levelIndex; },
  get runMode() { return runMode; },
  get results() { return results; },
  get showHelp() { return showHelp; },
  set showHelp(v) { showHelp = Boolean(v); },
  campaignTotals,
  startCampaign,
  startLevel,
  restartLevel,
  nextLevel,
  update,
  draw,
  routeTiles: (sx, sy, gx, gy) => routeTiles(level, sx, sy, gx, gy),
};
requestAnimationFrame(frame);
