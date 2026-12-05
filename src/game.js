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
  const XT0 = -10, XT1 = 60;
  const breakTable = [];
  for (const H0 of [0.7, 1.9]) {
    const w = new S.Wave(H0, ocean.spawnZ); const zb = new Float32Array(XT1 - XT0 + 1).fill(NaN);
    for (let t = 0; t < 110; t += 1 / 20) {
      w.step(1 / 20);
      for (let x = XT0; x <= XT1; x++) { const c = x - S.COLX0; if (isNaN(zb[x - XT0]) && w.colAge[c] >= 0) zb[x - XT0] = w.colZ[c]; }
    }
    breakTable.push({ H0, zb });
  }
  function breakZ(x, H0) {
    const i = clamp(Math.round(x) - XT0, 0, XT1 - XT0);
    const t = clamp((H0 - 0.7) / 1.2, 0, 1);
    const a = breakTable[0].zb[i], b = breakTable[1].zb[i];
    return lerp(isNaN(a) ? b : a, isNaN(b) ? a : b, t);
  }
  // travel time along a column (for ETAs)
  const ETA_X = 20, ETA_Z0 = -700; const etaTab = [];
  { let t = 0; for (let z = ETA_Z0; z < 120; z += 1) { etaTab.push(t); t += 1 / S.celerity(ETA_X, z); } }
  const etaAt = (z) => etaTab[clamp(Math.round(z - ETA_Z0), 0, etaTab.length - 1)];

  // ---------------------------------------------------------------- avatar meshes
  function boardGeometry() {
    // 6'2" shortboard: pointed nose, squash tail, thin rails, rocker
    const L = 1.88, Wd = 0.50, pts = [];
    const N = 24;
    const outline = (u) => { // u 0 tail .. 1 nose, half-width
      const w = Math.sin(Math.PI * Math.pow(u, 0.85)) * 0.5 * Wd * (u > 0.55 ? 1 - Math.pow((u - 0.55) / 0.45, 2.2) * 0.75 : 1);
      return Math.max(u < 0.04 ? 0.15 : 0.01, w + (u < 0.06 ? 0.13 * (1 - u / 0.06) : 0));
    };
    const rocker = (u) => 0.10 * Math.pow(Math.max(0, u - 0.6) / 0.4, 2) + 0.04 * Math.pow(Math.max(0, 0.25 - u) / 0.25, 2);
    const pos = [], idx = [];
    for (let i = 0; i <= N; i++) {
      const u = i / N, z = (u - 0.5) * L, w = outline(u), y = rocker(u), th = 0.055 * Math.sin(Math.PI * clamp(u * 1.05, 0.05, 0.98));
      pos.push(-w, y + th * 0.5, z, w, y + th * 0.5, z, -w, y - th * 0.5, z, w, y - th * 0.5, z);
    }
    for (let i = 0; i < N; i++) {
      const a = i * 4, b = (i + 1) * 4;
      idx.push(a, b, a + 1, a + 1, b, b + 1); // deck
      idx.push(a + 2, a + 3, b + 2, a + 3, b + 3, b + 2); // bottom
      idx.push(a, a + 2, b, b, a + 2, b + 2); // left rail
      idx.push(a + 1, b + 1, a + 3, a + 3, b + 1, b + 3); // right rail
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    return g;
  }
  const lam = (c) => new THREE.MeshLambertMaterial({ color: c });
  const MAT = { skin: lam(0xc8875a), shorts: lam(0xe8602c), vest: lam(0x1b8fc4), hair: lam(0x2a1a10), board: lam(0xf5f1e6), stripe: lam(0xe8602c), dark: lam(0x1a2a33) };
  const avatar = new THREE.Group(); scene.add(avatar);
  const boardMesh = new THREE.Mesh(boardGeometry(), MAT.board); avatar.add(boardMesh);
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.062, 1.5), MAT.stripe); stripe.position.set(0, 0.04, 0.05); boardMesh.add(stripe);
  const fin = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.11, 0.1), MAT.dark); fin.position.set(0, -0.07, -0.82); boardMesh.add(fin);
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
    summary: null, wipe: null, ride: null, popups: [], best: null, rides: 0,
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
    const Hb = w.H0 * 1.45; const ft = Hb * 3.28;
    return { Hb, ft, set: w.isSet ? `Set wave ${w.setIdx}/${w.setN}` : 'Lull wave', eta: Math.max(0, etaAt(breakZ(G.takeX, w.H0)) - etaAt(w.colZ[G.takeX - S.COLX0])) };
  }
  function goWave(w) {
    G.wave = w;
    const zb = breakZ(G.takeX, w.H0);
    const lead = 11 + 3.5 * w.H0;
    surfer.reset(G.takeX, zb - lead); G.spot = { x: G.takeX, z: zb - lead };
    surfer.psi = 0.35; // facing the beach, angled toward the peel
    surfer.state = 'sit';
    G.mode = 'waiting'; G.ride = { t: 0, turns: [], tube: 0, maxSpeed: 0, maxG: 0, dist: 0, turnAcc: 0, turnStart: null, wave: w, label: waveLabel(w) };
    flash(`${G.ride.label.set} · ${G.ride.label.ft.toFixed(0)} ft — get ready`, 2.2);
  }
  function flash(t, dur) { G.msg = t; G.msgT = dur || 2; }

  function endRide(result, good) {
    if (!G.ride) return;
    const r = G.ride; r.result = result; r.good = good;
    const turnsScore = r.turns.reduce((s, t) => s + t.score, 0);
    r.score = Math.round(turnsScore + r.t * 8 + r.tube * 60 + (good ? 150 : 0));
    G.summary = r; G.mode = 'summary'; G.summaryT = 0; G.rides++;
    if (!G.best || r.score > G.best.score) G.best = r;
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
    if (k === 'c') { const order = ['follow', 'channel', 'drone', 'beach']; G.cam = order[(order.indexOf(G.cam) + 1) % order.length]; flash('Camera: ' + G.cam, 1); }
    if (k === 'g') { G.stance *= -1; flash(G.stance < 0 ? 'Goofy foot (frontside on this left)' : 'Regular foot (backside on this left)', 1.5); }
    if (k === 'o') { G.assist = !G.assist; flash('Auto pop-up ' + (G.assist ? 'on' : 'off'), 1.2); }
    if (k === 'p' || k === 'escape') G.paused = !G.paused;
    if (k === '[' || k === ']') { rend.px = clamp(rend.px + (k === ']' ? 1 : -1), 1, 6); rend.resize(); flash('Pixel size ' + rend.px, 1); }
    if (k === 'h') $('help').classList.toggle('show');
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
      if (k === ' ' && G.mode === 'paddle') popUp();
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
    surfer.state = 'popup'; surfer.stateT = 0; G.mode = 'popup';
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
  function steerInput() {
    let s = (keys['arrowright'] || keys['d'] ? 1 : 0) - (keys['arrowleft'] || keys['a'] ? 1 : 0);
    // Rider-relative: right arrow = lean onto the rider's right rail. When the camera
    // looks back at the rider, flip so the board turns toward the side pressed on screen.
    if ((G.cam === 'channel' || G.cam === 'beach') && !window.__apActive) {
      const cf = new V3(); camera.getWorldDirection(cf);
      if (cf.x * surfer.fx + cf.z * surfer.fz < -0.2) s = -s;
    }
    return s;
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
      if (mode === 'summary') G.summaryT += dt;
      return;
    }
    if (mode === 'wipeout') { updateWipeout(dt); return; }
    const r = G.ride;
    for (let i = 0; i < sub; i++) {
      const input = { steer: steerInput(), weight: (keys['arrowup'] || keys['w'] ? 1 : 0) - (keys['arrowdown'] || keys['s'] ? 1 : 0) };
      if (surfer.state === 'paddle') {
        surfer.paddling = true;
        const SP = S.SP; SP.paddle = (keys['arrowup'] || keys['w']) ? 1.9 : 1.55;
      }
      surfer.step(h, ocean, input);
    }
    const inf = surfer.info, bw = inf.wave;
    if (surfer.state === 'paddle') {
      // catch detection: board moving with the wave on its front face
      if (bw) {
        const vn = surfer.vx * bw.dx + surfer.vz * bw.dz;
        const caught = bw.d > -0.8 && bw.d < bw.wf + 0.5 && vn > 0.7 * bw.c && surfer.slope > 0.12;
        if (caught) { G.caught = true; G.catchT += dt; } else if (G.caught) G.catchT += dt;
        if (G.caught && G.assist && G.catchT > 0.2) popUp();
        if (G.caught && !G.assist && G.catchT > 1.6) wipeout('Too late on the pop-up — pearled');
        if (bw.age >= 0 && bw.d > -1 && bw.d < bw.wf + 1 && bw.Hw > 0.6) wipeout('Caught inside by the whitewater');
        if (bw.d < -0.4 * bw.wb && surfer.stateT > 2) { flash('Missed it — the wave rolled under you', 2); setTimeout(() => { if (G.mode === 'paddle') toLineup(); }, 1200); G.mode = 'missed'; }
      } else if (surfer.stateT > 12) toLineup();
    }
    if (surfer.state === 'popup') {
      const sa = surfer.slope * (surfer.gx * -surfer.fx + surfer.gz * -surfer.fz) / Math.max(0.01, surfer.slope);
      if (surfer.slope > 1.3 && sa > 0.8) wipeout('Pearled on a late drop');
    }
    if (surfer.state === 'ride' && bw) {
      r.t += dt; r.maxSpeed = Math.max(r.maxSpeed, surfer.speed); r.maxG = Math.max(r.maxG, surfer.gn / 9.81); r.dist += surfer.speed * dt;
      const u = bw.d / bw.wf;
      const p = S.profileParams(bw.H, bw.wave.colL[bw.col], bw.r, bw.age, bw.Hw);
      const tImp = Math.sqrt(2 * 0.9 * Math.max(0.3, bw.wave.colHb[bw.col]) / 9.81) * 1.05;
      if (bw.age >= 0) {
        if (bw.age < 0.35 && u < 0.25 && bw.d > -0.6) wipeout('Went over the falls');
        else if (bw.age < tImp && u > 0.15 && bw.d < bw.wf + 0.8) { r.tube += dt; G.inTube = true; }
        else if (bw.age >= tImp && bw.d > -1.2 && bw.d < p.wf + 1.0) {
          if (bw.Hw > 0.9) wipeout(G.inTube ? 'Closed out in the barrel' : 'Swallowed by the whitewater');
          else { // small foam: survivable, but it shoves and destabilises
            surfer.vx += bw.dx * 2.5 * dt; surfer.vz += bw.dz * 2.5 * dt; surfer.bal += dt * 0.5;
          }
        }
      } else G.inTube = false;
      if (surfer.bal > 1) wipeout(Math.abs(surfer.lean) > Math.abs(surfer.leanReq) ? 'Buried the rail — too much lean for your speed' : 'Lost your balance');
      if (surfer.skid > 3.2) wipeout('Spun out — fins let go');
      const atChannel = surfer.x > 36;
      if (bw.d < -0.3 * bw.wb) { if (r.t < 1.5) wipeout('Fell off the back'); else if (atChannel) endRide('Kicked out into the channel', true); else endRide('Pulled out over the back', false); }
      if (atChannel && r.t > 3 && G.mode === 'ride') { flash('Made the channel!', 1.5); }
      if (surfer.x > 41 && r.t > 3 && G.mode === 'ride') endRide('Rode it all the way to the channel', true);
      const dep = S.depth(surfer.x, surfer.z);
      const sAlong = (surfer.x - S.REEF.peakX) * Math.cos(65 * Math.PI / 180) + (surfer.z - S.REEF.peakZ) * Math.sin(65 * Math.PI / 180);
      if (r.t > 3 && sAlong > S.REEF.endS - 2 && dep > 3.6 && bw.age < 0) endRide('Kicked out in the channel', true);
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
    if (W.t > 3.4) { const r = G.ride; if (r) { r.result = W.reason; endRide(W.reason, false); } else toLineup(); }
  }

  // ---------------------------------------------------------------- avatar pose
  const P = {}; ['hip', 'hipF', 'hipB', 'kneeF', 'kneeB', 'ankF', 'ankB', 'toeF', 'toeB', 'chest', 'neck', 'headC', 'shF', 'shB', 'elF', 'elB', 'haF', 'haB'].forEach(k => P[k] = new V3());
  const PP = {}; Object.keys(P).forEach(k => PP[k] = new V3()); // prone pose (for pop-up blend)
  let animT = 0;
  const boardM = new THREE.Matrix4();
  function poseStanding(out, comp, leanX, fwd, armSwing, flail) {
    const s = G.stance; // +1 faces +X (regular toeside right)
    const zF = 0.32, zB = -0.40;
    out.ankF.set(0, 0.10, zF); out.ankB.set(0, 0.10, zB);
    out.toeF.set(s * 0.13, 0.08, zF + 0.05); out.toeB.set(s * 0.13, 0.08, zB - 0.02);
    const hipY = 0.97 - comp * 0.42;
    out.hip.set(s * (0.05 + comp * 0.10) + leanX * 0.22, hipY, (zF + zB) / 2 + fwd * 0.13);
    out.hipF.copy(out.hip).add(_a.set(0, 0, 0.12)); out.hipB.copy(out.hip).add(_a.set(0, 0, -0.12));
    const kneeHint = new V3(s * 1, 0.1, 0.25);
    ik(out.hipF, out.ankF, 0.46, 0.46, kneeHint, out.kneeF);
    ik(out.hipB, out.ankB, 0.46, 0.46, new V3(s * 1, 0.1, -0.15), out.kneeB);
    // torso: bends forward toward the facing side with compression, leans with the rail
    const bend = 0.25 + comp * 0.75;
    const tl = 0.56;
    out.chest.copy(out.hip).add(_a.set(s * Math.sin(bend) * tl + leanX * 0.25, Math.cos(bend) * tl, fwd * 0.12 + 0.03));
    const tw = 0.35; // shoulders open slightly toward the nose
    out.shF.copy(out.chest).add(_a.set(-s * Math.sin(tw) * 0.19 * 0.3, -0.02, Math.cos(tw) * 0.19));
    out.shB.copy(out.chest).add(_a.set(s * Math.sin(tw) * 0.19 * 0.3, -0.02, -Math.cos(tw) * 0.19));
    out.neck.copy(out.chest).add(_a.set(s * 0.04, 0.07, 0.02));
    out.headC.copy(out.neck).add(_a.set(s * 0.05, 0.16, 0.06));
    // arms: lead arm forward toward the line, trail arm out back; swing with the turn
    const fl = flail;
    out.haF.copy(out.shF).add(_a.set(s * (0.28 + armSwing * 0.25) + fl * Math.sin(animT * 13) * 0.3, -0.20 + comp * 0.1 + fl * Math.cos(animT * 11) * 0.3, 0.42 - Math.abs(armSwing) * 0.1));
    out.haB.copy(out.shB).add(_a.set(s * (0.10 - armSwing * 0.35) + fl * Math.cos(animT * 12) * 0.3, -0.30 - Math.max(0, -armSwing * s) * 0.25 + fl * Math.sin(animT * 9) * 0.3, -0.36));
    ik(out.shF, out.haF, 0.29, 0.28, new V3(0, -1, 0.3), out.elF);
    ik(out.shB, out.haB, 0.29, 0.28, new V3(0, -1, -0.3), out.elB);
  }
  function poseProne(out, stroke, paddling) {
    out.hip.set(0, 0.17, -0.42); out.hipF.set(0.1, 0.16, -0.42); out.hipB.set(-0.1, 0.16, -0.42);
    out.kneeF.set(0.12, 0.13, -0.85); out.kneeB.set(-0.12, 0.13, -0.85);
    out.ankF.set(0.13, 0.22, -1.25 + Math.sin(stroke * 2) * 0.03); out.ankB.set(-0.13, 0.22, -1.25 - Math.sin(stroke * 2) * 0.03);
    out.toeF.copy(out.ankF).add(_a.set(0, 0.05, -0.12)); out.toeB.copy(out.ankB).add(_a.set(0, 0.05, -0.12));
    out.chest.set(0, 0.26, 0.12); out.neck.set(0, 0.31, 0.2); out.headC.set(0, 0.40, 0.34);
    out.shF.set(0.2, 0.25, 0.1); out.shB.set(-0.2, 0.25, 0.1);
    const arm = (sh, ph, side, el, ha) => {
      if (paddling) {
        const a = ph % (Math.PI * 2);
        // recovery over the top, catch forward, pull under the board edge
        ha.set(side * (0.30 + 0.05 * Math.cos(a)), 0.25 + 0.42 * Math.sin(a) - (Math.sin(a) < 0 ? 0.25 * -Math.sin(a) : 0), 0.1 + 0.55 * Math.cos(a));
      } else ha.set(side * 0.32, -0.15, 0.25);
      ik(sh, ha, 0.29, 0.28, new V3(side, 0.5, -0.5), el);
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
  function updateAvatar(dt) {
    animT += dt;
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
      body.matrix.copy(rm.multiply(new THREE.Matrix4().makeTranslation(0, -0.6, 0)));
      body.visible = W.t < 2.6;
      poseStanding(P, 0.4, 0, 0, 0, 1);
      applyPose(P);
      return;
    }
    avatar.matrixAutoUpdate = false; avatar.matrix.copy(boardM);
    body.matrixAutoUpdate = false; body.matrix.copy(boardM);
    // compression from g-load, arm swing from yaw
    const gl = surfer.gn / 9.81;
    const crouch = (keys['arrowdown'] || keys['s']) ? 0.2 : (keys['arrowup'] || keys['w']) ? -0.05 : 0;
    smoothComp += (clamp(0.28 + (gl - 1) * 0.55 + Math.abs(surfer.lean) * 0.35 + crouch + (G.inTube ? 0.3 : 0), 0.08, 0.92) - smoothComp) * Math.min(1, dt * 7);
    smoothSwing += (clamp(surfer.yawRate * 0.45, -1, 1) - smoothSwing) * Math.min(1, dt * 5);
    const flail = clamp((surfer.bal - 0.35) * 1.2, 0, 1);
    const st = surfer.state;
    if (st === 'sit') poseSit(P, animT);
    else if (st === 'paddle') poseProne(P, animT * (keys['arrowup'] ? 7.5 : 6), surfer.paddling);
    else if (st === 'popup') {
      poseProne(PP, animT * 6, false);
      poseStanding(tmpPose, 0.85, 0, 0.3, 0, 0);
      const k = sstep(0, 1, surfer.stateT / 0.42);
      for (const n in P) P[n].lerpVectors(PP[n], tmpPose[n], k);
    } else {
      // leanX: extra body lean relative to the board (into the turn)
      const extra = clamp(surfer.leanReq - surfer.lean, -0.4, 0.4);
      poseStanding(P, smoothComp, Math.sin(extra) * G.stance, (surfer.weight || 0), smoothSwing * -G.stance, flail);
    }
    applyPose(P);
    body.visible = true;
  }
  function applyPose(P) {
    placeLimb(L_.shinF, P.ankF, P.kneeF, 0.10, 0.11); placeLimb(L_.shinB, P.ankB, P.kneeB, 0.10, 0.11);
    placeLimb(L_.thighF, P.kneeF, P.hipF, 0.14, 0.15); placeLimb(L_.thighB, P.kneeB, P.hipB, 0.14, 0.15);
    placeLimb(L_.footF, P.ankF, P.toeF, 0.08, 0.06); placeLimb(L_.footB, P.ankB, P.toeB, 0.08, 0.06);
    placeLimb(L_.pelvis, P.hipB, P.hipF, 0.30, 0.20);
    placeLimb(L_.torso, P.hip, P.chest, 0.24, 0.36);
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
    const n = Math.min(40, amt * 60 * dt * 30);
    const rx = -surfer.fz * Math.sign(surfer.lean), rz = surfer.fx * Math.sign(surfer.lean); // outside of the turn
    for (let i = 0; i < n; i++) {
      const back = -0.5 - Math.random() * 0.4;
      const v = surfer.speed * (0.5 + Math.random() * 0.5);
      rend.spawn(surfer.x + surfer.fx * back - rx * 0.2, surfer.y + 0.1, surfer.z + surfer.fz * back - rz * 0.2,
        -rx * v * 0.9 + surfer.vx * 0.3 + (Math.random() - 0.5), 1.5 + Math.random() * 3 * Math.min(1.5, amt), -rz * v * 0.9 + surfer.vz * 0.3 + (Math.random() - 0.5),
        0.18 + Math.random() * 0.25, 0.5 + Math.random() * 0.5, 0.5, 2, 1.0, 0.8);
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
      const w = G.wave; const c = Math.round(surfer.x) - S.COLX0;
      wantPos = sp.clone().add(new V3(-5, 3.2, 9)); wantLook = new V3(surfer.x + 2, 1.2, w ? Math.min(surfer.z - 4, w.colZ[c] + 2) : surfer.z - 20); k = 2.5;
      if (G.mode === 'paddle' && G.cam !== 'follow') { wantPos = null; }
    }
    if (!wantPos) {
      // riding (or paddling with a ride camera)
      const v = new V3(surfer.vx, 0, surfer.vz);
      const sp2 = v.length();
      const dir = sp2 > 1.5 ? v.normalize() : new V3(surfer.fx, 0, surfer.fz);
      // follow camera heading: blend of travel direction and down-the-line
      const target = dir.clone().multiplyScalar(0.55).add(tng.clone().multiplyScalar(0.45)).normalize();
      camHead.lerp(target, Math.min(1, dt * 1.6)).normalize();
      if (G.cam === 'follow') {
        // water-photographer view: in front of the face, a little behind, never inside the whitewater
        wantPos = sp.clone().addScaledVector(camHead, -4.5).addScaledVector(n, 7.5).add(new V3(0, 2.6, 0));
        wantLook = sp.clone().addScaledVector(camHead, 3.5).addScaledVector(n, -1).add(new V3(0, 0.9, 0)); k = 3.5; fov = 60;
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
      const prompt = m === 'paddle' ? (G.caught ? (G.assist ? 'Popping up…' : 'POP UP!  [Space]') : 'Paddling… ↑ paddle harder · ←/→ angle') : '';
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
  window.__G = G; window.__surfer = surfer; window.__ocean = ocean; window.__rend = rend; window.__goWave = goWave; window.__incoming = incomingWaves; window.__keys = keys; window.__start = start;
})();
