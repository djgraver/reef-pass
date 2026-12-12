// ============================================================================
//  GAME: surfer avatar, pose, camera, input, wave choice, paddle-in, pop-up,
//  ride rules (tube, whitewater, pitch, balance, pearl), turns, HUD, minimap.
// ============================================================================
(function () {
  'use strict';
  const S = window.SurfPhys, R = window.SurfRender;
  const { clamp, lerp, sstep } = S;
  const V3 = THREE.Vector3;
  const $ = (id) => document.getElementById(id);

  const ocean = new S.Ocean();
  ocean.prewarm(95);
  const rend = new R.Renderer($('view'), ocean);
  const scene = rend.scene, camera = rend.camera;

  // ---------------------------------------------------------------- break-line prediction
  // Dry-run two reference swells so we know where each column breaks (by size).
  const XT0 = -10, XT1 = 90;
  let breakTable = [], BT_H = [], lastBreak = [];
  const BT_H0 = [0.6, 1.2, 1.8, 2.3, 2.8];
  function rebuildBreakTable() {
    const sc = S.getDepthScale(); breakTable = []; BT_H = BT_H0.map(h => h * sc);
    for (const H0 of BT_H) {
      const w = new S.Wave(H0, ocean.spawnZ); const zb = new Float32Array(XT1 - XT0 + 1).fill(NaN), zs = zb.slice();
      for (let t = 0; t < 110; t += 1 / 15) {
        w.step(1 / 15);
        for (let x = XT0; x <= XT1; x++) {
          const c = x - S.COLX0;
          if (isNaN(zb[x - XT0]) && w.colAge[c] >= 0) zb[x - XT0] = w.colZ[c];
          // where the swell starts to stand up (H ~ 0.35 h): the takeoff zone starts here
          if (isNaN(zs[x - XT0]) && w.colH[c] > 0.35 * S.depth(x, w.colZ[c])) zs[x - XT0] = w.colZ[c];
        }
        if (w.dead) break;
      }
      breakTable.push({ H0, zb, zs });
    }
    // last column of the reef that breaks for each reference swell (the channel starts after it)
    lastBreak = breakTable.map(bt => { let L = XT0; for (let x = XT0; x <= XT1; x++) if (!isNaN(bt.zb[x - XT0])) L = x; return L; });
  }
  rebuildBreakTable();
  // set size (face height of the biggest set waves, ft).  Above the reef's natural size the
  // reef scales with the swell (see setDepthScale in physics).
  const SET_FT = [6, 8, 10, 12, 15, 18, 20, 25, 30, 35, 40, 45, 50];
  function setSetSize(ft) {
    G.setFt = ft; const Hs = ft / 3.28;
    const sc = Math.max(1, Hs / 4.5); S.setDepthScale(sc);
    S.setBreakGain(1.45 * Math.max(0.6, 1 - 0.1 * (sc - 1))); // deeper reef = less shoaling before the break
    ocean.H_SET = Hs; ocean.queue = []; ocean.planSchedule();
    ocean.waves = []; ocean.nextSpawn = 0; ocean.prewarm(45);
    rebuildBreakTable();
  }
  function btIndex(H0) { let j = 0; while (j < BT_H.length - 2 && H0 > BT_H[j + 1]) j++; return { j, t: clamp((H0 - BT_H[j]) / (BT_H[j + 1] - BT_H[j]), 0, 1.3) }; }
  function channelX(H0) { const { j, t } = btIndex(H0); return lerp(lastBreak[j], lastBreak[j + 1], t) + 2; }
  function btLerp(key, x, H0) {
    const i = clamp(Math.round(x) - XT0, 0, XT1 - XT0);
    const { j, t } = btIndex(H0);
    const a = breakTable[j][key][i], b = breakTable[j + 1][key][i];
    return lerp(isNaN(a) ? b : a, isNaN(b) ? a : b, t);
  }
  const breakZ = (x, H0) => btLerp('zb', x, H0);
  const standZ = (x, H0) => btLerp('zs', x, H0);
  // travel time along a column (for ETAs)
  const ETA_X = 20, ETA_Z0 = -700; const etaTab = [];
  { let t = 0; for (let z = ETA_Z0; z < 120; z += 1) { etaTab.push(t); t += 1 / S.celerity(ETA_X, z); } }
  const etaAt = (z) => etaTab[clamp(Math.round(z - ETA_Z0), 0, etaTab.length - 1)];

  // ---------------------------------------------------------------- avatar meshes
  // 6'0" x 19 1/4" x 2 7/16" thruster shortboard, built from a shaper's spec sheet:
  // outline widths at the standard stations, nose/tail rocker, foiled thickness,
  // domed deck, flat-to-vee bottom, down rails, squash tail, pulled-in pointed nose.
  const IN = 0.0254;
  const BOARD = { L: 72 * IN };
  function boardGeometry() {
    const L = BOARD.L, N = 48, K = 18;
    // outline: half-width (inches) at distance from the tail (inches)
    const OUT = [[0, 4.6], [0.6, 5.3], [3, 6.3], [6, 6.75], [12, 7.3], [18, 8.15], [24, 8.85], [30, 9.35], [36, 9.6], [38, 9.62], [42, 9.5],
      [48, 8.95], [54, 8.0], [60, 5.75], [64, 4.4], [68, 2.6], [70.5, 1.2], [72, 0.0]];
    const lerpTab = (tab, v) => { for (let i = 1; i < tab.length; i++) if (v <= tab[i][0]) { const [a0, a1] = tab[i - 1], [b0, b1] = tab[i]; const t = (v - a0) / (b0 - a0); const e = t * t * (3 - 2 * t); return a1 + (b1 - a1) * (0.5 * t + 0.5 * e); } return tab[tab.length - 1][1]; };
    // rocker (inches above the lowest point) and thickness (inches) along the board
    const ROCK = [[0, 2.2], [6, 1.25], [12, 0.62], [24, 0.08], [32, 0.0], [40, 0.12], [48, 0.55], [56, 1.5], [62, 2.6], [66, 3.5], [69, 4.4], [72, 5.3]];
    const THK = [[0, 1.05], [6, 1.5], [12, 1.85], [24, 2.3], [34, 2.44], [40, 2.4], [48, 2.15], [56, 1.75], [62, 1.4], [68, 1.05], [72, 0.6]];
    const pos = [], col = [], idx = [];
    const white = [0.96, 0.95, 0.91], pad = [0.12, 0.13, 0.15], rail = [0.93, 0.90, 0.84], logo = [0.86, 0.32, 0.14];
    for (let i = 0; i <= N; i++) {
      const u = i / N, xi = u * 72, z = (u - 0.5) * L;
      const w = Math.max(0.004, lerpTab(OUT, xi) * IN), y0 = lerpTab(ROCK, xi) * IN, th = lerpTab(THK, xi) * IN;
      for (let k = 0; k < K; k++) {
        const a = k / K * Math.PI * 2, cx = Math.cos(a), sy = Math.sin(a);
        // section: deck domed (thickest at the stringer, ~60% at the rail line), down rail
        // with a hard edge low on the side, slight single-to-double concave bottom
        let x, y;
        if (sy >= 0) { x = Math.sign(cx) * Math.pow(Math.abs(cx), 0.42) * w; y = th * (0.40 + 0.60 * Math.pow(sy, 0.7)) * (1 - 0.45 * Math.pow(Math.abs(x) / w, 3)); }
        else { x = Math.sign(cx) * Math.pow(Math.abs(cx), 0.25) * w; y = -th * 0.04 * Math.pow(-sy, 0.5) + th * 0.03 * (1 - Math.pow(Math.abs(x) / w, 2)) * (u < 0.7 ? 1 : 0); }
        y = sy >= 0 ? y : y + th * 0.02;
        pos.push(x, y0 + y - 0.45 * th, z);
        let c = sy < -0.05 ? rail : white;
        if (sy > 0.3 && xi < 15 && xi > 1.5) c = pad; // tail traction pad
        if (sy > 0.3 && Math.abs(xi - 46) < 2.2 && Math.abs(x) < w * 0.4) c = logo;
        col.push(c[0], c[1], c[2]);
      }
    }
    for (let i = 0; i < N; i++) for (let k = 0; k < K; k++) {
      const a = i * K + k, b = i * K + (k + 1) % K, c = a + K, d = b + K;
      idx.push(a, c, b, b, c, d);
    }
    // tail block cap (squash tail end) and nose tip
    const capT = pos.length / 3; pos.push(0, lerpTab(ROCK, 0) * IN - 0.2 * IN, -L / 2); col.push(...white);
    for (let k = 0; k < K; k++) idx.push(capT, (k + 1) % K, k);
    const capN = pos.length / 3; pos.push(0, lerpTab(ROCK, 72) * IN, L / 2); col.push(...white);
    for (let k = 0; k < K; k++) idx.push(capN, N * K + k, N * K + (k + 1) % K);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals();
    return g;
  }
  // thruster fin: swept template, ~4.6" deep, 4.4" base
  function finGeometry() {
    const sh = new THREE.Shape();
    sh.moveTo(0, 0); sh.lineTo(4.4 * IN, 0); sh.quadraticCurveTo(2.2 * IN, -1.6 * IN, 1.2 * IN, -4.6 * IN);
    sh.quadraticCurveTo(0.2 * IN, -2.4 * IN, 0, 0);
    const g = new THREE.ExtrudeGeometry(sh, { depth: 0.008, bevelEnabled: false }); g.translate(-2.2 * IN, 0, -0.004);
    g.rotateY(-Math.PI / 2); // base runs along the board, tip swept back
    return g;
  }
  const lam = (c) => new THREE.MeshLambertMaterial({ color: c });
  const MAT = { skin: lam(0xc8875a), shorts: lam(0xe8602c), vest: lam(0x1b8fc4), hair: lam(0x2a1a10), board: lam(0xf5f1e6), stripe: lam(0xe8602c), dark: lam(0x1a2a33) };
  const avatar = new THREE.Group(); scene.add(avatar);
  const boardMesh = new THREE.Mesh(boardGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })); avatar.add(boardMesh);
  { // thruster set: side fins 11" from the tail, 1.2" in from the rail, toed in; centre fin 3.5" from the tail
    const fg = finGeometry(), fm = MAT.dark;
    const zOf = (fromTail) => -BOARD.L / 2 + fromTail * IN;
    const cen = new THREE.Mesh(fg, fm); cen.position.set(0, -0.012, zOf(4.5)); boardMesh.add(cen);
    for (const sx of [-1, 1]) { const f = new THREE.Mesh(fg, fm); f.position.set(sx * 6.0 * IN, -0.010, zOf(11)); f.rotation.set(0, sx * 0.05, sx * 0.12); boardMesh.add(f); }
  }
  const body = new THREE.Group(); scene.add(body);
  const unitBox = new THREE.BoxGeometry(1, 1, 1); unitBox.translate(0, 0.5, 0);
  const limb = (mat) => { const m = new THREE.Mesh(unitBox, mat); body.add(m); return m; };
  const L_ = {
    shinF: limb(MAT.skin), shinB: limb(MAT.skin), thighF: limb(MAT.shorts), thighB: limb(MAT.shorts), pelvis: limb(MAT.shorts),
    torso: limb(MAT.vest), uarmF: limb(MAT.vest), uarmB: limb(MAT.vest), farmF: limb(MAT.skin), farmB: limb(MAT.skin),
    neck: limb(MAT.skin), footF: limb(MAT.skin), footB: limb(MAT.skin),
  };
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.24, 0.22), MAT.skin); body.add(head);
  const hair = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.1, 0.24), MAT.hair); hair.position.set(0, 0.1, -0.01); head.add(hair);
  const _a = new V3(), _b = new V3(), _up = new V3(0, 1, 0), _q = new THREE.Quaternion();
  function placeLimb(m, A, B, w, d) {
    _a.subVectors(B, A); const len = _a.length() || 1e-3;
    m.position.copy(A); _q.setFromUnitVectors(_up, _a.multiplyScalar(1 / len)); m.quaternion.copy(_q);
    m.scale.set(w, len, d);
  }
  // limb box whose width runs along a given 'across' direction (shoulders, hips)
  const _m4 = new THREE.Matrix4(), _x = new V3(), _y = new V3(), _z = new V3();
  function placeLimbAcross(m, A, B, across, w, d) {
    _y.subVectors(B, A); const len = _y.length() || 1e-3; _y.multiplyScalar(1 / len);
    _x.copy(across).addScaledVector(_y, -across.dot(_y)); if (_x.lengthSq() < 1e-6) _x.set(1, 0, 0); _x.normalize();
    _z.crossVectors(_x, _y);
    _m4.makeBasis(_x, _y, _z); m.quaternion.setFromRotationMatrix(_m4);
    m.position.copy(A); m.scale.set(w, len, d);
  }
  // two-bone IK: returns joint position between root A and end B, bending toward hint
  function ik(A, B, l1, l2, hint, out) {
    const d = _b.subVectors(B, A); let dist = d.length();
    dist = clamp(dist, 0.05, l1 + l2 - 1e-3);
    const a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
    const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
    const dn = d.clone().normalize();
    const side = hint.clone().sub(dn.clone().multiplyScalar(hint.dot(dn))).normalize();
    return out.copy(A).addScaledVector(dn, a).addScaledVector(side, h);
  }

  // marker over the chosen wave
  const marker = new THREE.Mesh(new THREE.ConeGeometry(0.9, 2.2, 4), new THREE.MeshBasicMaterial({ color: 0xffd23a }));
  marker.rotation.x = Math.PI; scene.add(marker); marker.visible = false;
  // ---------------------------------------------------------------- state
  const surfer = new S.Surfer();
  const G = {
    mode: 'title', cam: 'follow', stance: -1, // -1 goofy (frontside on this left), +1 regular
    assist: true, sel: 0, takeX: 20, wave: null, msg: '', msgT: 0, timeScale: 1, paused: false,
    summary: null, wipe: null, ride: null, popups: [], best: null, rides: 0, setFt: 15,
  };
  const keys = {};
  const LINEUP = { x: 18, z: -82 };
  function toLineup() {
    surfer.reset(LINEUP.x, LINEUP.z); surfer.psi = Math.PI; // facing out to sea
    G.mode = 'lineup'; G.wave = null; G.ride = null; G.wipe = null; avatar.visible = true; body.visible = true;
  }
  toLineup(); G.mode = 'title';

  function incomingWaves() {
    const c = G.takeX - S.COLX0;
    return ocean.waves.filter(w => w.colAge[c] < 0 && w.colZ[c] < breakZ(G.takeX, w.H0) - 30 && w.colZ[c] > -690)
      .sort((a, b) => b.colZ[c] - a.colZ[c]);
  }
  function waveLabel(w) {
    const Hb = w.H0 * S.getBreakGain(); const ft = Hb * 3.28;
    return { Hb, ft, set: w.isSet ? `Set wave ${w.setIdx}/${w.setN}` : 'Lull wave', eta: Math.max(0, etaAt(breakZ(G.takeX, w.H0)) - etaAt(w.colZ[G.takeX - S.COLX0])) };
  }
  function goWave(w) {
    G.wave = w;
    const zb = breakZ(G.takeX, w.H0);
    // sit just outside where this wave stands up: on a steep reef that is only a few tens
    // of metres outside the break, whatever the size
    const zs = standZ(G.takeX, w.H0);
    const lead = window.__leadK ? window.__leadK(zb, zs, w) : clamp(isNaN(zs) ? 13 + 5 * w.H0 : 1.0 * (zb - zs), 8, 13 + 5 * w.H0); // (steep crests run faster near the break, so sit a little further out)
    surfer.reset(G.takeX, zb - lead); G.spot = { x: G.takeX, z: zb - lead };
    surfer.psi = 0.35; // facing the beach, angled toward the peel
    surfer.state = 'sit';
    const label = waveLabel(w);
    // fast-forward the ocean so the chosen wave is only a few seconds away when you're
    // planked into position (no long wait sitting there)
    const c = G.takeX - S.COLX0;
    for (let n = 0; n < 1200 && !w.dead && etaAt(G.spot.z) - etaAt(w.colZ[c]) > 7.5; n++) ocean.step(1 / 15);
    ocean.resampleAll();
    G.mode = 'waiting'; G.ride = { t: 0, turns: [], tube: 0, maxSpeed: 0, maxG: 0, dist: 0, turnAcc: 0, turnStart: null, wave: w, label };
    flash(`${G.ride.label.set} · ${G.ride.label.ft.toFixed(0)} ft — get ready`, 2.2);
  }
  // past the end of the reef (along its edge), where the wave runs off into the channel
  function pastReef() { const EAr = S.REEF.edgeAngle * Math.PI / 180; return (surfer.x - S.REEF.peakX) * Math.cos(EAr) + (surfer.z - S.REEF.peakZ) * Math.sin(EAr) > S.REEF.endS - 4; }
  function flash(t, dur) { G.msg = t; G.msgT = dur || 2; }

  function endRide(result, good) {
    if (!G.ride) return;
    const r = G.ride; r.result = result; r.good = good;
    const turnsScore = r.turns.reduce((s, t) => s + t.score, 0);
    r.score = Math.round(turnsScore + r.t * 8 + r.tube * 60 + (good ? 150 : 0));
    G.summary = r; G.mode = 'summary'; G.summaryT = 0; G.rides++;
    if (!G.best || r.score > G.best.score) G.best = r;
  }
  function sitDown() {
    surfer.state = 'sit'; surfer.stateT = 0; surfer.lean = 0; surfer.leanV = 0; surfer.yawRate = 0; surfer.paddling = false;
    surfer.vx *= 0.3; surfer.vz *= 0.3;
  }
  function wipeout(reason) {
    if (G.mode === 'wipeout') return;
    G.mode = 'wipeout'; G.wipe = { t: 0, reason,
      bv: new V3(surfer.vx * 0.6, 3 + Math.random() * 2, surfer.vz * 0.6), bp: new V3(surfer.x, surfer.y, surfer.z), bspin: new V3(Math.random() * 6 - 3, Math.random() * 8 - 4, Math.random() * 6 - 3),
      rv: new V3(surfer.vx * 0.7, 2.5, surfer.vz * 0.9 + 1.5), rp: new V3(surfer.x, surfer.y + 0.8, surfer.z), rspin: (Math.random() < 0.5 ? -1 : 1) * (4 + Math.random() * 4) };
    flash(reason, 2.5);
    rend.shake = 0.6;
  }

  // ---------------------------------------------------------------- input
  addEventListener('keydown', (e) => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' ', 'Spacebar'].includes(e.key)) e.preventDefault();
    keys[e.key.toLowerCase()] = true;
    const k = e.key.toLowerCase();
    if (G.mode === 'title' && (k === ' ' || k === 'enter')) { start(); return; }
    if (k === 'c') { const order = ['follow', 'chase', 'channel', 'drone', 'beach']; G.cam = order[(order.indexOf(G.cam) + 1) % order.length]; flash('Camera: ' + ({ follow: 'wave face', chase: 'chase', channel: 'channel (long lens)', drone: 'drone', beach: 'beach' })[G.cam], 1); }
    if (k === 'g') { G.stance *= -1; flash(G.stance < 0 ? 'Goofy foot (frontside on this left)' : 'Regular foot (backside on this left)', 1.5); }
    if (k === 'o') { G.assist = !G.assist; flash('Auto pop-up ' + (G.assist ? 'on' : 'off'), 1.2); }
    if (k === 'p' || k === 'escape') G.paused = !G.paused;
    if (k === '[' || k === ']') { rend.px = clamp(rend.px + (k === ']' ? 1 : -1), 1, 6); rend.resize(); flash('Pixel size ' + rend.px, 1); }
    if (k === 'h') $('help').classList.toggle('show');
    if ((G.mode === 'lineup' || G.mode === 'title') && (k === '-' || k === '_' || k === '=' || k === '+')) {
      const i = SET_FT.indexOf(G.setFt), j = clamp((i < 0 ? 4 : i) + (k === '-' || k === '_' ? -1 : 1), 0, SET_FT.length - 1);
      if (SET_FT[j] !== G.setFt) { setSetSize(SET_FT[j]); G.sel = 0; flash(`Swell: ${SET_FT[j]} ft sets` + (SET_FT[j] >= 30 ? ' — big-wave reef' : ''), 1.8); }
    }
    if (G.mode === 'lineup') {
      const list = incomingWaves();
      if (k === 'arrowdown') G.sel = Math.min(G.sel + 1, Math.max(0, list.length - 1));
      if (k === 'arrowup') G.sel = Math.max(0, G.sel - 1);
      if (k === 'arrowleft') { G.takeX = clamp(G.takeX - 3, 11, 32); }
      if (k === 'arrowright') { G.takeX = clamp(G.takeX + 3, 11, 32); }
      if (k === ' ' && list[G.sel]) {
        const lb = waveLabel(list[G.sel]);
        if (lb.eta < 7) flash('Too close — pick a wave further out', 1.5); else goWave(list[G.sel]);
      }
    } else if (G.mode === 'paddle' || G.mode === 'waiting') {
      if (k === ' ' && G.mode === 'paddle' && G.caught) popUp();
      if (k === 'escape' || k === 'backspace') toLineup();
    } else if (G.mode === 'summary' && (k === ' ' || k === 'enter') && G.summaryT > 0.6) toLineup();
  });
  addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });
  // touch buttons
  document.querySelectorAll('[data-key]').forEach(b => {
    const k = b.dataset.key;
    const down = (e) => { e.preventDefault(); keys[k] = true; dispatchEvent(new KeyboardEvent('keydown', { key: k === ' ' ? ' ' : b.dataset.code })); };
    const up = (e) => { e.preventDefault(); keys[k] = false; };
    b.addEventListener('touchstart', down, { passive: false }); b.addEventListener('touchend', up); b.addEventListener('mousedown', down); b.addEventListener('mouseup', up); b.addEventListener('mouseleave', up);
  });
  $('startBtn').addEventListener('click', start);
  function start() { $('title').classList.add('hide'); toLineup(); Audio_.init(); }
  addEventListener('resize', () => rend.resize());

  function popUp() {
    if (surfer.state !== 'paddle') return;
    surfer.state = 'popup'; surfer.stateT = 0; G.mode = 'popup'; G.lipT = 0;
    G.lateness = G.catchT || 0;
  }

  // ---------------------------------------------------------------- audio (rumble + crashes)
  const Audio_ = {
    ctx: null, init() {
      if (this.ctx) return; try {
        const ctx = this.ctx = new (window.AudioContext || window.webkitAudioContext)();
        const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
        let last = 0; for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
        const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
        const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 700;
        const gain = ctx.createGain(); gain.gain.value = 0.15;
        src.connect(lp); lp.connect(gain); gain.connect(ctx.destination); src.start();
        this.gain = gain; this.lp = lp;
        // hiss for spray / whitewater
        const buf2 = ctx.createBuffer(1, len, ctx.sampleRate), d2 = buf2.getChannelData(0); for (let i = 0; i < len; i++) d2[i] = Math.random() * 2 - 1;
        const s2 = ctx.createBufferSource(); s2.buffer = buf2; s2.loop = true; const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2500; bp.Q.value = 0.6;
        const g2 = ctx.createGain(); g2.gain.value = 0; s2.connect(bp); bp.connect(g2); g2.connect(ctx.destination); s2.start(); this.hiss = g2;
      } catch (e) { this.ctx = null; }
    },
    update(roar, hiss) {
      if (!this.ctx) return; const t = this.ctx.currentTime;
      this.gain.gain.setTargetAtTime(clamp(0.08 + roar * 0.5, 0, 0.7), t, 0.15);
      this.lp.frequency.setTargetAtTime(400 + roar * 900, t, 0.2);
      this.hiss.gain.setTargetAtTime(clamp(hiss * 0.12, 0, 0.15), t, 0.05);
    },
  };

  // ---------------------------------------------------------------- per-frame game logic
  const bwI = {};
  // Camera-relative steering: the arrows say where on screen you want to go
  // (right = right across the screen, up = into the screen / up the face).
  // The rider then rolls onto whichever rail turns the board that way.
  function dirInput() {
    if (window.__dirInput) return window.__dirInput();
    const ix = (keys['arrowright'] || keys['d'] ? 1 : 0) - (keys['arrowleft'] || keys['a'] ? 1 : 0);
    const iy = (keys['arrowup'] || keys['w'] ? 1 : 0) - (keys['arrowdown'] || keys['s'] ? 1 : 0);
    if (!ix && !iy) return null;
    const cf = new V3(); camera.getWorldDirection(cf); cf.y = 0; cf.normalize();
    let x = -cf.z * ix + cf.x * iy, z = cf.x * ix + cf.z * iy;
    const bw = surfer.info.wave;
    if (surfer.state === 'ride' && bw && Math.abs(cf.x * bw.dx + cf.z * bw.dz) > 0.5) {
      // camera looking at (or from behind) the wave: snap screen axes to the wave's own
      // axes so "right" is exactly along the crest and "up" exactly up the face
      const tx = bw.dz, tz = -bw.dx;
      const sx = Math.sign(-cf.z * tx + cf.x * tz) || 1, sy = Math.sign(-(cf.x * bw.dx + cf.z * bw.dz)) || 1;
      x = sx * tx * ix - sy * bw.dx * iy; z = sx * tz * ix - sy * bw.dz * iy;
    }
    const l = Math.hypot(x, z) || 1; x /= l; z /= l;
    // The camera rides along with the wave, so the arrows mean "move this way on the
    // screen", i.e. relative to the moving wave.  Add the wave's own speed to get the
    // heading over the water: holding right then trims down the line at the angle that
    // keeps you in the wave (sin a = c / v) instead of sliding off the back.
    if (surfer.state === 'ride' && bw) {
      const v = Math.max(surfer.speed, bw.c * 1.15);
      x = x * v + bw.dx * bw.c; z = z * v + bw.dz * bw.c; const m = Math.hypot(x, z) || 1; x /= m; z /= m;
    }
    return { x, z };
  }
  function boardInput() {
    if (window.__boardInput) return window.__boardInput();
    const R = !!(keys['arrowright'] || keys['d']), L = !!(keys['arrowleft'] || keys['a']);
    const U = !!(keys['arrowup'] || keys['w']), D = !!(keys['arrowdown'] || keys['s']);
    return { steer: (R ? 1 : 0) - (L ? 1 : 0), weight: (U ? 1 : 0) - (D ? 1 : 0) };
  }
  function driveInput() { return window.__driveInput ? window.__driveInput() : !!(keys[' '] || keys['shift']); }
  function proneSteer(dir) {
    if (!dir) return 0;
    const fx = surfer.fx, fz = surfer.fz, rx = -fz, rz = fx;
    return clamp(Math.atan2(dir.x * rx + dir.z * rz, dir.x * fx + dir.z * fz) * 1.6, -1, 1);
  }
  function updateGame(dt) {
    const sub = 4, h = dt / sub;
    const mode = G.mode;
    if (mode === 'title' || mode === 'lineup' || mode === 'waiting' || mode === 'summary') {
      // sitting rider bobs and drifts
      for (let i = 0; i < sub; i++) surfer.step(h, ocean, { steer: 0 });
      if (mode === 'lineup' || mode === 'title' || mode === 'summary') {
        // stay roughly in the lineup (a few lazy strokes)
        surfer.vx += (LINEUP.x - surfer.x) * 0.02 * dt; surfer.vz += (LINEUP.z - surfer.z) * 0.02 * dt;
        surfer.psi += (Math.PI - surfer.psi) * dt * 0.5;
      }
      if (mode === 'waiting') {
        const w = G.wave; const c = Math.round(surfer.x) - S.COLX0;
        surfer.psi += (0.32 - surfer.psi) * dt * 2;
        // hold position: a few strokes against the drift
        surfer.vx += ((G.spot.x - surfer.x) * 0.8 - surfer.vx * 0.8) * dt; surfer.vz += ((G.spot.z - surfer.z) * 0.8 - surfer.vz * 0.6) * dt;
        const dz = surfer.z - w.colZ[c];
        const eta = dz / Math.max(4, w.colC[c]);
        if (eta < 6.0 || w.dead) { surfer.state = 'paddle'; surfer.stateT = 0; surfer.paddling = true; G.mode = 'paddle'; G.catchT = 0; G.caught = false; }
      }
      if (mode === 'summary') { G.summaryT += dt; if (G.summaryT > 0.8 && surfer.state !== 'sit') sitDown(); } // kicked out: drop down and sit
      return;
    }
    if (mode === 'wipeout') { updateWipeout(dt); return; }
    const r = G.ride;
    for (let i = 0; i < sub; i++) {
      const dir = dirInput();
      let input;
      // board-relative controls: left/right roll onto that rail (turn to the board's
      // left/right); up = weight forward / nose down (or paddle), down = weight back / stall
      const bc = boardInput();
      if (surfer.state === 'ride') input = window.__dirInput ? { dir, drive: driveInput() } : { steer: bc.steer * (driveInput() ? 1 : 0.85), weight: bc.weight, drive: driveInput() };
      else input = { steer: window.__dirInput ? proneSteer(dir) : bc.steer * 0.8 };
      if (surfer.state === 'paddle') {
        surfer.paddling = true;
        // you can angle the takeoff, but a paddler can't catch a wave going sideways to it
        const bw1 = surfer.info.wave || G.wave && { dx: G.wave.colDx[Math.round(surfer.x) - S.COLX0], dz: G.wave.colDz[Math.round(surfer.x) - S.COLX0] };
        if (bw1) {
          const base = Math.atan2(bw1.dx, bw1.dz); let rel = surfer.psi - base;
          rel = Math.atan2(Math.sin(rel), Math.cos(rel));
          if (Math.abs(rel) > 0.75) surfer.psi = base + Math.sign(rel) * 0.75;
        }
        // paddle hard once the wave is close (or when told to)
        const bw0 = surfer.info.wave; const close = bw0 && bw0.d < bw0.wf + 10;
        // bigger surf, bigger board: a gun paddles faster, in step with the faster waves
        S.SP.paddle = ((close || driveInput() || bc.weight > 0) ? 1.9 : bc.weight < 0 ? 0.9 : 1.55) * S.getDepthScale();
      }
      surfer.step(h, ocean, input);
    }
    const inf = surfer.info, bw = inf.wave;
    if (surfer.state === 'paddle') {
      // catch detection: board moving with the wave on its front face
      if (bw) {
        const vn = surfer.vx * bw.dx + surfer.vz * bw.dz;
        const caught = bw.d > -0.8 && bw.d < bw.wf + 0.5 && vn > 0.7 * (bw.cl || bw.c) && surfer.slope > 0.12; // (vs the linear wave speed: a steep crest runs faster but is no harder to catch)
        if (caught) { G.caught = true; G.catchT += dt; } else if (G.caught) G.catchT += dt;
        if (G.caught && G.assist && G.catchT > 0.2) popUp();
        if (G.caught && !G.assist && G.catchT > 1.6) wipeout('Too late on the pop-up — pearled');
        if (bw.age >= 0 && bw.d > -1 && bw.d < bw.wf + 1 && bw.Hw > 0.6) wipeout('Caught inside by the whitewater');
        if (bw.d < -0.4 * bw.wb && surfer.stateT > 2) { flash('Missed it — the wave rolled under you', 2); setTimeout(() => { if (G.mode === 'paddle') toLineup(); }, 1200); G.mode = 'missed'; }
      } else if (surfer.stateT > 12) toLineup();
    }
    if (surfer.state === 'popup') {
      const sa = surfer.slope * (surfer.gx * -surfer.fx + surfer.gz * -surfer.fz) / Math.max(0.01, surfer.slope);
      if (surfer.slope > 1.7 && sa > 1.1 && surfer.stateT > 0.15) wipeout('Pearled on a late drop');
    }
    if (surfer.state === 'ride' && bw) {
      r.t += dt; r.maxSpeed = Math.max(r.maxSpeed, surfer.speed); r.maxG = Math.max(r.maxG, surfer.gn / 9.81); r.dist += surfer.speed * dt;
      const u = bw.d / bw.wf;
      const p = S.profileParams(bw.H, bw.wave.colL[bw.col], bw.r, bw.age, bw.Hw, bw.wave.colTi[bw.col], bw.wave.colSE[bw.col]);
      const tImp = bw.wave.colTi[bw.col], tTube = tImp * S.TUBE_PH;
      if (bw.age >= 0) {
        // once a section has broken, only the face under the lip is rideable: up on the
        // breaking crest (or behind it) the lip takes you with it
        // (where the wave runs off into deep water the broken crest backs off: no lip left)
        const onLip = u < 0.16 && bw.d > -0.4 * bw.wb && bw.age < tTube && bw.H > 0.45 * S.depth(surfer.x, surfer.z) && !pastReef();
        G.lipT = onLip ? (G.lipT || 0) + dt : Math.max(0, (G.lipT || 0) - dt * 2);
        if (G.lipT > 0.35) wipeout(bw.age < tImp ? 'Went over the falls' : 'Sucked over with the lip');
        else if (onLip) surfer.bal += dt * 0.6; // hung up in the lip: fighting to stay on
        else if (bw.age < tTube && u > 0.15 && u < 0.72) { r.tube += dt; G.inTube = true; }
        else if (bw.age >= tImp && bw.d > -1.2 && bw.d < p.wf + 1.0) {
          if (bw.Hw > 0.9) wipeout(G.inTube ? 'Closed out in the barrel' : 'Swallowed by the whitewater');
          else { // small foam: survivable, but it shoves and destabilises
            surfer.vx += bw.dx * 2.5 * dt; surfer.vz += bw.dz * 2.5 * dt; surfer.bal += dt * 0.5;
          }
        }
      } else G.inTube = false;
      if (surfer.bal > 1) wipeout(Math.abs(surfer.lean) > Math.abs(surfer.leanReq) ? 'Buried the rail — too much lean for your speed' : 'Lost your balance');
      G.skidT = surfer.skid > 3.2 ? (G.skidT || 0) + dt : 0;
      if (G.skidT > 0.3) wipeout('Spun out — fins let go');
      const chanX = channelX(G.wave ? G.wave.H0 : 1.5), atChannel = surfer.x > chanX - 5;
      if (bw.d < -0.3 * bw.wb) { if (r.t < 1.5) wipeout('Fell off the back'); else if (atChannel) endRide('Kicked out into the channel', true); else endRide('Pulled out over the back', false); }
      if (atChannel && r.t > 3 && G.mode === 'ride') { flash('Made the channel!', 1.5); }
      if (surfer.x > chanX && r.t > 3 && G.mode === 'ride') endRide('Rode it all the way to the channel', true);
      const dep = S.depth(surfer.x, surfer.z);
      const EAr = S.REEF.edgeAngle * Math.PI / 180, sAlong = (surfer.x - S.REEF.peakX) * Math.cos(EAr) + (surfer.z - S.REEF.peakZ) * Math.sin(EAr);
      // off the end of the reef the wave backs off in the deep channel (even a broken section
      // loses its push there): that's the end of the ride, not a wipeout
      if (r.t > 3 && sAlong > S.REEF.endS - 4 && (dep > 3.6 * S.getDepthScale() || dep > 0.75 * bw.H)) endRide('Kicked out in the channel', true);
      // turns
      trackTurns(dt, bw);
      if (G.mode === 'ride' && r.t > 60) endRide('Long ride', true);
    }
    if (surfer.state === 'ride' && G.mode === 'popup') { G.mode = 'ride'; if (G.lateness > 0.8) flash('Late drop!', 1); }
  }
  function trackTurns(dt, bw) {
    const r = G.ride, yr = surfer.yawRate;
    if (Math.abs(yr) > 0.55) {
      if (!r.turnStart || Math.sign(yr) !== r.turnStart.sign) r.turnStart = { sign: Math.sign(yr), u: bw.d / bw.wf, acc: 0, g: 0, v: surfer.speed, spray: 0, h0: Math.atan2(surfer.fx * bw.dz - surfer.fz * bw.dx, surfer.fx * bw.dx + surfer.fz * bw.dz) };
      const ts = r.turnStart; ts.acc += yr * dt; ts.g = Math.max(ts.g, surfer.gn / 9.81); ts.v = Math.max(ts.v, surfer.speed); ts.spray += surfer.spray * dt;
    } else if (r.turnStart) {
      const ts = r.turnStart; r.turnStart = null;
      const ang = Math.abs(ts.acc) * 57.3;
      if (ang > 45) {
        // heading relative to the wave: + = down the face
        const h1 = Math.atan2(surfer.fx * bw.dz - surfer.fz * bw.dx, surfer.fx * bw.dx + surfer.fz * bw.dz);
        let type = 'Carve';
        if (ts.u > 0.5) type = 'Bottom turn'; else if (ts.u < 0.35) type = ang > 130 ? 'Cutback' : 'Top turn';
        if (ang > 150 && ts.u >= 0.35) type = 'Roundhouse cutback';
        const q = ang * (0.5 + ts.v / 8) * (0.6 + ts.g * 0.4) * (1 + ts.spray * 0.5);
        const t = { type, ang, g: ts.g, v: ts.v, score: Math.round(q) };
        r.turns.push(t); G.popups.push({ text: `${type} ${ang.toFixed(0)}°  ${ts.g.toFixed(1)}g`, t: 0 });
      }
    }
  }
  function updateWipeout(dt) {
    const W = G.wipe; W.t += dt;
    W.bv.y -= 9.81 * dt; W.bp.addScaledVector(W.bv, dt);
    const eb = ocean.eta(W.bp.x, W.bp.z); if (W.bp.y < eb) { W.bp.y = eb; W.bv.multiplyScalar(0.9); W.bv.y = Math.abs(W.bv.y) * 0.2; }
    const sample = {}; ocean.sample(W.bp.x, W.bp.z, sample); W.bp.x += sample.ux * dt; W.bp.z += sample.uz * dt;
    W.rv.y -= 9.81 * dt; W.rp.addScaledVector(W.rv, dt);
    const er = ocean.eta(W.rp.x, W.rp.z);
    if (W.rp.y < er - 0.3) { W.rp.y = er - 0.3 - Math.min(1.5, (W.t - 0.6) * 0.8); W.rv.set(sample.ux * 0.8, 0, sample.uz * 0.8); W.under = true; }
    if (W.t > 2.6) {
      // surfaced: climb back on and sit on the board where it ended up
      surfer.x = W.bp.x; surfer.z = W.bp.z; surfer.vx = surfer.vz = 0; sitDown();
      const r = G.ride; if (r) { r.result = W.reason; endRide(W.reason, false); } else toLineup();
    }
  }

  // ---------------------------------------------------------------- avatar pose
  const P = {}; ['hip', 'hipF', 'hipB', 'kneeF', 'kneeB', 'ankF', 'ankB', 'toeF', 'toeB', 'chest', 'neck', 'headC', 'shF', 'shB', 'elF', 'elB', 'haF', 'haB'].forEach(k => P[k] = new V3());
  const PP = {}; Object.keys(P).forEach(k => PP[k] = new V3()); // prone pose (for pop-up blend)
  let animT = 0;
  const boardM = new THREE.Matrix4();
  const RIDER_S = 0.84; // rider ~1.5 m tall: Dan keeps asking for the wave to look bigger next to the surfer
  const riderScaleM = new THREE.Matrix4().makeScale(RIDER_S, RIDER_S, RIDER_S);
  // Standing surf stance in the board frame.  comp = knee bend (0 tall .. 1 deep crouch),
  // tilt = upper-body tilt about the board's long axis relative to the deck (the body stays
  // more upright than a laid-over board: the knees and ankles angle the rail), fwd = weight
  // toward the nose, armSwing = arms leading into / out of a turn, flail = losing balance.
  function poseStanding(out, comp, tilt, fwd, armSwing, flail, sway, kneeDrive) {
    const s = G.stance; // +1 faces +X (toeside = +X)
    // back foot over the side fins (~13 in from the tail), front foot ~22 in ahead (board frame / RIDER_S)
    const zF = 0.04, zB = -0.62;
    out.ankF.set(0, 0.10, zF); out.ankB.set(0, 0.10, zB);
    out.toeF.set(s * 0.13, 0.08, zF + 0.06); out.toeB.set(s * 0.13, 0.08, zB + 0.02);
    const hipY = 0.93 - comp * 0.40;
    // hips sit back over the heels a little, chest comes forward over the toes
    out.hip.set(-s * 0.03, hipY, (zF + zB) / 2 + fwd * 0.12 - 0.01);
    const bend = 0.18 + comp * 0.50, tl = 0.54;
    out.chest.copy(out.hip).add(_a.set(s * Math.sin(bend) * tl * 0.7, Math.cos(bend) * tl, fwd * 0.10 + 0.04));
    // shoulders: along the board, opened a little toward the nose (head turned down the line)
    const tw = 0.45;
    out.shF.copy(out.chest).add(_a.set(-s * Math.sin(tw) * 0.18, -0.03, Math.cos(tw) * 0.18));
    out.shB.copy(out.chest).add(_a.set(s * Math.sin(tw) * 0.18, -0.03, -Math.cos(tw) * 0.18));
    out.neck.copy(out.chest).add(_a.set(s * 0.03, 0.08, 0.03));
    out.headC.copy(out.neck).add(_a.set(s * 0.02, 0.15, 0.07));
    // arms: relaxed and low; the lead hand points down the line at waist height,
    // the back hand trails near the back hip; both swing with the turn
    const fl = flail;
    // arms follow the turn (looks only, no effect on balance): the lead hand reaches
    // into the turn and the back arm swings the other way, both rising as the rail loads
    const sw = armSwing, lift = Math.abs(armSwing), idle = Math.sin(animT * 1.3) * 0.03;
    out.haF.copy(out.shF).add(_a.set(s * (0.22 + sw * 0.28) + fl * Math.sin(animT * 13) * 0.35, -0.36 + comp * 0.12 + lift * 0.26 + idle + fl * (0.3 + Math.cos(animT * 11) * 0.3), 0.30 + sw * 0.06 - lift * 0.04));
    out.haB.copy(out.shB).add(_a.set(s * (0.10 - sw * 0.36) + fl * Math.cos(animT * 12) * 0.35, -0.40 + comp * 0.08 + lift * 0.18 - idle + fl * (0.3 + Math.sin(animT * 9) * 0.3), -0.24 - Math.max(0, -sw) * 0.14 + Math.max(0, sw) * 0.10));
    // upper-body tilt about the board's long axis, pivoting at the feet
    if (tilt) {
      const c = Math.cos(tilt), sn = Math.sin(tilt), y0 = 0.10;
      for (const k of ['hip', 'chest', 'shF', 'shB', 'neck', 'headC', 'haF', 'haB']) {
        const p = out[k]; const x = p.x, y = p.y - y0;
        p.x = x * c - y * sn; p.y = y0 + x * sn + y * c;
      }
    }
    // weight shift: the body mass moves over the feet (fore/aft between the feet,
    // across between toes and heels, up/down when unweighting); upper body lags more
    if (sway) {
      out.hip.x += sway.x; out.hip.y += sway.y; out.hip.z += sway.z;
      for (const k of ['chest', 'shF', 'shB', 'neck', 'headC', 'haF', 'haB']) { out[k].x += sway.x * 1.35; out[k].y += sway.y; out[k].z += sway.z * 1.25; }
    }
    out.hipF.copy(out.hip).add(_a.set(0, 0, 0.12)); out.hipB.copy(out.hip).add(_a.set(0, 0, -0.12));
    // ankle lean: knees drive over the toes (or back over the heels) to set the rail
    const kd = kneeDrive || 0;
    ik(out.hipF, out.ankF, 0.46, 0.46, new V3(s * 1 + kd * 1.6, 0.1, 0.35), out.kneeF);
    ik(out.hipB, out.ankB, 0.46, 0.46, new V3(s * 1 + kd * 1.6, 0.1, 0.05), out.kneeB);
    ik(out.shF, out.haF, 0.29, 0.28, new V3(-s * 0.7, -0.6, 0.45), out.elF); // elbows point back, out and down
    ik(out.shB, out.haB, 0.29, 0.28, new V3(-s * 0.7, -0.6, -0.45), out.elB);
  }
  // Prone paddling (board frame: +z = nose, +y = up, +x = rider's right).
  // A crawl stroke: the hand enters the water ahead of the shoulder, pulls straight
  // back under the board's rail to the hip (this is what drives the board forward),
  // exits, and recovers forward through the air with a high elbow.
  const PULL = 0.56; // fraction of the cycle spent pulling under water
  function strokeHand(ph, side, out) {
    let u = (ph / (Math.PI * 2)) % 1; if (u < 0) u += 1;
    const zFront = 0.68, zBack = -0.30;
    if (u < PULL) { // underwater: front -> back
      const t = u / PULL, e = 0.5 - 0.5 * Math.cos(Math.PI * t);
      out.set(side * (0.33 - 0.04 * Math.sin(Math.PI * t)), -0.06 - 0.26 * Math.sin(Math.PI * t), zFront + (zBack - zFront) * e);
    } else { // recovery through the air: back -> front, arcing up and out
      const t = (u - PULL) / (1 - PULL), e = 0.5 - 0.5 * Math.cos(Math.PI * t);
      out.set(side * (0.36 + 0.10 * Math.sin(Math.PI * t)), -0.04 + 0.34 * Math.sin(Math.PI * t), zBack + (zFront - zBack) * e);
    }
    return u < PULL;
  }
  function poseProne(out, stroke, paddling) {
    out.hip.set(0, 0.17, -0.42); out.hipF.set(0.1, 0.16, -0.42); out.hipB.set(-0.1, 0.16, -0.42);
    out.kneeF.set(0.10, 0.14, -0.86); out.kneeB.set(-0.10, 0.14, -0.86);
    // feet together and lifted off the tail (no drag)
    out.ankF.set(0.08, 0.21 + Math.sin(stroke * 2) * 0.02, -1.24); out.ankB.set(-0.08, 0.21 - Math.sin(stroke * 2) * 0.02, -1.24);
    out.toeF.copy(out.ankF).add(_a.set(0, 0.06, -0.12)); out.toeB.copy(out.ankB).add(_a.set(0, 0.06, -0.12));
    // chest arched up, head up looking forward; shoulders roll with the stroke
    const roll = paddling ? Math.sin(stroke) * 0.035 : 0;
    out.chest.set(0, 0.30, 0.10); out.neck.set(0, 0.37, 0.19); out.headC.set(0, 0.47, 0.30);
    out.shF.set(0.19, 0.30 - roll, 0.12); out.shB.set(-0.19, 0.30 + roll, 0.12);
    const arm = (sh, ph, side, el, ha) => {
      let pulling = true;
      if (paddling) pulling = strokeHand(ph, side, ha);
      else ha.set(side * 0.30, 0.02, 0.32); // hands on the rails
      // elbow: out and up on recovery, out and slightly back while pulling
      ik(sh, ha, 0.29, 0.28, pulling ? new V3(side, 0.6, -0.2) : new V3(side * 0.8, 1, -0.6), el);
    };
    arm(out.shF, stroke, 1, out.elF, out.haF); arm(out.shB, stroke + Math.PI, -1, out.elB, out.haB);
  }
  function poseSit(out, t) {
    out.hip.set(0, 0.14, -0.25); out.hipF.set(0.11, 0.13, -0.2); out.hipB.set(-0.11, 0.13, -0.2);
    out.kneeF.set(0.3, 0.05, 0.1); out.kneeB.set(-0.3, 0.05, 0.1);
    out.ankF.set(0.33, -0.38 + Math.sin(t * 1.3) * 0.05, 0.2); out.ankB.set(-0.33, -0.38 + Math.cos(t * 1.1) * 0.05, 0.15);
    out.toeF.copy(out.ankF).add(_a.set(0, -0.05, 0.12)); out.toeB.copy(out.ankB).add(_a.set(0, -0.05, 0.12));
    out.chest.set(0, 0.68, -0.18); out.neck.set(0, 0.76, -0.16); out.headC.set(0, 0.92, -0.12);
    out.shF.set(0.19, 0.64, -0.18); out.shB.set(-0.19, 0.64, -0.18);
    out.haF.set(0.28, 0.1, 0.12); out.haB.set(-0.28, 0.1, 0.12);
    ik(out.shF, out.haF, 0.29, 0.28, new V3(1, 0, -0.5), out.elF); ik(out.shB, out.haB, 0.29, 0.28, new V3(-1, 0, -0.5), out.elB);
  }
  const tmpPose = {}; Object.keys(P).forEach(k => tmpPose[k] = new V3());
  let smoothComp = 0.3, smoothSwing = 0;
  // Body mass as a damped spring over the feet, in the board frame (x = rider's right,
  // y = up, z = toward the nose).  Board accelerations push it around (inertia), the
  // rail being set pulls the knees and hips toward the new edge before the shoulders
  // follow, loaded turns sit the weight on the back foot, and pumping bobs it.
  const sway = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, knee: 0 };
  // a loose, lightly damped layer on top (upper body, head and arms flop around a bit with
  // the board's jolts and turns: visual only, it doesn't touch the balance model)
  const rag = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, ax: 0, ay: 0, az: 0, avx: 0, avy: 0, avz: 0 };
  let prevVy = 0, prevYaw = 0;
  let prevV = null;
  function updateSway(dt) {
    if (dt <= 0) return;
    const fx = surfer.fx, fz = surfer.fz, rx = -fz, rz = fx;
    let aF = 0, aR = 0;
    if (prevV) { const ax = (surfer.vx - prevV.x) / dt, az = (surfer.vz - prevV.z) / dt; aF = clamp(ax * fx + az * fz, -12, 12); aR = clamp(ax * rx + az * rz, -15, 15); }
    prevV = { x: surfer.vx, z: surfer.vz };
    const gl = surfer.gn / 9.81, s = G.stance;
    // targets
    const lv = surfer.leanV || 0; // rolling onto a rail: knees and hips lead
    const tx = clamp(-aR * 0.006 + lv * 0.05 + Math.sin(surfer.lean) * 0.06, -0.16, 0.16);
    const tz = clamp(-aF * 0.012 - Math.max(0, gl - 1) * 0.07 - (surfer.drive ? 0.04 : 0) + (surfer.slope > 0.5 && Math.abs(surfer.lean) < 0.3 ? 0.04 : 0), -0.16, 0.12);
    const ty = clamp(-(gl - 1) * 0.06 + Math.sin(animT * 9) * clamp(Math.abs(lv) * 0.05, 0, 0.04), -0.12, 0.08);
    const w = 7.5, z = 0.45, k = w * w, c = 2 * z * w;
    sway.vx += (k * (tx - sway.x) - c * sway.vx) * dt; sway.x += sway.vx * dt;
    sway.vz += (k * (tz - sway.z) - c * sway.vz) * dt; sway.z += sway.vz * dt;
    sway.vy += (k * (ty - sway.y) - c * sway.vy) * dt; sway.y += sway.vy * dt;
    // loose layer: driven by accelerations (fore/aft, sideways, bumps, yaw kicks) + a little chop
    const ayv = clamp((surfer.vy - prevVy) / dt, -25, 25); prevVy = surfer.vy;
    const yawA = clamp((surfer.yawRate - prevYaw) / dt, -20, 20); prevYaw = surfer.yawRate;
    const jit = 0.5 * Math.sin(animT * 7.3) * Math.sin(animT * 2.9 + 1) * Math.min(1, surfer.speed / 8);
    const rfx = -aR * 0.010 - yawA * 0.012 * s + jit * 0.03, rfy = -ayv * 0.006, rfz = -aF * 0.014 + jit * 0.02;
    const rw = 5.5, rzeta = 0.22, rk = rw * rw, rc = 2 * rzeta * rw;
    rag.vx += (rk * (rfx - rag.x) - rc * rag.vx) * dt; rag.x += rag.vx * dt;
    rag.vy += (rk * (rfy - rag.y) - rc * rag.vy) * dt; rag.y += rag.vy * dt;
    rag.vz += (rk * (rfz - rag.z) - rc * rag.vz) * dt; rag.z += rag.vz * dt;
    // arms are looser still and lag the body
    const aw = 4.0, az = 0.18, ak = aw * aw, ac = 2 * az * aw;
    rag.avx += (ak * (rag.x * 1.8 - yawA * 0.02 * s - rag.ax) - ac * rag.avx) * dt; rag.ax += rag.avx * dt;
    rag.avy += (ak * (rag.y * 1.8 - rag.ay) - ac * rag.avy) * dt; rag.ay += rag.avy * dt;
    rag.avz += (ak * (rag.z * 1.8 - rag.az) - ac * rag.avz) * dt; rag.az += rag.avz * dt;
    for (const kk of ['x', 'y', 'z']) rag[kk] = clamp(rag[kk], -0.12, 0.12);
    for (const kk of ['ax', 'ay', 'az']) rag[kk] = clamp(rag[kk], -0.22, 0.22);
    // knee drive toward the edge being loaded (relative to the toe side)
    sway.knee += (clamp((Math.sin(surfer.lean) * 0.8 + lv * 0.25) * s, -1, 1) * 0.6 * s - sway.knee) * Math.min(1, dt * 8);
  }
  function updateAvatar(dt) {
    animT += dt;
    if (surfer.state !== 'ride') { prevV = null; sway.x = sway.y = sway.z = sway.vx = sway.vy = sway.vz = 0; for (const kk in rag) rag[kk] = 0; prevVy = surfer.vy || 0; prevYaw = surfer.yawRate || 0; }
    const W = G.wipe;
    const ns = new V3(-surfer.gx || 0, 1, -surfer.gz || 0).normalize();
    let f = new V3(surfer.fx, 0, surfer.fz); f.addScaledVector(ns, -f.dot(ns)).normalize();
    let rgt = new V3().crossVectors(f, ns);
    const lean = surfer.state === 'ride' ? surfer.lean : surfer.lean * 0.5;
    const up = ns.clone().multiplyScalar(Math.cos(lean)).addScaledVector(rgt, Math.sin(lean));
    const rr = rgt.clone().multiplyScalar(Math.cos(lean)).addScaledVector(ns, -Math.sin(lean));
    const sitSink = surfer.state === 'sit' ? -0.12 : surfer.state === 'paddle' ? -0.03 : 0;
    const bp = new V3(surfer.x, surfer.y + 0.04 + sitSink, surfer.z);
    boardM.makeBasis(rr, up, f).setPosition(bp);
    if (G.mode === 'wipeout' && W) {
      // board tumbles on its own; rider is thrown with the lip
      const bm = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(W.bspin.x * W.t, W.bspin.y * W.t, W.bspin.z * W.t)).setPosition(W.bp);
      avatar.matrixAutoUpdate = false; avatar.matrix.copy(bm);
      body.matrixAutoUpdate = false;
      const rm = new THREE.Matrix4().makeRotationAxis(rgt, W.rspin * Math.min(W.t, 1.2)).setPosition(W.rp);
      body.matrix.copy(rm.multiply(new THREE.Matrix4().makeTranslation(0, -0.6, 0))).multiply(riderScaleM);
      body.visible = W.t < 2.6;
      poseStanding(P, 0.4, 0, 0, 0, 1);
      applyPose(P);
      return;
    }
    avatar.matrixAutoUpdate = false; avatar.matrix.copy(boardM);
    body.matrixAutoUpdate = false; body.matrix.copy(boardM).multiply(riderScaleM);
    // compression from g-load, arm swing from yaw
    const gl = surfer.gn / 9.81;
    const crouch = surfer.drive ? 0.26 : 0;
    // knees bend into every turn: with the rail angle, the yaw rate and the g-load
    // (a surfer sinks low to load the rail and rises between turns)
    const turnK = Math.min(1, Math.abs(surfer.lean) / 0.7) * 0.4 + Math.min(1, Math.abs(surfer.yawRate) / 1.6) * 0.25;
    smoothComp += (clamp(0.30 + (gl - 1) * 0.5 + turnK + crouch + (G.inTube ? 0.32 : 0), 0.1, 0.95) - smoothComp) * Math.min(1, dt * 6);
    smoothSwing += (clamp(surfer.yawRate * 0.45 + surfer.lean * 0.55, -1, 1) - smoothSwing) * Math.min(1, dt * 4);
    const flail = clamp((surfer.bal - 0.35) * 1.2, 0, 1);
    const st = surfer.state;
    if (st === 'sit') poseSit(P, animT);
    else if (st === 'paddle') poseProne(P, (G.strokePh = (G.strokePh || 0) + dt * (S.SP.paddle > 1.6 ? 7.2 : 5.6)), surfer.paddling);
    else if (st === 'popup') {
      // pop-up: press the chest up on straight arms, then snap the feet under in one move
      const t = surfer.stateT / 0.42;
      poseProne(PP, 0, false);
      poseStanding(tmpPose, 0.9, 0, 0.25, 0, 0);
      const k1 = sstep(0, 0.45, t), k2 = sstep(0.35, 1, t);
      for (const n in P) P[n].copy(PP[n]);
      // stage 1: arms extend, chest rises, hips stay low
      P.chest.y += 0.32 * k1; P.neck.y += 0.34 * k1; P.headC.y += 0.36 * k1; P.shF.y += 0.32 * k1; P.shB.y += 0.32 * k1;
      P.chest.z -= 0.05 * k1; P.shF.z -= 0.05 * k1; P.shB.z -= 0.05 * k1;
      P.haF.set(0.27, 0.03, 0.10); P.haB.set(-0.27, 0.03, 0.10);
      P.hip.y += 0.06 * k1;
      for (const n in P) P[n].lerp(tmpPose[n], k2);
      ik(P.shF, P.haF, 0.29, 0.28, new V3(1, 0.2, -1), P.elF); ik(P.shB, P.haB, 0.29, 0.28, new V3(-1, 0.2, -1), P.elB);
      if (k2 > 0) { ik(P.hipF, P.ankF, 0.46, 0.46, new V3(G.stance, 0.3, 0.6), P.kneeF); ik(P.hipB, P.ankB, 0.46, 0.46, new V3(G.stance, 0.3, 0.2), P.kneeB); }
    } else {
      // body more upright than the rail: tilt the upper body back by part of the rail angle
      // (the knees angle the board), plus any balance error the rider is fighting
      const extra = clamp(surfer.leanReq - surfer.lean, -0.4, 0.4);
      const tilt = surfer.lean * 0.55 + extra * 0.6;
      updateSway(dt);
      G.wFwd = (G.wFwd || 0) + ((surfer.weightCmd || 0) - (G.wFwd || 0)) * Math.min(1, dt * 5);
      poseStanding(P, smoothComp, tilt, G.wFwd * 0.18, smoothSwing * G.stance, flail, sway, sway.knee);
      // loose layer on top: chest a little, head more, arms most (elbows go with the hands)
      const add = (p, kx, ky, kz) => { p.x += rag.x * kx; p.y += rag.y * ky; p.z += rag.z * kz; };
      add(P.chest, 0.5, 0.5, 0.5); add(P.shF, 0.6, 0.6, 0.6); add(P.shB, 0.6, 0.6, 0.6);
      add(P.neck, 0.8, 0.8, 0.8); add(P.headC, 1.0, 1.0, 1.0);
      for (const [h, e] of [[P.haF, P.elF], [P.haB, P.elB]]) {
        h.x += rag.ax; h.y += rag.ay; h.z += rag.az; e.x += rag.ax * 0.55 + rag.x * 0.3; e.y += rag.ay * 0.55; e.z += rag.az * 0.55;
      }
    }
    applyPose(P);
    body.visible = true;
  }
  function applyPose(P) {
    placeLimb(L_.shinF, P.ankF, P.kneeF, 0.10, 0.11); placeLimb(L_.shinB, P.ankB, P.kneeB, 0.10, 0.11);
    placeLimb(L_.thighF, P.kneeF, P.hipF, 0.14, 0.15); placeLimb(L_.thighB, P.kneeB, P.hipB, 0.14, 0.15);
    placeLimb(L_.footF, P.ankF, P.toeF, 0.08, 0.06); placeLimb(L_.footB, P.ankB, P.toeB, 0.08, 0.06);
    placeLimb(L_.pelvis, P.hipB, P.hipF, 0.30, 0.20);
    placeLimbAcross(L_.torso, P.hip, P.chest, _b.subVectors(P.shF, P.shB), 0.36, 0.22);
    placeLimb(L_.uarmF, P.shF, P.elF, 0.09, 0.09); placeLimb(L_.uarmB, P.shB, P.elB, 0.09, 0.09);
    placeLimb(L_.farmF, P.elF, P.haF, 0.075, 0.075); placeLimb(L_.farmB, P.elB, P.haB, 0.075, 0.075);
    placeLimb(L_.neck, P.chest, P.neck, 0.08, 0.08);
    head.position.copy(P.headC);
    head.lookAt(_a.copy(P.headC).add(_b.set(0, -0.05, 1)));
    // torso box is wide across the shoulders: orient its depth toward the facing side
    L_.torso.rotateY(0);
  }

  // ---------------------------------------------------------------- spray from the rail
  function sprayFromRail(dt) {
    if (surfer.state !== 'ride' || G.mode === 'wipeout') return;
    const amt = surfer.spray;
    if (amt < 0.08) return;
    const n = Math.min(24, amt * 36 * dt * 30);
    const rx = -surfer.fz * Math.sign(surfer.lean), rz = surfer.fx * Math.sign(surfer.lean); // outside of the turn
    for (let i = 0; i < n; i++) {
      const back = -0.5 - Math.random() * 0.4;
      const v = surfer.speed * (0.5 + Math.random() * 0.5);
      rend.spawn(surfer.x + surfer.fx * back - rx * 0.2, surfer.y + 0.1, surfer.z + surfer.fz * back - rz * 0.2,
        -rx * v * 0.9 + surfer.vx * 0.3 + (Math.random() - 0.5), 1.5 + Math.random() * 3 * Math.min(1.5, amt), -rz * v * 0.9 + surfer.vz * 0.3 + (Math.random() - 0.5),
        0.07 + Math.random() * 0.1, 0.35 + Math.random() * 0.35, 0.15, 2, 1.0, 0.8); // fine droplets fanning off the rail
    }
  }

  // ---------------------------------------------------------------- camera
  const camPos = new V3(LINEUP.x, 3, LINEUP.z + 8), camLook = new V3(LINEUP.x, 1, LINEUP.z - 30);
  const camHead = new V3(0, 0, 1);
  function updateCamera(dt) {
    const sp = new V3(surfer.x, surfer.y, surfer.z);
    if (G.mode === 'wipeout' && G.wipe) sp.copy(G.wipe.rp);
    let wantPos, wantLook, k = 3, fov = 55;
    const bw = surfer.info.wave;
    const n = bw ? new V3(bw.dx, 0, bw.dz) : new V3(0, 0, 1);
    const tng = new V3(n.z, 0, -n.x); // along the crest toward the channel
    if (G.mode === 'title') {
      const t = rend.time * 0.05;
      wantPos = new V3(60 + Math.cos(t) * 20, 14, 10 + Math.sin(t) * 15); wantLook = new V3(10, 0, -30); k = 1;
    } else if (G.mode === 'lineup' || G.mode === 'summary') {
      wantPos = sp.clone().add(new V3(-3, 3.2, 8.5)); wantLook = sp.clone().add(new V3(3, 0.6, -40)); k = 2;
      const list = incomingWaves(); const w = list[G.sel];
      if (w && G.mode === 'lineup') { const c = G.takeX - S.COLX0; wantLook.lerp(new V3(G.takeX, 1, w.colZ[c]), 0.35); }
    } else if (G.mode === 'waiting' || G.mode === 'paddle' || G.mode === 'missed') {
      // paddle-in: low, from the shoulder on the channel side, looking back at the
      // wave coming at you; the same family of view as the riding camera
      const w = G.wave; const c = Math.round(surfer.x) - S.COLX0;
      const wn = w ? new V3(w.colDx[c], 0, w.colDz[c]).normalize() : new V3(0, 0, 1);
      const wt = new V3(wn.z, 0, -wn.x);
      wantPos = sp.clone().addScaledVector(wn, 5).addScaledVector(wt, 3.2).add(new V3(0, 1.9, 0));
      wantLook = sp.clone().addScaledVector(wn, -6).addScaledVector(wt, -1).add(new V3(0, 0.8, 0)); k = 2.5; fov = 58;
      if (G.mode === 'paddle' && G.cam !== 'follow') { wantPos = null; }
    }
    if (!wantPos) {
      if (G.cam === 'follow') {
        // Face camera: sits out in front of the wave, low (about crest height), slightly
        // down the line, looking at the face.  It is anchored to the crest line, not to the
        // rider, so climbing and dropping on the face reads as moving up and down the screen.
        const H = bw ? Math.max(1.0, bw.H, bw.Hw * 0.8) : 1.5;
        const dd = bw ? bw.d : 0, wf = bw ? Math.max(1.5, bw.wf) : 3;
        const crest = sp.clone().addScaledVector(n, -dd); crest.y = 0;
        // distance from the crest: close enough that the wave fills a third of the frame,
        // backing off when the rider drops toward the flats
        // It sits well down the line toward the shoulder, so it looks back into the barrel:
        // early in the tube the rider shows through the mouth, deeper in the lip covers them.
        const CF = window.__camF || { back: 1.15, side: 1.4, side0: 2.0, look: 0.3 };
        const back = CF.back * Math.max(3.8 + 1.7 * H, dd + 3.5 + H);
        wantPos = crest.clone().addScaledVector(n, back).addScaledVector(tng, CF.side0 + H * CF.side).add(new V3(0, 0.55 + H * 0.45, 0));
        // look at the face, a little behind the rider so the curl is in frame
        wantLook = crest.clone().addScaledVector(n, Math.min(wf * 0.3, 1.5)).addScaledVector(tng, -1.0 - H * CF.look).add(new V3(0, H * 0.5, 0));
        // keep the rider well inside the frame vertically (drop to the flats / climb to the lip)
        wantLook.addScaledVector(n, clamp(dd - 1.5, -2, 6) * 0.5);
        k = 2.2; fov = 58;
        // lead the target by the lag of the smoothing so the rider stays framed at speed
        const vAl = surfer.vx * tng.x + surfer.vz * tng.z, cc = bw ? bw.c : 5;
        const lead = tng.clone().multiplyScalar(vAl).addScaledVector(n, cc).multiplyScalar(1 / k);
        wantPos.add(lead); wantLook.addScaledVector(lead, 1 / 1.5);
      } else if (G.cam === 'chase') {
        const v = new V3(surfer.vx, 0, surfer.vz); const dir = v.length() > 1.5 ? v.normalize() : new V3(surfer.fx, 0, surfer.fz);
        camHead.lerp(dir, Math.min(1, dt * 1.2)).normalize();
        wantPos = sp.clone().addScaledVector(camHead, -5.5).addScaledVector(n, 1.5).add(new V3(0, 2.2, 0));
        wantLook = sp.clone().addScaledVector(camHead, 4).add(new V3(0, 0.6, 0)); k = 3; fov = 62;
      } else if (G.cam === 'channel') {
        wantPos = sp.clone().addScaledVector(tng, 20).addScaledVector(n, 10).add(new V3(0, 3.0, 0)); wantPos.y = 3.0;
        wantLook = sp.clone().addScaledVector(tng, -2.5).add(new V3(0, 1.4, 0)); k = 1.5; fov = 26;
      } else if (G.cam === 'drone') {
        wantPos = sp.clone().add(new V3(0, 30, 0)).addScaledVector(n, 16); wantLook = sp.clone().addScaledVector(tng, 4); k = 2;
      } else { // beach: long lens from the shore
        wantPos = new V3(sp.x - 10, 9, 120); wantLook = sp.clone().add(new V3(0, 1, 0)); k = 3;
      }
    }
    if (Math.abs(camera.fov - fov) > 0.1) { camera.fov += (fov - camera.fov) * Math.min(1, dt * 3); camera.updateProjectionMatrix(); rend.partMat.uniforms.uScale.value = rend.H / (2 * Math.tan(camera.fov * Math.PI / 360)); }
    camPos.lerp(wantPos, Math.min(1, dt * k)); camLook.lerp(wantLook, Math.min(1, dt * k * 1.5));
    // keep the camera above the water surface
    const e = ocean.eta(camPos.x, camPos.z); if (camPos.y < e + 0.8) camPos.y = e + 0.8;
    camera.position.copy(camPos);
    if (rend.shake > 0) { rend.shake -= dt; camera.position.add(new V3((Math.random() - 0.5) * rend.shake, (Math.random() - 0.5) * rend.shake, 0)); }
    camera.lookAt(camLook);
    if (window.__camOverride) window.__camOverride(camera, surfer);
    // wave marker
    const lw = G.mode === 'lineup' ? incomingWaves()[G.sel] : (G.mode === 'waiting' ? G.wave : null);
    marker.visible = !!lw;
    if (lw) { const c = G.takeX - S.COLX0; marker.position.set(G.takeX, lw.colH[c] + 4 + Math.sin(rend.time * 3) * 0.4, lw.colZ[c]); const sc = clamp(camPos.distanceTo(marker.position) / 70, 0.4, 3); marker.scale.setScalar(sc); }
    const under = G.mode === 'wipeout' && G.wipe && G.wipe.under && G.wipe.t < 3.2;
    $('under').style.opacity = under ? 1 : 0;
  }

  // ---------------------------------------------------------------- HUD + minimap
  const mm = $('mini'), mctx = mm.getContext('2d');
  const MM = { x0: -70, x1: 110, z0: -140, z1: 170 };
  const mmBg = document.createElement('canvas');
  (function drawMini() {
    const W = mmBg.width = 180, H = mmBg.height = 310; const c = mmBg.getContext('2d'); const img = c.createImageData(W, H);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const x = MM.x0 + i * (MM.x1 - MM.x0) / W, z = MM.z1 - j * (MM.z1 - MM.z0) / H; const h = S.depth(x, z); const o = (j * W + i) * 4;
      if (h < 0) { img.data[o] = 214; img.data[o + 1] = 196; img.data[o + 2] = 140; }
      else { const t = Math.min(1, h / 12); img.data[o] = 60 + 50 * (1 - t); img.data[o + 1] = 120 + 100 * (1 - t); img.data[o + 2] = 150 + 70 * (1 - t); }
      img.data[o + 3] = 255;
    }
    c.putImageData(img, 0, 0);
  })();
  const mmX = (x) => (x - MM.x0) / (MM.x1 - MM.x0) * mm.width, mmY = (z) => (MM.z1 - z) / (MM.z1 - MM.z0) * mm.height;
  function drawMinimap() {
    mm.width = 180; mm.height = 310;
    // flip horizontally so the view matches looking out to sea? keep map: island at top
    mctx.save(); mctx.translate(mm.width, mm.height); mctx.scale(-1, -1);
    mctx.drawImage(mmBg, 0, 0);
    const list = (G.mode === 'lineup') ? incomingWaves() : [];
    for (const w of ocean.waves) {
      mctx.beginPath(); let started = false;
      for (let x = MM.x0; x <= MM.x1; x += 2) {
        const c = x - S.COLX0; if (!w.colOk[c]) { started = false; continue; }
        const X = mmX(x), Y = mmY(w.colZ[c]);
        if (!started) { mctx.moveTo(X, Y); started = true; } else mctx.lineTo(X, Y);
      }
      const sel = (list[G.sel] === w) || (G.wave === w);
      mctx.strokeStyle = sel ? '#ffd23a' : 'rgba(255,255,255,0.75)'; mctx.lineWidth = sel ? 2.5 : 1 + w.H0 * 0.6; mctx.stroke();
      for (let x = MM.x0; x <= MM.x1; x += 2) { const c = x - S.COLX0; if (w.colOk[c] && w.colAge[c] >= 0 && w.colHw[c] > 0.3) { mctx.fillStyle = '#fff'; mctx.fillRect(mmX(x) - 1.5, mmY(w.colZ[c]) - 1.5, 3, 3); } }
    }
    mctx.fillStyle = '#ff5a2a'; mctx.beginPath(); mctx.arc(mmX(surfer.x), mmY(surfer.z), 3.5, 0, 7); mctx.fill();
    if (G.mode === 'lineup') { const zb = breakZ(G.takeX, 1.3); mctx.strokeStyle = '#ffd23a'; mctx.strokeRect(mmX(G.takeX) - 3, mmY(zb) - 3, 6, 6); }
    mctx.restore();
  }
  let hudT = 0;
  function updateHUD(dt) {
    hudT += dt; if (hudT < 0.08) return; hudT = 0;
    const m = G.mode;
    $('lineupPanel').style.display = m === 'lineup' ? 'block' : 'none';
    if (m === 'lineup') {
      const list = incomingWaves().slice(0, 6);
      G.sel = Math.min(G.sel, Math.max(0, list.length - 1));
      $('waveList').innerHTML = list.length ? list.map((w, i) => { const l = waveLabel(w); return `<li class="${i === G.sel ? 'sel' : ''} ${w.isSet ? 'set' : ''}"><b>${l.ft.toFixed(0)} ft</b> <span>${l.Hb.toFixed(1)} m</span> <em>${l.set}</em> <i>${l.eta.toFixed(0)} s</i></li>`; }).join('') : '<li class="none">Flat spell… hold T to wait</li>';
      $('takeSpot').textContent = G.takeX < 16 ? 'Deep at the peak' : G.takeX < 24 ? 'Peak shoulder' : 'Down the line';
      $('setSize').textContent = G.setFt + ' ft';
    }
    const riding = m === 'ride' || m === 'popup' || m === 'paddle';
    $('ridePanel').style.display = riding ? 'block' : 'none';
    if (riding) {
      $('spd').textContent = (surfer.speed * 3.6).toFixed(0);
      $('rail').textContent = (Math.abs(surfer.lean) * 57.3).toFixed(0) + '°';
      $('gl').textContent = (surfer.gn / 9.81).toFixed(1) + 'g';
      $('rt').textContent = G.ride ? G.ride.t.toFixed(1) + 's' : '0.0s';
      $('balBar').style.width = clamp(surfer.bal * 100, 0, 100) + '%';
      $('balBar').style.background = surfer.bal > 0.6 ? '#ff4a2a' : surfer.bal > 0.3 ? '#ffb02a' : '#5fe08a';
      $('tube').style.opacity = G.inTube && m === 'ride' ? 1 : 0;
      const prompt = m === 'paddle' ? (G.caught ? (G.assist ? 'Popping up…' : 'POP UP!  [Space]') : 'Paddling… ←/→ angle the takeoff · ↑ paddle hard') : '';
      $('prompt').textContent = prompt; $('prompt').className = G.caught ? 'hot' : '';
    } else { $('prompt').textContent = ''; $('tube').style.opacity = 0; }
    // popups
    const pop = G.popups.filter(p => p.t < 1.8);
    $('popups').innerHTML = pop.map(p => `<div style="opacity:${1 - Math.max(0, p.t - 1.2) / 0.6};transform:translateY(${-p.t * 22}px)">${p.text}</div>`).join('');
    // message
    $('msg').textContent = G.msgT > 0 ? G.msg : ''; $('msg').style.opacity = G.msgT > 0 ? 1 : 0;
    // summary
    $('summary').classList.toggle('show', m === 'summary');
    if (m === 'summary' && G.summary && !G.summary.shown) {
      const r = G.summary; r.shown = true;
      const best = r.turns.slice().sort((a, b) => b.score - a.score)[0];
      $('sumTitle').textContent = r.result; $('sumTitle').className = r.good ? 'good' : 'bad';
      $('sumBody').innerHTML = `
        <div><span>Wave</span><b>${r.label.ft.toFixed(0)} ft · ${r.label.set}</b></div>
        <div><span>Ride time</span><b>${r.t.toFixed(1)} s</b></div>
        <div><span>Distance</span><b>${r.dist.toFixed(0)} m</b></div>
        <div><span>Top speed</span><b>${(r.maxSpeed * 3.6).toFixed(0)} km/h</b></div>
        <div><span>Turns</span><b>${r.turns.length}</b></div>
        <div><span>Best turn</span><b>${best ? `${best.type} ${best.ang.toFixed(0)}° @ ${(best.v * 3.6).toFixed(0)} km/h` : '—'}</b></div>
        <div><span>Barrel time</span><b>${r.tube.toFixed(1)} s</b></div>
        <div class="score"><span>Score</span><b>${r.score}</b></div>`;
    }
    $('stats').textContent = G.rides ? `Rides ${G.rides} · best ${G.best ? G.best.score : 0}` : '';
  }

  // ---------------------------------------------------------------- main loop
  let last = performance.now(), fpsAcc = 0, fpsN = 0;
  window.__perf = {};
  function frame(now) {
    let dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (G.paused) { requestAnimationFrame(frame); return; }
    const fast = (keys['t'] && (G.mode === 'lineup' || G.mode === 'title')) ? 4 : 1;
    const t0 = performance.now();
    for (let i = 0; i < fast; i++) {
      ocean.step(dt);
    }
    ocean.resampleAll();
    const t1 = performance.now();
    updateGame(dt);
    updateAvatar(dt);
    sprayFromRail(dt);
    updateCamera(dt);
    G.msgT -= dt; G.popups.forEach(p => p.t += dt);
    const t2 = performance.now();
    rend.render(dt);
    const t3 = performance.now();
    drawMinimap(); updateHUD(dt);
    // audio: roar from whitewater near the camera
    let roar = 0; for (const w of ocean.waves) for (let x = -20; x < 70; x += 6) { const c = x - S.COLX0; if (w.colAge[c] >= 0) { const d = Math.hypot(x - camera.position.x, w.colZ[c] - camera.position.z); roar += w.colHw[c] * w.colHw[c] / (20 + d * d * 0.05); } }
    Audio_.update(clamp(roar * 0.6, 0, 1), surfer.state === 'ride' ? surfer.spray : 0);
    fpsAcc += dt; fpsN++;
    if (fpsAcc > 1) { window.__perf = { fps: fpsN / fpsAcc, sim: t1 - t0, game: t2 - t1, render: t3 - t2 }; $('fps').textContent = Math.round(fpsN / fpsAcc) + ' fps'; fpsAcc = 0; fpsN = 0; }
    window.__frames = (window.__frames || 0) + 1;
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  window.__G = G; window.__setSetSize = setSetSize; window.__wipeout = wipeout; window.__avatar = avatar; window.__surfer = surfer; window.__ocean = ocean; window.__rend = rend; window.__goWave = goWave; window.__incoming = incomingWaves; window.__keys = keys; window.__start = start;
})();
