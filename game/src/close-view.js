// Moonlit Courier — close tracking camera (hold V).
//
// The tactical view shows the whole district; this view trades awareness
// for presence: a 3.12x camera follows the courier and every prop is drawn
// at portrait scale — lantern glass, hedge leaves, the gate arch, smoke
// banks. Simulation stays in main.js; this module only reads level state
// and the helpers main passes in (cone polygons, tile lookup, HUD pieces),
// so the two views can never disagree about what a guard can see.

const TAU = Math.PI * 2;

// Camera origin in world units. x/y are the world point that lands on the
// top-left of the play area (below the HUD band); z is the zoom factor.
// The courier is kept centred unless the map edge forces a clamp.
export function closeCamera(player, W, H, HUD) {
  const z = 3.12;
  const viewW = W / z;
  const viewH = (H - HUD) / z;
  return {
    z,
    x: Math.min(W - viewW, Math.max(0, player.x - viewW / 2)),
    y: Math.min(H - viewH, Math.max(HUD, player.y - viewH / 2)),
  };
}

export function drawCloseView(env) {
  const {
    ctx: c, L, W, H, HUD, TILE, elapsed: t, hash, conePolygon, tileAt,
    fmtTime, drawAim, drawNoiseRing, drawDoor, drawParcel, drawKey, drawCamera, drawHUD, isMuted,
  } = env;
  const cam = closeCamera(L.player, W, H, HUD);
  const GOLD = '#ffd888';
  const INK = '#07112b';
  const ICE = '#96fffb';

  // --- small drawing vocabulary -------------------------------------------
  const gradient = (g, stops) => {
    stops.forEach((col, i) => g.addColorStop(i / (stops.length - 1), col));
    return g;
  };
  const vGrad = (y, h, ...stops) => gradient(c.createLinearGradient(0, y, 0, y + h), stops);
  const paint = (path, fill, stroke, width = 1) => {
    if (fill) { c.fillStyle = fill; c.fill(path); }
    if (stroke) { c.lineWidth = width; c.strokeStyle = stroke; c.stroke(path); }
  };
  const shape = (d, fill, stroke, width) => paint(new Path2D(d), fill, stroke, width);
  const box = (x, y, w, h, r, fill, stroke, width) => {
    const p = new Path2D();
    p.roundRect(x, y, w, h, r);
    paint(p, fill, stroke, width);
  };
  const oval = (x, y, rx, ry, fill, stroke, width) => {
    const p = new Path2D();
    p.ellipse(x, y, rx, ry, 0, 0, TAU);
    paint(p, fill, stroke, width);
  };
  // Soft radial light pool; `hue` is an 8-digit hex whose alpha fades out.
  const glow = (x, y, r, hue, ry = r) => {
    c.save();
    c.translate(x, y);
    c.scale(1, ry / r);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, hue);
    g.addColorStop(1, `${hue.slice(0, 7)}00`);
    c.fillStyle = g;
    c.fillRect(-r, -r, r * 2, r * 2);
    c.restore();
  };
  const sparkle = (x, y, r, fill) => {
    c.save();
    c.translate(x, y);
    c.scale(r, r);
    shape('M0 -1 Q.08 -.06 .74 0 Q.08 .06 0 1 Q-.08 .06 -.74 0 Q-.08 -.06 0 -1', fill);
    c.restore();
  };
  const at = (x, y) => { c.save(); c.translate(x, y); };
  const onScreen = (x, y, margin = 48) =>
    x >= cam.x - margin && x <= cam.x + W / cam.z + margin &&
    y >= cam.y - margin && y <= cam.y + (H - HUD) / cam.z + margin;

  // --- props ----------------------------------------------------------------
  function lantern(x, y, scale = 1) {
    at(x, y);
    c.scale(scale, scale);
    oval(0, 10, 12, 4, '#0608189c');
    box(-6, 7, 12, 4, 0.6, '#261d32', '#bc7544', 0.5);
    box(-3, -4, 6, 13, 1, '#805032', INK);
    glow(0, -8, 34, '#ff942c66');
    glow(0, -8, 20, '#ffb438c9');
    shape('M-8 -15 H8 L6 1 H-6Z', vGrad(-14, 15, '#ff9c29', '#ffffbc', '#ffb32d'), '#5e2934', 1.2);
    shape('M-10 -15 Q-4 -18 0 -22 Q4 -18 10 -15Z', '#3d2830', '#ec9c4f', 0.8);
    oval(0, -22, 1.7, 1.7, GOLD);
    shape('M-7 -14 H7 M-6 0 H6 M-4 -14 L-3 0 M4 -14 L3 0', null, '#a05427', 0.9);
    glow(0, -8, 11, '#ffffbdec');
    sparkle(0, -8, 6, '#fffcdc');
    c.restore();
  }

  function floorTile(x, y, i, j) {
    const h = hash(i, j, 14);
    const base = ['#1c3261', '#1d3159', '#192d54', '#1b315b'][Math.floor(h * 4)];
    box(x + 0.3, y + 0.3, 39.4, 39.4, 1.2, vGrad(y, 40, base, '#132345'), '#111f3c', 0.5);
    box(x + 1, y + 0.7, 38, 0.52, 0.25, '#87adfc36');
    for (let n = 0; n < 7; n++) {
      const dx = x + 1 + hash(i, j, 41 + n) * 31;
      const dy = y + 1.8 + hash(i, j, 21 + n) * 36;
      box(dx, dy, hash(i, j, 11 + n) * 6 + 1, 0.4 + (n % 3) * 0.16, 0.2,
        n % 2 ? '#aacbff14' : '#07132835');
    }
    if (h > 0.7) {
      at(x + 20, y + 20);
      shape('M-9 0 L0 -9 L9 0 L0 9Z', null, '#7dc3ff1a', 0.5);
      sparkle(0, 0, 6, '#81aff520');
      c.restore();
    }
    if (j === L.def.rugRow && i >= 8 && i < 24) {
      box(x, y, 40, 40, 0, '#84365771');
      box(x, y + 3, 40, 0.6, 0, '#ffcb8394');
      box(x, y + 36, 40, 0.6, 0, '#ffcb8394');
    }
  }

  function stoneWall(x, y, i, j) {
    at(x, y);
    box(0, 0, 40, 40, 0, '#070d24');
    for (let course = 0; course < 2; course++) {
      const yy = course * 19 + 1;
      box(0.5, yy, 39, 18.4, 1.5, vGrad(yy, 18, '#3e568e', '#253966', '#1b254c'), '#080f29', 0.65);
      box(1.1, yy + 0.5, 37.5, 0.9, 0.2, '#6a91d0b3');
      for (let n = 0; n < 4; n++) {
        box(2 + hash(i, j, course * 9 + n) * 24, yy + 4 + hash(i, j, course * 7 + n) * 10,
          4 + hash(i, j, n * 11) * 8, 0.8, 0.2, '#10163766');
      }
    }
    if (hash(i, j, 5) > 0.58) {
      at(20, 20);
      shape('M-7 0L0 -7 7 0 0 7Z', '#172641', '#a68a64', 0.6);
      sparkle(0, 0, 4, '#e4bc78');
      c.restore();
    }
    c.restore();
  }

  function leaf(x, y, r, angle, fill) {
    at(x, y);
    c.rotate(angle);
    c.scale(r, r);
    shape('M0 0 Q-.72 -.65 .1 -1.52 Q.74 -.5 0 0', fill);
    shape('M0 0 L.08 -1.12', null, '#9afff339', 0.055);
    c.restore();
  }

  function hedge(x, y, i, j) {
    oval(x + 20, y + 24, 25, 22, '#091432');
    const greens = ['#076067', '#14445b', '#155972', '#143652', '#13847d', '#185364'];
    for (let n = 0; n < 52; n++) {
      const u = hash(i, j, n + 90);
      const v = hash(i, j, n + 152);
      leaf(x + u * 40, y + 43 - v * 40, 4 + hash(i, j, n + 205) * 6, u * 5 - 2.5, greens[n % 6]);
    }
    for (let n = 0; n < 8; n++) {
      sparkle(x + hash(i, j, n + 40) * 40, y + hash(i, j, n + 80) * 40, 1 + (n % 2), '#b6f6ceaa');
    }
  }

  function crate(x, y) {
    at(x, y);
    box(1, 0, 38, 39, 2, '#3f2330', INK, 1.5);
    box(2, 0, 36, 31, 1, vGrad(0, 31, '#ba633c', '#633245'), '#e29650', 1);
    for (let px = 8; px < 34; px += 7) box(px, 1, 0.7, 29, 0, '#663231');
    const brace = 'M4 2L36 29 M36 2L4 29';
    shape(brace, null, '#4c2731', 5.5);
    shape(brace, null, '#c47e49', 3.6);
    for (const cx of [3, 37]) {
      for (const cy of [2, 29]) box(cx - 2, cy - 1.6, 4, 3.5, 0.5, '#dfac64', '#241a2e', 0.6);
    }
    c.restore();
  }

  function moonGate() {
    const x = Math.min(L.exit.x, W - 40);
    const y = L.exit.y;
    const lit = L.hasParcel;
    const blue = lit ? '#68ffe5' : '#b8c2e9';
    at(x, y);
    glow(0, -6, 76, lit ? '#1ee3c864' : '#476dbd40');
    oval(-2, 32, 44, 11, '#080e25b0');
    for (let i = 0; i < 3; i++) {
      box(-37 + i * 3, 35 - i * 4, 74 - i * 6, 5, 0.9, '#2b4870', '#789baf', 0.5);
    }
    const arch = 'M-30 30V-13 A30 30 0 0 1 30 -13V30Z';
    shape(arch, '#0d2445', INK, 5);
    shape(arch, vGrad(-43, 73, '#092547', lit ? '#10627a' : '#233859', lit ? '#79fff0' : '#719ac6'), blue, 1);
    c.save();
    c.clip(new Path2D(arch));
    for (let i = 0; i < 24; i++) {
      const dx = hash(i, 514) * 54 - 27;
      const dy = ((hash(i, 515) * 73 - t * 12) % 73 + 73) % 73 - 43;
      sparkle(dx, dy, 0.8 + hash(i, 516) * 2.6, '#caffedcc');
    }
    for (let i = 0; i < 7; i++) box(i * 8 - 24, -28 + hash(i, 5) * 42, 1, 60, 0, '#ddffff26');
    c.restore();
    for (let k = 0; k < 2; k++) {
      const w = 18 + k * 4;
      shape(`M-${w} 29 V-11 A${w} ${w} 0 0 1 ${w} -11 V29`, null,
        blue + (k ? '66' : 'bb'), k ? 0.5 : 0.9);
    }
    for (const s of [-1, 1]) {
      at(29 * s, 0);
      box(-5, -14, 10, 43, 0.8, vGrad(-14, 43, '#28355d', '#46628a', '#1b294e'), INK, 1);
      box(-4 * s - 1, -13, 1.5, 40, 0, blue);
      for (const dy of [-15, -11, 22, 26]) box(-7, dy, 14, 3, 0.5, '#be854c', '#ffe18e', 0.55);
      sparkle(0, 5, 3.4, GOLD);
      c.restore();
    }
    // Voussoir stones around the arch.
    for (let i = 0; i < 11; i++) {
      const a = Math.PI + (i * Math.PI) / 11;
      const b = a + Math.PI / 11;
      const p = new Path2D();
      p.arc(0, -13, 35, a, b);
      p.arc(0, -13, 24, b, a, true);
      p.closePath();
      paint(p, i % 2 ? '#46669c' : '#35517b', INK, 0.8);
    }
    shape('M-35 -13 A35 35 0 0 1 35 -13 M-24 -13 A24 24 0 0 1 24 -13', null, '#f1bd73', 1.2);
    shape('M-22 -13 A22 22 0 0 1 22 -13', null, ICE, 1.3);
    glow(0, -43, 24, '#95f6ff77');
    oval(0, -43, 14.5, 14.5, '#172f55', GOLD, 1.1);
    oval(0, -43, 12.7, 12.7, '#0e2543', '#7692b5', 0.45);
    shape('M1 -53 A10 10 0 1 0 10 -39 A9 9 0 0 1 1 -53', '#fff8b4');
    sparkle(5, -47, 4, GOLD);
    if (lit) {
      glow(0, 27, 72, '#75ffffce', 21);
      glow(0, 2, 34, '#20ffda72', 52);
      for (let i = 0; i < 7; i++) {
        box(-23 + hash(i, 7) * 21, 29 + i * 3, 12 + hash(i, 9) * 15, 0.6, 0, '#88efff8c');
      }
      for (let i = 0; i < 18; i++) {
        sparkle(hash(i, 334) * 50 - 31, hash(i, 333) * 59 - 23,
          0.7 + hash(i, 662) * 2.2, '#ffffcbca');
      }
    }
    c.restore();
  }

  // --- actors ---------------------------------------------------------------
  function visionCone(w) {
    const hot = w.state === 'alert' || w.meter > 0.97;
    const pts = conePolygon(w.x, w.y, w.dir, w.range, w.fov);
    const p = new Path2D();
    pts.forEach((pt, i) => (i ? p.lineTo(pt.x, pt.y) : p.moveTo(pt.x, pt.y)));
    p.closePath();
    const fill = gradient(c.createRadialGradient(w.x, w.y, 4, w.x, w.y, w.range),
      hot
        ? ['#ffb851fb', '#ff3914ee', '#ff1633b6', '#fb062b60', '#f9094a20']
        : w.sentinel
          ? ['#ff9c6da8', '#ea445258', '#d4203810']
          : ['#ffe78793', '#ffb44846', '#ffb2000c']);
    c.save();
    c.shadowColor = hot ? '#ff183f' : w.sentinel ? '#ff5550' : '#ffba24';
    c.shadowBlur = hot ? 15 : w.sentinel ? 6 : 2;
    paint(p, fill, hot ? '#ff6250' : w.sentinel ? '#ff9679aa' : '#ffc96077', hot ? 1.45 : w.sentinel ? 1 : 0.65);
    c.shadowBlur = 0;
    if (hot) {
      // Ember streaks inside an alert cone, clipped to its true shape.
      c.clip(p);
      c.translate(w.x, w.y);
      c.rotate(w.dir);
      for (let i = 0; i < 32; i++) {
        c.save();
        c.rotate(hash(i, 17) * w.fov - w.fov / 2);
        box(15 + hash(i, 13) * 190, 0, 4 + hash(i, 155) * 20, 0.25, 0, '#ffb24568');
        c.restore();
      }
      for (const s of [-1, 1]) {
        c.save();
        c.rotate((s * w.fov) / 2);
        box(0, -0.5, w.range, 1, 0, '#ffcb8c');
        c.restore();
      }
    }
    c.restore();
  }

  function courier(p) {
    const facing = Math.cos(p.dir) < 0 ? -1 : 1;
    const hidden = tileAt(p.x, p.y) === 'B';
    const stride = p.moving ? Math.sin(t * 11) : 0;
    at(p.x, p.y);
    c.scale(1.13, 1.13);
    if (hidden) c.globalAlpha = 0.58;
    c.scale(facing, p.sneak ? 0.86 : 1);
    glow(0, 0, 36, '#00ffef89', 28);
    glow(-2, 17, 28, '#00ffd781', 7);
    oval(-2, 17, 17, 4, '#05081cc0');
    c.translate(0, -Math.abs(stride) * 4.5);
    c.rotate(0.072);
    // Twin scarf tails stream behind the run.
    const fly = p.moving ? 2.5 * Math.sin(t * 7) : 5;
    shape(`M-7 -4 Q-26 -15 -36 ${-9 + fly} T-61 -15 Q-51 2 -36 ${-4 + fly} T-9 3Z`,
      '#ff7b19', '#58223b', 1.2);
    shape(`M-7 -4 Q-26 -15 -36 ${-9 + fly} T-61 -15`, null, '#ffdf74', 1.1);
    shape('M-6 -2 Q-23 -7 -33 1 T-51 3 Q-38 13 -31 7 T-11 4Z', '#ec481d', '#ffac30', 0.65);
    for (const k of [-1, 1]) {
      at(k * stride * 7, 7);
      c.rotate(-k * stride * 0.84);
      shape('M-4 -2 H3 L3 7 Q8 6 7 12 H-4Z', '#151838', ICE, 0.95);
      box(-3, 5, 6, 2, 0.5, '#db8044');
      c.restore();
    }
    shape('M-6 -7 Q-17 -4 -23 9 Q-10 15 9 8 L7 -5Z',
      vGrad(-4, 16, '#19d6c5', '#086487', '#163562'), ICE, 1.35);
    shape('M-6 -2 Q1 4 -16 10 L2 7 5 -2Z', '#074462');
    shape('M2 -5 Q12 -5 12 3 L17 -1 Q23 0 19 6 Q7 12 2 4Z', '#0a637c', ICE, 1.25);
    shape('M11 5L15 2', null, '#ffc052', 1.6);
    shape('M-11 -5 Q0 0 12 -6 L10 1 Q-1 6 -10 0Z', '#ff741c', '#ffc540', 1);
    const hood = 'M-17 -21 Q-12 -19 -4 -22 Q10 -28 16 -16 Q20 -11 17 -3 Q14 1 5 0 Q-8 1 -13 -7 Q-10 -15 -17 -21Z';
    c.shadowColor = '#00fff2';
    c.shadowBlur = 14;
    shape(hood, vGrad(-24, 25, '#83ffed', '#12cbbd', '#07809a', '#064e68'), '#a8ffff', 1.55);
    c.shadowBlur = 0;
    shape('M-13 -19 Q-3 -19 1 -22 Q-6 -15 -9 -10 Q-8 -16 -13 -19', '#d2fff7a1');
    shape('M-7 -7 Q-2 -19 11 -19 Q18 -17 19 -8 L18 -3 Q5 2 -7 -7Z', '#095570');
    shape('M-3 -8 Q3 -18 13 -17 Q18 -16 18 -6 Q13 -2 4 -3Z', '#03182f', '#42fbeb', 0.65);
    oval(8, -9, 1.4, 2.9, '#cafffb');
    oval(15, -10, 1.1, 2.5, '#cafffb');
    sparkle(-7, -14, 3.8, '#fff29b');
    if (L.hasParcel) {
      // Parcel rides on the back so hood and face stay unobscured.
      at(-11, 1);
      c.rotate(0.23);
      box(-7, -6, 14, 12, 1, '#ad4927', '#271e37', 2.2);
      box(-7, -6, 14, 12, 1, vGrad(-6, 12, '#ed9852', '#9e4027'), GOLD, 0.9);
      box(-7, -6, 14, 4, 0.5, '#da6e31', '#ffe3a1', 0.8);
      box(-1.6, -6, 3, 12, 0.2, '#ffd572');
      oval(0, -1.5, 1.7, 1.7, '#ce2b24', '#ffe996', 0.55);
      c.restore();
    }
    if (p.moving) {
      for (let j = 0; j < 12; j++) {
        const dx = -19 - hash(j, 18) * 40;
        const dy = 6 + hash(j, 48) * 11;
        box(dx, dy, 1 + hash(j, 88) * 9, 0.42, 0.15, '#99fff5ac');
        if (j % 4 === 0) sparkle(dx, dy, 2, ICE);
      }
    }
    c.restore();
  }

  function guard(g) {
    const hot = g.state === 'alert';
    const facing = Math.cos(g.dir) < 0 ? -1 : 1;
    const coat = hot ? '#ffb071' : '#8f9de0';
    const trim = hot ? '#ffbb57' : '#dfb872';
    at(g.x, g.y);
    c.scale(facing * 1.08, 1.08);
    oval(0, 15, 17, 5, '#05081cbd');
    if (hot) {
      glow(-2, 0, 37, '#ff0519a6');
      glow(7, 15, 23, '#ff5c189a', 8);
    }
    for (const k of [-1, 1]) {
      at(k * (hot ? 8 : 4.5), 9);
      c.rotate(hot ? k * -0.6 : 0);
      box(-3, -4, 7, 12, 2, '#20152b', INK);
      box(-3, 5, 9, 3, 0.8, '#3b2133', trim, 0.55);
      c.restore();
    }
    shape('M-11 -7 L-20 11 Q-7 17 10 10 L11 -4Z',
      vGrad(-5, 16, hot ? '#d43045' : g.sentinel ? '#b82b47' : '#304987', g.sentinel ? '#441122' : '#281934'), coat, 0.95);
    shape('M-11 1 L8 8 M-4 -3 L-4 10', null, '#171225', 2.6);
    for (let i = 0; i < 3; i++) oval(2, 1 + i * 3, 1, 1, trim);
    shape('M-13 -5 Q-20 -2 -17 6 L-8 2 L-7 -4Z', trim, '#421e2e', 1);
    shape('M7 -2 L16 5 L19 0 L23 2 L18 9 L8 7Z', '#53213a', trim, 1);
    box(-10, -15, 23, 15, 6, '#100d21', coat, 1);
    shape('M0 -11 L6 -9 L6 -7 L1 -8Z M12 -11 L9 -9 L9 -7 L12 -8Z', '#fff1b4');
    shape('M-14 -14 Q-21 -22 -11 -24 Q1 -28 10 -23 L15 -16 L-2 -11Z',
      vGrad(-25, 13, hot ? '#ea2944' : g.sentinel ? '#a82442' : '#343c8d', g.sentinel ? '#341122' : '#201532'), coat, 1);
    shape('M-13 -15 L11 -19 L18 -14 L-2 -10 L-12 -11Z', '#1d1a35', trim, 0.95);
    shape('M0 -20 L4 -24 L8 -20 L5 -15 L2 -15Z', trim, '#58303e', 0.5);
    sparkle(4, -20, 1.9, '#fff7d0');
    if (g.sentinel) {
      // Diamond crest on the chest, clear of the suspicion bar.
      shape('M-4.5 -2 L0 2.5 L-4.5 7 L-9 2.5Z', '#ff5b66', '#ffe59c', 0.9);
    }
    if (hot || g.state === 'investigate' || g.meter > 0.03) {
      glow(0, -39, 21, hot ? '#ff001ac8' : '#ffd88756');
      if (hot) {
        shape('M-3.2 -49 L3.2 -49 L1.6 -37 H-1.6Z', '#ff3533', '#ffedd0', 0.95);
        oval(0, -33.8, 1.9, 1.9, '#ff5447', '#ffe4ad', 0.6);
        shape('M-6 -45 L-10 -48 M6 -45 L10 -48', null, '#ff7960', 1.25);
      } else {
        c.scale(facing, 1);
        c.font = 'bold 18px Georgia';
        c.fillStyle = GOLD;
        c.textAlign = 'center';
        c.fillText('?', 0, -32);
        c.scale(facing, 1);
      }
      box(-12, -30, 24, 2.8, 1, INK);
      box(-11.5, -29.5, 23 * g.meter, 1.8, 0.4, hot ? '#ff3947' : GOLD);
    }
    lantern(21, 9, 0.68);
    glow(21, 4, 14, '#ffb93595');
    sparkle(21, 4, 5, '#ffffdf');
    c.restore();
  }

  function smokeCloud(s) {
    at(s.x, s.y);
    const k = s.r / 96;
    c.scale(k * 1.05, k * 0.95);
    c.globalAlpha = Math.min(1, s.life * 2);
    glow(0, -3, 91, '#afcaffb5', 64);
    // One turbulent curl of moonlit smoke; banks layer back to front.
    const curl = (x, y, r, angle, phase) => {
      at(x, y);
      c.rotate(angle + Math.sin(t * 2 + phase) * 0.05);
      c.scale(r, r);
      const g = gradient(c.createLinearGradient(-0.6, -1, 0.6, 0.96),
        ['#e5efff', '#b6d1ff', '#7f93d4', '#5360ae', '#444f9c']);
      shape('M-1 .03 C-1 -1.2 .5 -1.5 .96 -.42 C1.3 .4 .55 1.2 -.23 .94 C-.79 .8 -.98 .48 -1 .03', g);
      shape('M-.99 .16 C-1.15 -.78 .2 -1.57 .87 -.55 C.02 -1.24 -.9 -.47 -.99 .16', '#d7ecff70');
      shape('M.75 -.55 C1.52 .4 .03 1.51 -.51 .43 C-.91 -.48 .4 -.7 .45 -.02 C.23 -.45 -.61 -.15 -.28 .36 C.14 .91 1.16 .01 .75 -.55', '#bcd6ff68');
      c.restore();
    };
    c.save();
    c.globalAlpha *= 0.89;
    shape('M-68 13 Q-44 20 -26 -13 C-19 -23 -12 -36 3 -34 S17 -7 39 -9 Q53 -8 62 1 Q37 -2 30 7 Q-3 48 -43 24 Z',
      vGrad(-34, 61, '#a6beff', '#b3c9fc', '#6275bc'));
    const banks = [
      [-35, 5, 13, -2], [-25, -8, 19, -0.5], [-13, -25, 21, -1], [6, -38, 13, 0.6],
      [13, -24, 19, 0.9], [27, -9, 15, 0.8], [45, -4, 8, 2.5], [32, 2, 11, 0.85],
      [-22, 9, 20, 0.6], [-1, -6, 24, -0.3], [12, 7, 16, 0.6], [-7, 16, 16, 1.9],
      [-26, 17, 10, -0.2],
    ];
    banks.forEach(([x, y, r, a], i) =>
      curl(x + Math.sin(t + i) * 2, y + Math.cos(t + i * 0.6) * 2, r, a, i));
    c.restore();
    glow(-3, -18, 45, '#d9e9ff90');
    glow(-32, -2, 36, '#ff7969a3');
    shape('M-80 -20 Q-76 -10 -61 -13 Q-49 -15 -44 -24 C-30 -47 -2 -35 -11 -24 Q-18 -20 -20 -24 Q-15 -22 -14 -26 C-10 -35 -32 -35 -42 -20 Q-55 -4 -73 -12Z', '#f7e6ff85');
    shape('M-62 28 C-36 43 -13 5 14 19 Q27 26 46 10 Q31 32 15 25 C-14 10 -38 51 -62 28', '#c5dfffad');
    shape('M-37 35 C-9 31 -10 48 11 34 Q4 44 -8 41 Q-21 35 -37 35', '#8dadfb80');
    shape('M-18 -37 C4 -64 13 -41 42 -56 C14 -38 6 -58 -18 -37', '#e7f0ffc4');
    shape('M11 -20 C34 -40 33 -8 62 -21 Q46 -11 33 -20 Q26 -27 11 -20', '#cfecffae');
    for (let i = 0; i < 32; i++) {
      const a = hash(i, 42) * TAU + t * 0.06;
      const d = 38 + hash(i, 41) * 38;
      const dx = Math.cos(a) * d;
      const dy = Math.sin(a) * d * 0.76 - 10;
      if (i % 3) sparkle(dx, dy, 0.7 + hash(i, 29) * 2.3, '#e8f5ffd4');
      else glow(dx, dy, 1 + hash(i, 10) * 4, '#e8f5ff9c');
    }
    c.restore();
  }

  // Portrait HUD for the close view; falls back to the standard HUD while a
  // toast is up or before the parcel is taken, where objectives matter more.
  function closeHud() {
    if (L.toastT > 0 || !L.hasParcel) { drawHUD(); return; }
    c.save();
    box(0, 0, W, HUD, 0, vGrad(0, HUD, '#101933', '#080e23'));
    box(0, HUD - 2, W, 2, 0, '#926f50');
    at(46, 39);
    glow(0, 0, 40, '#ffde8140');
    shape('M6 -24 A24 24 0 1 0 22 8 A21 21 0 0 1 6 -24', '#ffde8e');
    sparkle(11, -10, 10, '#fff2c6');
    sparkle(22, -19, 4, GOLD);
    c.restore();
    c.textAlign = 'left';
    c.fillStyle = '#ffedbb';
    c.font = 'bold 29px Georgia,serif';
    c.fillText('Moonlit Courier', 86, 35);
    c.fillStyle = '#c6d8f4';
    c.font = '16px Georgia,serif';
    c.fillText(`${L.def.name}    /    Parcel secured`, 87, 60);
    const alert = L.seen > 0.97;
    const hue = alert ? '#ff5051' : L.seen > 0.38 ? '#ffd881' : '#7affdf';
    c.textAlign = 'center';
    c.fillStyle = hue;
    c.font = 'bold 15px Arial,sans-serif';
    c.letterSpacing = '2px';
    c.fillText(alert ? 'SPOTTED' : L.seen > 0.38 ? 'SUSPICIOUS' : 'UNSEEN', 641, 23);
    c.letterSpacing = '0px';
    at(640, 46);
    glow(0, 0, 80, `${hue}4d`, 33);
    shape('M-25 0 Q0 -24 25 0 Q0 24 -25 0Z', INK, hue, 2);
    oval(0, 0, 9, 9, hue);
    oval(0, 0, 3.5, 7, INK);
    oval(-3, -3, 1.7, 1.7, '#fff');
    for (const s of [-1, 1]) {
      at(0, 0);
      c.scale(s, 1);
      for (let n = 0; n < 5; n++) {
        box(35 + n * 15, -1.8, 12, 3.6, 1, n < L.seen * 5 ? hue : '#384364');
      }
      c.restore();
    }
    c.restore();
    c.textAlign = 'right';
    c.font = '16px Arial,sans-serif';
    const counters = [
      ['Pebbles', L.pebbles, L.def.pebbles, 1017, GOLD, false],
      ['Smoke', L.smoke, L.def.smoke, 1199, ICE, true],
    ];
    for (const [label, value, max, x, col, diamond] of counters) {
      c.fillStyle = '#d0dff9';
      c.fillText(label, x - 18, 35);
      for (let n = 0; n < max; n++) {
        at(x + n * 15.5, 29.5);
        if (diamond) c.rotate(Math.PI / 4);
        box(-5, -5, 10, 10, diamond ? 1 : 5, n < value ? col : INK, col, 1.2);
        c.restore();
      }
    }
    c.fillStyle = '#b6cae7';
    c.font = '16px Georgia,serif';
    c.fillText(
      `Time  ${fmtTime(L.time)}     ·     Detections  ${L.detections}${isMuted() ? '    ·   muted' : ''}`,
      1240, 61);
    c.restore();
  }

  // --- compose the frame ------------------------------------------------------
  c.save();
  c.lineJoin = 'round';
  c.lineCap = 'round';
  c.beginPath();
  c.rect(0, HUD, W, H - HUD);
  c.clip();
  c.translate(0, HUD);
  c.scale(cam.z, cam.z);
  c.translate(-cam.x, -cam.y);

  const visibleTiles = [];
  L.grid.forEach((row, j) => row.forEach((v, i) => {
    const x = i * TILE;
    const y = HUD + j * TILE;
    if (onScreen(x, y, 100)) {
      floorTile(x, y, i, j);
      visibleTiles.push({ x, y, i, j, v });
    }
  }));
  for (const lamp of L.lamps) {
    if (onScreen(lamp.x, lamp.y, 110)) glow(lamp.x, lamp.y, 105, '#ff874e50');
  }
  // Long shadows cast south-east of solid cover.
  for (const tile of visibleTiles) {
    if (tile.v === '#' || tile.v === 'C' || tile.v === 'B') {
      shape(`M${tile.x} ${tile.y} h40 l-11 52 h-40Z`, '#03082373');
      glow(tile.x + 18, tile.y + 38, 36, '#00051aa9', 14);
    }
  }
  for (const tile of visibleTiles) {
    if (tile.v === '#') stoneWall(tile.x, tile.y, tile.i, tile.j);
    else if (tile.v === 'C') crate(tile.x, tile.y);
    else if (tile.v === 'B') hedge(tile.x, tile.y, tile.i, tile.j);
    else if (tile.v === 'D') drawDoor(tile.x, tile.y);
  }
  // Ivy creeping over the stonework.
  for (const tile of visibleTiles) {
    if (tile.v !== '#') continue;
    for (let n = 0; n < 13; n++) {
      const a = hash(tile.i, tile.j, n + 94);
      if (a > 0.4) {
        leaf(tile.x + hash(tile.i, tile.j, n) * 44, tile.y + hash(tile.i, tile.j, n + 23) * 40,
          2 + hash(tile.i, tile.j, n + 41) * 5, a * 9, '#1e6680b3');
      }
    }
  }
  // Scattered fallen leaves on open floor.
  for (let i = 0; i < 780; i++) {
    const x = hash(i, 66) * W;
    const y = hash(i, 72) * H;
    if (onScreen(x, y) && tileAt(x, y) === '.') {
      leaf(x, y, 1.3 + hash(i, 45) * 1.5, hash(i, 49) * TAU, i % 5 ? '#4c739e50' : '#ffa45398');
    }
  }

  if (L.exit) moonGate();
  if (L.parcel && !L.parcel.taken) drawParcel(L.parcel.x, L.parcel.y);
  if (L.key && !L.key.taken) drawKey(L.key.x, L.key.y);
  for (const w of [...L.cameras, ...L.guards]) {
    if (onScreen(w.x, w.y, w.range)) visionCone(w);
  }
  for (const lamp of L.lamps) if (onScreen(lamp.x, lamp.y)) lantern(lamp.x, lamp.y, 0.86);
  drawNoiseRing(L.player);
  drawAim();
  for (const w of L.cameras) if (onScreen(w.x, w.y)) drawCamera(w);
  for (const g of L.guards) if (onScreen(g.x, g.y, 60)) guard(g);
  for (const s of L.smokes) smokeCloud(s);
  for (const pt of L.particles) {
    if (pt.kind === 'smoke' || !onScreen(pt.x, pt.y)) continue;
    if (pt.kind === 'firefly') sparkle(pt.x, pt.y, 1.5 + Math.sin(t + pt.phase), GOLD);
    else oval(pt.x, pt.y, 1, 1, pt.color || '#fff7d353');
  }
  for (const rp of L.ripples) oval(rp.x, rp.y, rp.r, rp.r, null, '#ffd3779a', 1);
  for (const f of L.pebbleFlights) {
    const k = Math.min(f.t, 1);
    oval(f.x0 + (f.x1 - f.x0) * k,
      f.y0 + (f.y1 - f.y0) * k - Math.sin(k * Math.PI) * 42, 4, 4, '#eff3ff', INK);
  }
  courier(L.player);
  c.restore();

  // Vignette, then HUD on top.
  const v = c.createRadialGradient(640, 415, 415, 640, 415, 785);
  v.addColorStop(0, '#01021d00');
  v.addColorStop(1, '#01071fc0');
  c.fillStyle = v;
  c.fillRect(0, HUD, W, H - HUD);
  c.save();
  closeHud();
  c.restore();
}
