// ============================================================================
//  SURF PHYSICS CORE
//  Wave model: linear-dispersion ray tracing (refraction + shoaling via energy
//  flux conservation along wave crests), depth-limited breaking with a
//  breaker index, Iribarren-number breaker type, bore decay over the reef.
//  Surfer model: planing board on a moving heightfield with gravity, orbital
//  water velocity, rail grip, carve radius, rider balance and inertia.
//  Coordinates: x alongshore (m), z cross-shore (+ toward the island), y up.
// ============================================================================
(function (root) {
  'use strict';
  const g = 9.81;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  // ---------------------------------------------------------------- dispersion
  // omega^2 = g k tanh(k h).  Tabulate phase speed c and group speed cg vs depth.
  const T_SWELL = 13;
  const DH = 0.05, NH = 1600; // 0..80 m
  const cTab = new Float32Array(NH), cgTab = new Float32Array(NH);
  (function build() {
    const w = 2 * Math.PI / T_SWELL;
    for (let i = 0; i < NH; i++) {
      const h = Math.max(0.1, i * DH);
      let k = Math.max(w * w / g, w / Math.sqrt(g * h));
      for (let it = 0; it < 40; it++) {
        const t = Math.tanh(k * h);
        const f = g * k * t - w * w;
        const df = g * t + g * k * h * (1 - t * t);
        k -= f / df;
      }
      const c = w / k;
      const kh2 = 2 * k * h;
      const n = kh2 > 30 ? 0.5 : 0.5 * (1 + kh2 / Math.sinh(kh2));
      cTab[i] = c; cgTab[i] = c * n;
    }
  })();
  function cOf(h) { const f = clamp(h, 0.1, 79.9) / DH; const i = f | 0; const t = f - i; return cTab[i] + (cTab[i + 1] - cTab[i]) * t; }
  function cgOf(h) { const f = clamp(h, 0.1, 79.9) / DH; const i = f | 0; const t = f - i; return cgTab[i] + (cgTab[i + 1] - cgTab[i]) * t; }
  const C_DEEP = cOf(79), L0 = g * T_SWELL * T_SWELL / (2 * Math.PI);

  // ---------------------------------------------------------------- bathymetry
  // A left-hand reef pass.  Deep shelf water runs right up to the reef, whose outer wall
  // rises steeply (like a real coral reef), so a wave feels the bottom only in the last
  // few tens of metres and breaks along the reef's own outline: first at the peak (the
  // reef's outer tip at x~0, z~-40), then peeling down the reef edge, which runs ~55 deg
  // back from the swell crest toward the island, until it ends at a deep channel.
  // Bigger waves break further out on the wall but follow the same line, so they peel
  // instead of closing out (the old flat 6 m platform closed out every set wave >~5 m).
  const REEF = {
    peakX: 0, peakZ: -40,
    edgeAngle: 60,    // reef edge right of the peak, degrees from the swell crest (peel ~0.8c)
    endS: 100,        // along-edge length of the reef before it drops into the channel
    platform: 0,      // (old) flat platform depth in front of the reef; 0 = none
    platZ: -110,
    shelf: 14,        // island shelf depth
    hr: 1.5, slope: 0.1, chan: 6.0,
    wallA: 0.16, wallB: 0.005, // fore-reef wall: depth = hr + wallA d + wallB d^2 (d = metres off the reef)
  };
  if (root.REEF_OVR) Object.assign(REEF, root.REEF_OVR);
  const EA = REEF.edgeAngle * Math.PI / 180;
  const EDGE_TX = Math.cos(EA), EDGE_TZ = Math.sin(EA); // unit vector along the reef edge
  const REEF_END = [REEF.peakX + EDGE_TX * REEF.endS, REEF.peakZ + EDGE_TZ * REEF.endS];
  // reef flat polygon (inside = reef). Ocean-facing edge runs left arm -> peak -> end.
  const REEF_POLY = [
    [-110, 175], [-80, 70], [-52, 22], [-32, -10], [-16, -31], [-6, -38.5], [REEF.peakX, REEF.peakZ],
    [REEF.peakX + EDGE_TX * 6, REEF.peakZ + EDGE_TZ * 6 - 0.6],
    [REEF_END[0], REEF_END[1]], [REEF_END[0] - 6, REEF_END[1] + 30], [REEF_END[0] - 12, 175],
  ];
  function polySD(x, z, P) { // signed distance, + inside
    let d = 1e9, inside = false;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
      const ax = P[j][0], az = P[j][1], bx = P[i][0], bz = P[i][1];
      const ex = bx - ax, ez = bz - az, wx = x - ax, wz = z - az;
      const t = clamp((wx * ex + wz * ez) / (ex * ex + ez * ez), 0, 1);
      const dx = wx - ex * t, dz = wz - ez * t; d = Math.min(d, dx * dx + dz * dz);
      if ((az > z) !== (bz > z) && x < ax + (z - az) / (bz - az) * ex) inside = !inside;
    }
    return inside ? Math.sqrt(d) : -Math.sqrt(d);
  }
  function reefEdgeZ(x) { return x < 0 ? REEF.peakZ + 0.07 * x * x : REEF.peakZ + x * EDGE_TZ / EDGE_TX; }
  function beachZ(x) { return 150 + 10 * Math.sin(x / 47) + 6 * Math.sin(x / 13 + 1) + 0.004 * (x + 10) * (x + 10); }
  function noise2(x, z) { // cheap smooth value noise for coral heads
    return Math.sin(x * 0.37 + Math.sin(z * 0.21) * 2) * Math.sin(z * 0.31 + Math.sin(x * 0.17) * 2);
  }
  function oceanBase(z) { return z > -260 ? REEF.shelf : Math.min(45, REEF.shelf + (-260 - z) * 0.08); }
  function depthRaw(x, z) {
    let h = oceanBase(z);
    // reef platform: offshore edge parallel to the swell, so it shoals without bending
    if (REEF.platform > 0) h = lerp(REEF.platform, h, sstep(0, 28, REEF.platZ - z));
    const u = polySD(x, z, REEF_POLY);
    // channel: deep water beside the inner reef, beyond the reef's end
    const sAlong = (x - REEF.peakX) * EDGE_TX + (z - REEF.peakZ) * EDGE_TZ;
    const chan = sstep(-28, -60, u) * sstep(-60, -10, z) * sstep(REEF.endS * 0.5, REEF.endS, sAlong + 20);
    h = lerp(h, Math.max(h, REEF.chan), chan);
    if (u < 0) {
      const d = -u;
      h = Math.min(h, REEF.wallA > 0 ? REEF.hr + REEF.wallA * d + REEF.wallB * d * d : REEF.hr + REEF.slope * d);
    } else {
      const flat = REEF.hr - 0.3 * sstep(5, 30, u) + 0.25 * noise2(x, z);
      h = lerp(flat, 3.0, sstep(60, 85, u));
    }
    // island shore
    const zb = beachZ(x);
    const dz = zb - z;
    if (dz < 40) h = Math.min(h, dz * 0.075 - (dz < 0 ? -dz * 0.04 : 0));
    return h;
  }

  // gridded depth + celerity with gradients
  const GX0 = -260, GX1 = 360, GZ0 = -700, GZ1 = 240, GD = 1;
  const GW = ((GX1 - GX0) / GD) | 0, GH = ((GZ1 - GZ0) / GD) | 0;
  const depthGrid = new Float32Array(GW * GH);
  const cGrid = new Float32Array(GW * GH);
  const rawGrid = new Float32Array(GW * GH);
  for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) rawGrid[j * GW + i] = depthRaw(GX0 + i * GD, GZ0 + j * GD);
  // Swell size vs reef: with the reef as drawn, sets above ~20 ft would break on the flat
  // offshore shelf all at once (a close-out).  Real big-wave reefs are bigger reefs, so for
  // big swells the water depth over the whole reef scales with the swell (Froude scaling:
  // every wave breaks in the same places and peels the same way, just bigger and faster).
  let depthScale = 1;
  function setDepthScale(sc) {
    depthScale = sc;
    for (let k = 0; k < rawGrid.length; k++) {
      const h0 = rawGrid[k], h = h0 > 0 ? Math.min(79, h0 * sc) : h0;
      depthGrid[k] = h; cGrid[k] = cOf(Math.max(h, 0.1));
    }
  }
  setDepthScale(1);
  function sampleGrid(G, x, z) {
    let fx = (x - GX0) / GD, fz = (z - GZ0) / GD;
    fx = clamp(fx, 0, GW - 1.001); fz = clamp(fz, 0, GH - 1.001);
    const i = fx | 0, j = fz | 0, tx = fx - i, tz = fz - j;
    const a = G[j * GW + i], b = G[j * GW + i + 1], c = G[(j + 1) * GW + i], d = G[(j + 1) * GW + i + 1];
    return (a + (b - a) * tx) * (1 - tz) + (c + (d - c) * tx) * tz;
  }
  const depth = (x, z) => sampleGrid(depthGrid, x, z);
  const celerity = (x, z) => sampleGrid(cGrid, x, z);

  // ---------------------------------------------------------------- waves
  // Each wave is a crest line z_c(x) on 1 m alongshore columns.
  //  * Kinematics: eikonal front  dz_c/dt = c(x,z_c) * sqrt(1 + z_x^2)
  //    solved with a Godunov upwind scheme.  This is Huygens' principle, so
  //    refraction (Snell) emerges and caustics merge instead of blowing up.
  //  * Energy: flux between neighbouring rays is conserved.  Rays slide along
  //    the crest at c*n_x, so the flux density Q = E*cg*sqrt(1+z_x^2) obeys
  //    dQ/dt + d(Q c n_x)/dx = -dissipation.  H = sqrt(Q/(cg*sqrt(1+z_x^2))).
  //    This gives shoaling + refraction (focusing / spreading) in one equation.
  //  * Breaking: depth-limited, H > gamma*h, gamma rises on steep slopes.
  //    Iribarren number at the break picks plunging vs spilling.
  //  * Broken bore decays toward 0.5*h over the reef, and dies in deep water.
  const COLX0 = -240, NCOL = 581, CDX = 1;
  let waveId = 0;
  const AMP = root.AMP_OVR !== undefined ? root.AMP_OVR : 0.8;
  const AMP_U = root.AMP_U_OVR !== undefined ? root.AMP_U_OVR : 1.0;
  const DIFF_K = root.DIFF_K_OVR !== undefined ? root.DIFF_K_OVR : 0.5;
  const DIFF_R = root.DIFF_R_OVR !== undefined ? root.DIFF_R_OVR : 12;
  function boxAlong(src, dst, R, n) { // running mean over +-R columns, clamped at the ends
    let sum = 0, cnt = 0;
    for (let k = 0; k <= R && k < n; k++) { sum += src[k]; cnt++; }
    for (let i = 0; i < n; i++) {
      dst[i] = sum / cnt;
      const add = i + R + 1, rem = i - R;
      if (add < n) { sum += src[add]; cnt++; }
      if (rem >= 0) { sum -= src[rem]; cnt--; }
    }
  }
  function gammaBreak(slope) { return clamp(0.78 + 1.2 * slope, 0.78, 1.0); }

  class Wave {
    constructor(H0, z0) {
      this.id = ++waveId;
      this.H0 = H0;
      const n = NCOL;
      this.colZ = new Float32Array(n); this.colQ = new Float32Array(n);
      this.colH = new Float32Array(n); this.colHw = new Float32Array(n); this.colTi = new Float32Array(n).fill(0.9);
      this.colAge = new Float32Array(n).fill(-1); this.colXi = new Float32Array(n);
      this.colDiss = new Float32Array(n); this.colHb = new Float32Array(n);
      this.colDx = new Float32Array(n); this.colDz = new Float32Array(n).fill(1);
      this.colOk = new Uint8Array(n).fill(1);
      this.colH_d = new Float32Array(n); this.colL = new Float32Array(n); this.colC = new Float32Array(n); this.colCe = new Float32Array(n);
      this.colR = new Float32Array(n); this.colSE = new Float32Array(n);
      this.zx = new Float32Array(n); this.znew = new Float32Array(n); this.flux = new Float32Array(n + 1);
      this.breakT = new Float32Array(n).fill(-1);
      const cg0 = cgOf(depth(0, z0));
      for (let i = 0; i < n; i++) {
        const x = COLX0 + i * CDX;
        this.colZ[i] = z0;
        // slight alongshore variation (short-crestedness)
        const H = H0 * (1 + 0.05 * Math.sin(x * 0.021 + H0 * 7) + 0.03 * Math.sin(x * 0.057 + H0));
        this.colQ[i] = H * H * cg0;
        this.colH[i] = H;
      }
      this.dead = false; this.t = 0; this.minZ = z0;
    }
    step(dt) {
      const n = NCOL, Z = this.colZ, Q = this.colQ, zx = this.zx, zn = this.znew;
      this.t += dt;
      // 1) eikonal front, Godunov upwind
      // A swell ~140 m long can't follow depth changes much shorter than its own length
      // (rays are only valid when the bottom changes slowly): it feels the reef wall averaged
      // along its crest, which keeps the crest line close to straight instead of bending
      // around every corner of the reef.  So the speed that moves the crest is partly the
      // local speed and partly the speed averaged along ~DIFF_R metres of crest.
      const cl = this._cl || (this._cl = new Float32Array(n)), cs = this._cs || (this._cs = new Float32Array(n));
      for (let i = 0; i < n; i++) cl[i] = celerity(COLX0 + i * CDX, Z[i]);
      if (DIFF_K > 0) {
        const R = DIFF_R, tmp = this._ct || (this._ct = new Float32Array(n));
        boxAlong(cl, tmp, R, n); boxAlong(tmp, cs, R, n);
      }
      for (let i = 0; i < n; i++) {
        const x = COLX0 + i * CDX, z = Z[i];
        const dm = i > 0 ? (z - Z[i - 1]) / CDX : 0;
        const dp = i < n - 1 ? (Z[i + 1] - z) / CDX : 0;
        const a = Math.min(dm, 0), b = Math.max(dp, 0);
        const p2 = Math.max(a * a, b * b);
        let c = DIFF_K > 0 ? cl[i] + DIFF_K * (cs[i] - cl[i]) : cl[i];
        // amplitude dispersion: a steep shoaling wave runs faster than linear theory,
        // c ~ sqrt(g (h + H)), and a broken bore faster still (like a hydraulic jump,
        // c ~ sqrt(g h (1 + a)(2 + a) / 2), a = H / h).  This is what keeps a real crest
        // fairly straight as it stands up on a reef: the part already feeling the reef is
        // slowed less than linear theory says, so it refracts less (with linear speeds the
        // crest swung ~30 deg round the reef and the whitewater made a kink behind the peak).
        const Hc = this.colH[i];
        if ((AMP > 0 || AMP_U > 0) && Hc > 0.05) {
          const h = depth(x, z);
          if (h > 0.15) {
            const sh = clamp(1.5 - 10 * h / (c * T_SWELL), 0, 1);
            if (sh > 0) {
              const age = this.colAge[i];
              // open face: grows in as the wave stands up (H/h 0.3 -> 0.8), so swells in deep
              // water keep their linear speed
              const ar = age >= 0 ? Math.min(this.colHb[i] / Math.max(h, 0.15), 1) : Math.min(Hc / h, 1);
              const fu = 1 + AMP_U * sh * sstep(0.3, 0.8, ar) * (Math.sqrt(1 + ar) - 1);
              if (age < 0) c *= fu;
              else {
                const a = Math.min(Hc / h, 1.5), fb = 1 + AMP * sh * (Math.sqrt((1 + a) * (2 + a) / 2) - 1);
                // the barrel keeps the speed the wave broke at; the whitewater behind it
                // eases into bore speed as the tube collapses
                const ph = age / (this.colTi[i] || 0.9);
                c *= lerp(fu, Math.max(fu, fb), sstep(1.0, 3.0, ph));
              }
            }
          }
        }
        this.colCe[i] = c; // the speed the crest really moves at (rider physics uses it)
        zn[i] = z + dt * c * Math.sqrt(1 + p2);
        // central slope for the normal
        zx[i] = 0.5 * (dm + dp) * (i > 0 && i < n - 1 ? 1 : 2);
      }
      // 2) energy flux advection along the crest (upwind)
      const fl = this.flux; fl[0] = 0; fl[n] = 0;
      for (let i = 0; i < n - 1; i++) {
        const xm = COLX0 + (i + 0.5) * CDX, zm = 0.5 * (Z[i] + Z[i + 1]);
        const s = (Z[i + 1] - Z[i]) / CDX;
        const nx = -s / Math.sqrt(1 + s * s);
        const v = celerity(xm, zm) * nx;
        fl[i + 1] = v > 0 ? v * Q[i] : v * Q[i + 1];
      }
      for (let i = 0; i < n; i++) Q[i] = Math.max(0, Q[i] - dt / CDX * (fl[i + 1] - fl[i]));
      // light diffusion (diffraction-like smoothing of energy)
      const AG = this.colAge;
      let prev = Q[0];
      for (let i = 1; i < n - 1; i++) {
        const q = Q[i];
        if ((AG[i - 1] < 0) === (AG[i] < 0) && (AG[i + 1] < 0) === (AG[i] < 0)) Q[i] = q + 0.12 * (prev + Q[i + 1] - 2 * q);
        prev = q;
      }
      for (let i = 0; i < n; i++) Z[i] = zn[i];
      // 3) heights, breaking, bores
      let minZ = 1e9, alive = 0;
      for (let i = 0; i < n; i++) {
        const x = COLX0 + i * CDX, z = Z[i];
        const s = zx[i]; const ds = Math.sqrt(1 + s * s);
        this.colDx[i] = -s / ds; this.colDz[i] = 1 / ds;
        const h = depth(x, z);
        if (h < 0.15 || Q[i] <= 0) { Q[i] = 0; this.colH[i] = 0; this.colHw[i] *= (1 - dt); this.colOk[i] = this.colHw[i] > 0.05 ? 1 : 0; continue; }
        alive++; if (z < minZ) minZ = z;
        const cg = cgOf(h);
        let H = Math.sqrt(Q[i] / (cg * ds));
        let diss = 0;
        if (this.colAge[i] < 0) {
          const hx = (depth(x + 1, z) - depth(x - 1, z)) * 0.5, hz = (depth(x, z + 1) - depth(x, z - 1)) * 0.5;
          const slope = Math.max(0.005, -(hx * this.colDx[i] + hz * this.colDz[i]));
          // breaking spreads along the crest: a neighbour already breaking trips this column early
          // ...but no faster than the breaking itself can run sideways (~1.5c), so a
          // near-critical crest goes as a fast section, not all in the same instant
          const tTrip = CDX / (1.5 * cOf(h));
          const nb = (i > 0 && this.colAge[i - 1] >= tTrip) || (i < n - 1 && this.colAge[i + 1] >= tTrip);
          if (H > gammaBreak(slope) * h * (nb ? 0.88 : 1)) {
            this.colAge[i] = 0; this.colHb[i] = H; this.breakT[i] = this.t;
            this.colXi[i] = slope / Math.sqrt(H / L0); // Iribarren number at breaking
            this.colHw[i] = 0; // no whitewater until the lip lands
            this.colTi[i] = tImpOf(H, this.colXi[i]);
          }
        } else {
          this.colAge[i] += dt;
          const a = this.colAge[i], Hb = this.colHb[i], ti = this.colTi[i];
          const ph = a / ti;
          const H1 = H;
          // focusing at the peak can keep feeding a broken column; never let it outgrow its break height
          if (ph < COLL_PH && H > 1.05 * Hb) H = 1.05 * Hb;
          // while the barrel is open the wave keeps its height (the energy goes into the
          // throwing lip, not into foam); once the tube collapses the bore decays to ~0.5h
          if (ph < TUBE_PH) { const tg = Math.min(Math.max(0.5 * h, 0.9 * Hb), 1.3 * h); if (H > tg) H -= (H - tg) * Math.min(1, dt / 4.0); }
          else if (ph < COLL_PH) { const tg = Math.min(Math.max(0.5 * h, Hb * (0.9 - 0.35 * sstep(TUBE_PH, COLL_PH, ph))), 1.0 * h); if (H > tg) H -= (H - tg) * Math.min(1, dt / 2.0); }
          else { const target = 0.5 * h; if (H > target) H -= (H - target) * Math.min(1, dt / 1.4); }
          if (h > 2.6 * H) H -= H * dt / 2.5; // bore loses its footing in deep water
          diss = (H1 - H) / dt;
          Q[i] = H * H * cg * ds;
          // whitewater: the tube is hollow while it is open (the foamball inside is only
          // spray); as it collapses the falling curtain turns into a rolling foam wall
          // about as high as the wave, which then settles to ~1.3x the bore height
          const wwT = ph < TUBE_PH - 0.3 ? 0 : ph < COLL_PH ? Math.max(0.95 * H, 0.6 * Hb) : H * 1.3;
          this.colHw[i] += (wwT - this.colHw[i]) * Math.min(1, dt / (ph < COLL_PH ? 0.5 : 4.0));
          if (h > 2.6 * H) this.colHw[i] *= (1 - dt / 3);
        }
        this.colH[i] = H;
        this.colDiss[i] += (diss - this.colDiss[i]) * Math.min(1, dt * 6);
        this.colOk[i] = 1;
      }
      // broken water spreads sideways along the crest: where rays converge at the peak
      // the energy density (not the per-ray flux) is evened out, so one focused column
      // can't stand as a narrow spike above its neighbours
      {
        const k = Math.min(0.45, 2.0 * dt), e = this._qd || (this._qd = new Float32Array(n));
        const H = this.colH;
        for (let i = 0; i < n; i++) e[i] = H[i] * H[i];
        for (let i = 1; i < n - 1; i++) {
          if (this.colAge[i] < 0 || this.colAge[i - 1] < 0 || this.colAge[i + 1] < 0 || e[i - 1] <= 0 || e[i + 1] <= 0 || e[i] <= 0) continue;
          // once the tube has collapsed the whitewater bore spreads freely along itself;
          // before that only local peaks are flattened (the barrel keeps its shape)
          const bore = this.colAge[i] > TUBE_PH * this.colTi[i];
          if (!bore && e[i] <= Math.max(e[i - 1], e[i + 1])) continue;
          let en = e[i] + (bore ? Math.min(0.45, 3.0 * dt) : k) * 0.5 * (e[i - 1] + e[i + 1] - 2 * e[i]);
          // where the crest folds into a cusp (rays converging behind a reef corner) the bore
          // can't pile up into a ridge much taller than the water either side of it
          if (bore) en = Math.min(en, 1.2 * Math.max(e[i - 1], e[i + 1]));
          H[i] = Math.sqrt(en); Q[i] *= en / e[i];
        }
      }
      this.minZ = minZ;
      if (alive < 3 || minZ > 230) this.dead = true;
    }
    resample() {
      for (let c = 0; c < NCOL; c++) {
        const h = Math.max(0.2, depth(COLX0 + c, this.colZ[c]));
        const cc = cOf(h);
        // wavelength (face shape) from linear theory; speed = how fast this crest really moves
        this.colH_d[c] = h; this.colC[c] = this.colCe[c] > 0 ? this.colCe[c] : cc; this.colL[c] = cc * T_SWELL;
        this.colR[c] = clamp(this.colH[c] / (0.88 * h), 0, 1);
        const sr = sstep(0.40, 1.0, this.colR[c]), a = this.colAge[c];
        this.colSE[c] = a < 0 ? sr : lerp(sr, 1, sstep(0, 0.3, a));
      }
      // one wave, not two: how far the crest has stood up may only change gradually along
      // it (~0.06 per metre), so the shoulder next to the curl stands up steeply too and
      // the face shape flows through the break point instead of stepping at it
      const G = 0.06, se = this.colSE;
      for (let c = 1; c < NCOL; c++) if (this.colOk[c] && this.colOk[c - 1]) se[c] = Math.max(se[c], se[c - 1] - G);
      for (let c = NCOL - 2; c >= 0; c--) if (this.colOk[c] && this.colOk[c + 1]) se[c] = Math.max(se[c], se[c + 1] - G);
    }
  }

  // ---------------------------------------------------------------- profile
  // Shape of one crest along its propagation direction. d>0 = ahead (front face).
  // Hermite-power family f(u)=(1-u)^n(1+n u): round crest, smooth trough,
  // larger n = steeper, more concave upper face (pitching wave).
  // breaking timeline of one column, in units of tImp (time for the lip to fall):
  // 0 pitch .. 1 lip lands .. TUBE_PH tube still open .. COLL_PH tube has collapsed
  const TUBE_PH = 4.6, COLL_PH = 13.0; // open tube until TUBE_PH; then the barrel keeps rolling over its own whitewater (foam-filled) until COLL_PH
  function tImpOf(Hb, xi) {
    const plunge = clamp((xi - 0.2) / 0.6, 0.3, 1);
    return Math.sqrt(2 * 0.9 * Math.max(0.3, Hb) / 9.81) * (0.9 + 0.3 * plunge);
  }
  function profileParams(H, L, r, age, Hw, ti, seIn) {
    // r = H / (gamma*h): 1 at breaking.  A swell is a smooth, symmetric-ish hump.  As it
    // shoals it stands up: the back shortens and the FRONT becomes concave, steepest
    // just under the crest and curving out gently into the trough (the surfable face),
    // about two wave heights wide.  Near breaking and all the while the barrel is open
    // the face becomes oval: it curves up from the flat trough and stands near vertical
    // at the top, where the breaking-crest mesh carries it on over into the ceiling.
    const s = sstep(0.40, 1.0, r);
    const wb = 0.24 * L * (1 - 0.35 * s);
    // continuous through the break: a breaking column finishes standing up (s -> 1)
    const sEff = seIn !== undefined ? seIn : age < 0 ? s : lerp(s, 1, sstep(0, 0.3, age));
    const n = 2 + 2.0 * sEff, nb = 2 + 1.2 * sEff;
    let wf = Math.max(2.0 * H, wb * (1 - 0.8 * sEff));
    let cc = sstep(0.35, 0.9, sEff); // how concave the face is (0 = swell hump)
    let p = 2.6;
    const coll = age < 0 ? 0 : sstep(TUBE_PH - 0.4, COLL_PH, age / (ti || 0.9));
    let ov = 0.85 * sstep(0.55, 1.0, sEff) * (1 - coll);
    // a wide face: the water starts ramping up well ahead of where the lip lands (~1.8H
    // out), so the lip lands on the lower face, not on the flat in front of it
    wf = Math.max(wf, (2.0 + 0.8 * sstep(0.4, 1.0, sEff)) * H);
    if (coll > 0) {
      // the tube has gone: the face relaxes; the foam bore in front takes over
      wf = lerp(wf, 1.4 * H + 0.6, coll); p = lerp(2.6, 1.8, coll);
    }
    return { wb, wf, n, nb, cc, p, ov };
  }
  function shape(d, H, wb, wf, n, nb, cc, pc, ov) {
    if (d <= 0) { const u = -d / wb; if (u >= 1) return 0; const m = nb || 2; return H * Math.pow(1 - u, m) * (1 + m * u); }
    const u = d / wf; if (u >= 1) return 0;
    const hump = Math.pow(1 - u, n) * (1 + n * u);
    if (!cc) return H * hump;
    // concave face with a rounded crest (no kink where it meets the back)
    const e = 0.07 - 0.05 * Math.min(1, (ov || 0) / 0.85), us = Math.min(1, (Math.sqrt(u * u + e * e) - e) / (Math.sqrt(1 + e * e) - e));
    let conc = Math.pow(1 - us, pc || 2.2);
    if (ov) {
      // quarter ellipse: flat at the trough, standing up toward the top (capped short of
      // vertical so the heightfield and the rider's slope stay finite)
      const E0 = 0.02, ue = E0 + (1 - E0) * us, k = 1 - ue;
      const ell = (1 - Math.sqrt(Math.max(0, 1 - k * k))) / (1 - Math.sqrt(1 - (1 - E0) * (1 - E0)));
      conc = lerp(conc, ell, ov);
    }
    return H * (hump + (conc - hump) * cc);
  }

  // ---------------------------------------------------------------- ocean
  class Ocean {
    constructor() {
      this.waves = []; this.t = 0;
      this.spawnZ = -660;
      this.nextSpawn = 0;
      this.queue = []; // upcoming wave heights (break height targets)
      this.setCount = 0; this.inSet = false; this.H_SET = 4.5;
      this.rng = mulberry(12345);
      this.planSchedule();
    }
    planSchedule() {
      // Groups: a set of 4-7 waves then a lull of 4-8 small ones.  Each entry is
      // [offshore height, label]
      const r = this.rng;
      while (this.queue.length < 30) {
        const N = 4 + Math.floor(r() * 4);
        const big = this.H_SET * (0.85 + 0.3 * r());
        const peak = Math.floor(N * (0.35 + 0.35 * r()));
        for (let i = 0; i < N; i++) {
          const env = 0.72 + 0.28 * Math.cos(Math.min(1, Math.abs(i - peak) / (N * 0.7)) * Math.PI * 0.5);
          this.queue.push({ Hb: big * env * (0.93 + 0.14 * r()), set: true, idx: i + 1, N });
        }
        const M = 4 + Math.floor(r() * 5);
        for (let i = 0; i < M; i++) this.queue.push({ Hb: this.H_SET * (0.22 + 0.25 * r()), set: false, idx: i + 1, N: M });
      }
    }
    spawn() {
      const q = this.queue.shift(); this.planSchedule();
      const H0 = q.Hb / BREAK_GAIN; // offshore height
      const w = new Wave(H0, this.spawnZ);
      w.isSet = q.set; w.setIdx = q.idx; w.setN = q.N; w.Hb_target = q.Hb;
      this.waves.push(w);
      return w;
    }
    step(dt) {
      this.t += dt;
      this.nextSpawn -= dt;
      if (this.nextSpawn <= 0) { this.spawn(); this.nextSpawn += T_SWELL * (0.94 + 0.12 * this.rng()); }
      for (const w of this.waves) w.step(dt);
      this.waves = this.waves.filter(w => !w.dead);
    }
    resampleAll() { for (const w of this.waves) w.resample(); }
    prewarm(seconds) { const dt = 1 / 15; for (let t = 0; t < seconds; t += dt) this.step(dt); this.resampleAll(); }

    // sea surface elevation at (x,z) with extra info
    sample(x, z, out) {
      let eta = 0, foam = 0, u = 0, w_ = 0, face = 0, ww = 0, lip = 0;
      const fc = x - COLX0; const c0 = Math.floor(fc); const t = fc - c0;
      let best = null, bestD = 1e9;
      if (c0 < 0 || c0 >= NCOL - 1) { if (out) { out.eta = 0; out.ux = 0; out.uz = 0; out.wave = null; } return 0; }
      let ux = 0, uz = 0;
      for (const wv of this.waves) {
        if (!wv.colOk[c0] || !wv.colOk[c0 + 1]) continue;
        const zc = wv.colZ[c0] + (wv.colZ[c0 + 1] - wv.colZ[c0]) * t;
        const dzc = (wv.colDz[c0] + wv.colDz[c0 + 1]) * 0.5;
        const d = (z - zc) * Math.max(0.3, dzc);
        const L = wv.colL[c0];
        if (d < -0.3 * L || d > 0.3 * L) continue;
        // evaluate each neighbouring column's own profile and blend the heights, so the
        // surface is continuous across columns and through each column's break
        const H0c = wv.colH[c0], H1c = wv.colH[c0 + 1];
        const p0 = profileParams(H0c, L, wv.colR[c0], wv.colAge[c0], wv.colHw[c0], wv.colTi[c0], wv.colSE[c0]);
        const p1 = profileParams(H1c, wv.colL[c0 + 1], wv.colR[c0 + 1], wv.colAge[c0 + 1], wv.colHw[c0 + 1], wv.colTi[c0 + 1], wv.colSE[c0 + 1]);
        const e = shape(d, H0c, p0.wb, p0.wf, p0.n, p0.nb, p0.cc, p0.p, p0.ov) * (1 - t) + shape(d, H1c, p1.wb, p1.wf, p1.n, p1.nb, p1.cc, p1.p, p1.ov) * t;
        const H = H0c + (H1c - H0c) * t;
        const age = t < 0.5 ? wv.colAge[c0] : wv.colAge[c0 + 1];
        const r = wv.colR[c0] + (wv.colR[c0 + 1] - wv.colR[c0]) * t;
        const Hw = wv.colHw[c0] + (wv.colHw[c0 + 1] - wv.colHw[c0]) * t;
        const p = { wb: p0.wb + (p1.wb - p0.wb) * t, wf: p0.wf + (p1.wf - p0.wf) * t };
        eta += e;
        const h = wv.colH_d[c0];
        const uw = wv.colC[c0] * e / (h + Math.max(0, e));
        ux += uw * wv.colDx[c0]; uz += uw * wv.colDz[c0];
        if (Math.abs(d) < Math.abs(bestD)) { bestD = d; best = { wave: wv, d, H, age, wf: p.wf, wb: p.wb, Hw, r, c: wv.colC[c0], cl: wv.colL[c0] / T_SWELL, dx: wv.colDx[c0], dz: wv.colDz[c0], col: c0, h }; }
      }
      if (out) { out.eta = eta; out.ux = ux; out.uz = uz; out.wave = best; }
      return eta;
    }
    eta(x, z) { return this.sample(x, z, null); }
  }
  // empirical gain from offshore H0 to height at breaking on this reef (calibrated by test)
  let BREAK_GAIN = 1.45;
  function setBreakGain(v) { BREAK_GAIN = v; }
  function getBreakGain() { return BREAK_GAIN; }

  function mulberry(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

  // ---------------------------------------------------------------- surfer
  // Board + rider as one planing body on the moving surface.
  //  gravity along the local slope, orbital water velocity, planing drag,
  //  fin/rail lateral grip (stiff -> clean carve, saturated -> skid),
  //  carve yaw rate  w = v sin(rail)/R0, rider lean as a damped spring
  //  (inertia = heavy feel), balance = actual lean vs lean the turn needs.
  const SP = {
    R0: 3.3,          // carve radius at 90 deg rail (m): rocker + outline of a shortboard
    leanMax: 1.0,     // max rail angle (rad) ~57 deg
    leanW: 6.5,       // rider lean natural frequency (rad/s): sets the "weight"
    leanZ: 0.85,      // damping ratio
    yawTau: 0.14,     // board yaw lag (s)
    kLat: 10,         // fin lateral stiffness (1/s)
    mu: 0.95,         // grip coefficient (x normal load)
    cdQ: 0.009, cdL: 0.045, // planing drag (quadratic, linear)
    proneQ: 0.30, proneL: 0.35, paddle: 1.55, // paddling
    balTol: 0.48,     // lean error tolerated (rad)
  };
  class Surfer {
    constructor() { this.reset(0, 0); }
    reset(x, z) {
      this.x = x; this.z = z; this.y = 0; this.vx = 0; this.vz = 0; this.vy = 0;
      this.psi = 0; this.yawRate = 0; this.lean = 0; this.leanV = 0;
      this.state = 'sit'; this.stateT = 0; this.bal = 0; this.gn = g; this.skid = 0;
      this.weight = 0; this.steer = 0; this.paddling = false; this.caught = false;
      this.alat = 0; this.speed = 0; this.slope = 0; this.info = { eta: 0, ux: 0, uz: 0, wave: null };
      this.pumpT = 0; this.spray = 0; this.lastEta = 0; this.lastVy = 0; this.tube = 0; this.fallReason = '';
      this.rideT = 0; this.maxSpeed = 0; this.turns = []; this.turnAcc = null; this.leanReq = 0; this.inFoam = 0;
      this.dist = 0;
    }
    get fx() { return Math.sin(this.psi); } get fz() { return Math.cos(this.psi); }
    // input: steer -1..1 (+ = rail to rider's right of travel), weight -1 back..+1 forward
    step(dt, ocean, input) {
      this.stateT += dt;
      const inf = this.info;
      ocean.sample(this.x, this.z, inf);
      const e = 0.35;
      const gx = (ocean.eta(this.x + e, this.z) - ocean.eta(this.x - e, this.z)) / (2 * e);
      const gz = (ocean.eta(this.x, this.z + e) - ocean.eta(this.x, this.z - e)) / (2 * e);
      this.gx = gx; this.gz = gz;
      const s2 = gx * gx + gz * gz; this.slope = Math.sqrt(s2);
      // surface height + vertical load
      const y = inf.eta;
      const vy = (y - this.lastEta) / dt; const ay = (vy - this.lastVy) / dt;
      this.lastEta = y; this.lastVy = vy; this.y = y; this.vy = vy;
      const gnRaw = (g + clamp(ay, -12, 25)) / Math.sqrt(1 + s2);
      this.gn += (gnRaw - this.gn) * Math.min(1, dt * 8);
      const gn = Math.max(2, this.gn);
      // gravity along slope (horizontal projection)
      const agx = -g * gx / (1 + s2), agz = -g * gz / (1 + s2);
      let fx = this.fx, fz = this.fz; const rx = -fz, rz = fx; // right vector
      const wrx = this.vx - inf.ux, wrz = this.vz - inf.uz; // velocity relative to water
      let vf = wrx * fx + wrz * fz, vs = wrx * rx + wrz * rz;
      const st = this.state;
      let ax = agx, az = agz;
      if (st === 'sit') {
        // sitting: heavy drag to the water, drift with orbital motion
        ax += -1.2 * wrx; az += -1.2 * wrz;
        this.lean *= 0.9;
        this.psi += (input.steer || 0) * 1.2 * dt;
      } else if (st === 'paddle' || st === 'popup') {
        const thrust = st === 'paddle' && this.paddling ? SP.paddle : 0;
        // once the face tilts the board starts to plane: much less drag than flat-water paddling
        const plane = 1 - 0.65 * Math.min(1, this.slope * 2.5);
        const df = -(SP.proneQ * plane * vf * Math.abs(vf) + SP.proneL * plane * vf) + thrust;
        const dlat = -3.0 * vs;
        ax += df * fx + dlat * rx; az += df * fz + dlat * rz;
        // steer while prone (dragging a hand / shifting)
        this.psi -= (input.steer || 0) * 0.9 * dt;
        this.lean += (-(input.steer || 0) * 0.15 - this.lean) * dt * 4;
        if (st === 'popup' && this.stateT > 0.42) { this.state = 'ride'; this.stateT = 0; }
      } else if (st === 'ride') {
        // --- rider lean: damped spring toward commanded rail angle.
        // input.dir = desired heading (world x,z): the rider rolls onto the rail that
        // turns the board toward it.  input.steer is the raw rail command (legacy/autopilot).
        // weight: forward = nose down (flatter planing angle, less drag, more of gravity
        // along the board); back = weight on the tail (stall: the tail digs and bleeds speed)
        this.weightCmd = clamp(input.weight || 0, -1, 1);
        this.weight += (this.weightCmd - this.weight) * Math.min(1, dt * 4);
        const w = this.weight, wF = Math.max(0, w), wB = Math.max(0, -w);
        const drive = input.drive ? 1 : 0;
        const leanMax = SP.leanMax * (1 + 0.15 * drive);
        let leanT;
        if (input.dir) {
          const dx = input.dir.x, dz = input.dir.z;
          const err = Math.atan2(dx * rx + dz * rz, dx * fx + dz * fz); // + = target on the right
          leanT = clamp(err * 1.5 - this.yawRate * 0.18, -leanMax, leanMax);
          this.steer = clamp(leanT / SP.leanMax, -1, 1);
        } else if (input.steer !== undefined && input.steer !== 0) {
          leanT = clamp(input.steer, -1, 1) * leanMax; this.steer = input.steer;
        } else { leanT = clamp(-this.yawRate * 0.25, -0.3, 0.3); this.steer = 0; }
        const k = SP.leanW * SP.leanW, c = 2 * SP.leanZ * SP.leanW;
        const la = k * (leanT - this.lean) - c * this.leanV;
        this.leanV += la * dt; this.lean += this.leanV * dt;
        this.lean = clamp(this.lean, -1.25, 1.25);
        // pumping: active unweight/weight cycles on a sloped face add energy
        this.pumpT = this.pumpT * Math.exp(-dt * 2.5) + Math.abs(this.leanV) * dt;
        const pump = clamp(this.pumpT, 0, 1.2) * Math.min(1, this.slope * 1.6) * 1.1;
        // --- planing drag along the board (driving = knees bent, slightly more wetted area)
        const trim = (1 + 0.12 * drive) * (1 - 0.14 * wF) * (1 + 0.7 * wB);
        const dragF = -(SP.cdQ * trim * vf * Math.abs(vf) + SP.cdL * trim * vf) - (Math.abs(vf) < 2.2 ? 0.8 * vf : 0) - wB * 0.15 * vf + wF * 0.35 * Math.min(1, this.slope * 2) * Math.sign(vf || 1);
        const railS = Math.sin(Math.abs(this.lean));
        // weight back in a turn: the tail is the pivot, the board snaps round tighter (a
        // cutback); weight forward: a longer, drawn-out carve on the front of the rail
        const turning = Math.min(1, railS / 0.35);
        const pivot = wB * turning, draw = wF * turning;
        // --- lateral grip (compressing = more load through the fins)
        // on a steep face the rider sets the uphill rail without thinking about it
        const railHold = Math.max(railS, Math.min(0.75, this.slope * 0.8));
        const aGrip = SP.mu * gn * (0.45 + 0.75 * railHold) * (1 + 0.22 * drive);
        let aLat = -SP.kLat * vs;
        this.skid = 0;
        if (Math.abs(aLat) > aGrip) { this.skid = (Math.abs(aLat) - aGrip) / aGrip; aLat = Math.sign(aLat) * aGrip; }
        // induced drag of a loaded rail + spray loss when skidding
        const induced = -Math.abs(aLat) * 0.05 * Math.sign(vf) - this.skid * 0.6 * Math.sign(vf);
        // driving through a loaded turn converts g-load into speed (rider extends out of it)
        const driveGain = drive * clamp((this.gn - g) / g, 0, 1.2) * railS * 1.6;
        const drawGain = draw * railS * 0.9 * Math.min(1, this.slope * 2); // nose down through the carve: a little speed
        const aF = dragF + induced + pump * Math.sign(vf || 1) + (driveGain + drawGain) * Math.sign(vf || 1);
        ax += aF * fx + aLat * rx; az += aF * fz + aLat * rz;
        // --- yaw: coordinated carve.  The rider balances over the rail, so the turn
        // radius is what the lean can hold at this speed (R = v^2 / (gn tan lean)),
        // but never tighter than the rail line allows (R0 / sin lean).  Fast = wide arcs.
        const v = Math.abs(vf);
        const sl = Math.sin(this.lean), tl = Math.tan(clamp(this.lean, -1.2, 1.2));
        const wCoord = gn * tl / Math.max(2.5, v) * (1 + 0.6 * pivot) * (1 - 0.25 * draw), wGeo = v * sl / (SP.R0 * (1 - 0.15 * drive) * (1 - 0.4 * pivot) * (1 + 0.35 * draw));
        let wcmd = Math.abs(wCoord) < Math.abs(wGeo) ? wCoord : wGeo;
        // grip-limited: the board cannot turn harder than the rail holds
        const wmax = aGrip / Math.max(1, v) * 1.15 * (1 + 0.5 * pivot);
        if (Math.abs(wcmd) > wmax) { this.skid = Math.max(this.skid, (Math.abs(wcmd) - wmax) / wmax * 0.5); wcmd = Math.sign(wcmd) * wmax; }
        this.yawRate += (wcmd - this.yawRate) * Math.min(1, dt / SP.yawTau);
        // --- balance: lean vs lean the turn needs (centripetal / normal load)
        this.alat = v * this.yawRate;
        this.leanReq = Math.atan2(this.alat * (1 - 0.35 * pivot), gn); // a tail pivot is a slide, not all carve
        const err = Math.abs(this.lean - this.leanReq) - SP.balTol;
        this.bal = clamp(this.bal + (err > 0 ? err * 1.7 : -0.9) * dt, 0, 1.5);
        if (this.skid > 1.6) this.bal += this.skid * dt * 1.5;
        this.spray = Math.abs(aLat) * railS * v / 40 + this.skid * 0.5;
        this.drive = drive;
        this.weight = w;
      }
      // integrate
      this.vx += ax * dt; this.vz += az * dt;
      if (st === 'ride' || st === 'paddle' || st === 'popup') {
        // rotate heading (positive yaw = toward the right vector)
        if (st === 'ride') this.psi -= this.yawRate * dt;
      }
      this.x += this.vx * dt; this.z += this.vz * dt;
      this.speed = Math.hypot(this.vx, this.vz);
      if (st === 'ride') { this.rideT += dt; this.maxSpeed = Math.max(this.maxSpeed, this.speed); this.dist += this.speed * dt; }
    }
  }

  root.SurfPhys = {
    g, T_SWELL, L0, C_DEEP, cOf, cgOf, depth, depthRaw, celerity, REEF, reefEdgeZ, beachZ,
    Wave, Ocean, Surfer, SP, profileParams, shape, tImpOf, TUBE_PH, COLL_PH, COLX0, NCOL, setBreakGain, getBreakGain, setDepthScale, getDepthScale: () => depthScale, clamp, lerp, sstep, mulberry,
    grid: { GX0, GZ0, GW, GH, GD, depthGrid },
  };
})(typeof window !== 'undefined' ? window : globalThis);
