// ============================================================================
//  RENDERER: low-res pixel WebGL view of the reef, island, waves, lip,
//  whitewater, spray and foam.  Uses three.js r128.
// ============================================================================
(function (root) {
  'use strict';
  const S = root.SurfPhys;
  const { clamp, lerp, sstep } = S;

  // ---------------------------------------------------------------- water grid
  const WX0 = -110, WX1 = 170, WDX = 1;
  const NX = Math.round((WX1 - WX0) / WDX) + 1;
  const zRows = [];
  (function () {
    let z = -720;
    while (z < -300) { zRows.push(z); z += 8; }
    while (z < -110) { zRows.push(z); z += 2.5; }
    while (z < 80) { zRows.push(z); z += 0.7; }
    while (z <= 190) { zRows.push(z); z += 2; }
  })();
  const NZ = zRows.length;
  const FAR_Y = -0.35; // level of the far sea plane under the grid
  // waves taper off toward the ends of the simulated strip (along the crest) and fade in far out
  function waveTaper(x, z) { return sstep(WX0, WX0 + 70, x) * (1 - sstep(WX1 - 60, WX1, x)) * sstep(-715, -540, z); }
  // the grid sinks to the far sea plane over its last few metres
  function edgeK(x, z) { return sstep(WX0, WX0 + 4, x) * (1 - sstep(WX1 - 4, WX1, x)) * sstep(zRows[0], zRows[0] + 20, z); }
  const NV = NX * NZ;
  // fast sine (parabolic approximation, ~0.1% error): for the tiny surface chop
  const TAU = Math.PI * 2;
  function fsin(x) {
    x -= TAU * Math.round(x / TAU);
    let y = 1.2732395 * x - 0.4052847 * x * (x < 0 ? -x : x);
    return 0.225 * (y * (y < 0 ? -y : y) - y) + y;
  }

  function zRowIndex(z) { // first row with zRows[j] >= z (binary search)
    let lo = 0, hi = NZ - 1;
    if (z <= zRows[0]) return 0; if (z > zRows[hi]) return NZ;
    while (lo < hi) { const m = (lo + hi) >> 1; if (zRows[m] < z) lo = m + 1; else hi = m; }
    return lo;
  }

  const VERT_WATER = `
    attribute float aFoam; attribute float aDepth; attribute float aThin; attribute float aWet; attribute float aFace;
    attribute float aT; attribute float aIn; attribute float aFlow;
    varying float vFace; varying float vFoam; varying float vDepth; varying float vThin; varying vec3 vWorld; varying vec3 vNormal; varying float vEta; varying float vWet;
    varying float vT; varying float vIn; varying float vFlow; varying float vAlong;
    void main(){
      vFace=aFace; vFoam=aFoam; vDepth=aDepth; vThin=aThin; vWet=aWet; vT=aT; vIn=aIn; vFlow=aFlow;
      vec4 wp = modelMatrix * vec4(position,1.0);
      vWorld = wp.xyz; vAlong = wp.x; vEta = position.y; vNormal = normal;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }`;
  const FRAG_COMMON = `
    float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
    float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
      return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
    float bayer4(vec2 p){ ivec2 q = ivec2(mod(p,4.0));
      int i = q.x + q.y*4;
      float m[16]; m[0]=0.;m[1]=8.;m[2]=2.;m[3]=10.;m[4]=12.;m[5]=4.;m[6]=14.;m[7]=6.;m[8]=3.;m[9]=11.;m[10]=1.;m[11]=9.;m[12]=15.;m[13]=7.;m[14]=13.;m[15]=5.;
      for(int k=0;k<16;k++){ if(k==i) return m[k]/16.0; } return 0.0; }
    vec3 posterize(vec3 c, float levels){ float d = bayer4(gl_FragCoord.xy) - 0.5; return floor(c*levels + d*0.9 + 0.5)/levels; }
  `;
  const FRAG_WATER = `
    precision highp float;
    uniform vec3 uSun; uniform vec3 uSky; uniform vec3 uHorizon; uniform float uTime; uniform vec3 uCam; uniform float uFogNear; uniform float uFogFar;
    varying float vFace; varying float vFoam; varying float vDepth; varying float vThin; varying vec3 vWorld; varying vec3 vNormal; varying float vEta; varying float vWet;
    varying float vT; varying float vIn; varying float vFlow; varying float vAlong;
    ${FRAG_COMMON}
    void main(){
      vec3 n = normalize(vNormal);
      float dist = length(uCam - vWorld);
      vec3 v = normalize(uCam - vWorld);
      if (dot(n, v) < 0.0) n = -n; // inside the barrel we see the underside of the lip
      // water colour from the water column under the surface (wave crests look deeper)
      float col = max(0.0, vDepth) + max(0.0, vEta) * 2.2;
      vec3 shallow = vec3(0.30, 0.85, 0.80);
      vec3 mid = vec3(0.07, 0.55, 0.66);
      vec3 deep = vec3(0.03, 0.22, 0.42);
      vec3 base = mix(shallow, mid, smoothstep(0.6, 4.5, col));
      base = mix(base, deep, smoothstep(4.5, 18.0, col));
      // reef texture visible in shallow water
      float reef = vnoise(vWorld.xz*0.35) * 0.6 + vnoise(vWorld.xz*1.3)*0.4;
      float shallowK = 1.0 - smoothstep(0.8, 5.0, col);
      base = mix(base, base * vec3(0.55, 0.62, 0.55), smoothstep(0.55, 0.75, reef) * shallowK);
      base = mix(base, base * vec3(1.12, 1.08, 0.95), smoothstep(0.25, 0.1, reef) * shallowK);
      // caustic shimmer
      float ca = vnoise(vWorld.xz*0.9 + vec2(uTime*0.6, uTime*0.4)) * vnoise(vWorld.xz*1.1 - vec2(uTime*0.5, -uTime*0.3));
      base += vec3(0.10, 0.12, 0.10) * smoothstep(0.35, 0.6, ca) * shallowK;
      // wave faces: deep blue-green at the base, clearer and greener up the face, and a
      // bright translucent band under the crest where the light comes through the water
      float steep = 1.0 - n.y;
      float back = 0.45 + 0.55 * max(0.0, dot(-uSun, v));
      float faceK = smoothstep(0.03, 0.40, steep) * (1.0 - smoothstep(60.0, 140.0, dist) * 0.6);
      vec3 faceC = mix(vec3(0.04, 0.27, 0.37), vec3(0.06, 0.44, 0.54), smoothstep(0.05, 0.55, vFace));
      faceC = mix(faceC, vec3(0.13, 0.66, 0.64), smoothstep(0.45, 0.92, vFace) * (0.45 + 0.55 * back));
      base = mix(base, faceC, faceK * 0.95);
      base = mix(base, vec3(0.30, 0.86, 0.70), clamp(vThin * 1.3, 0.0, 1.0) * back * 0.7);
      // distant swell lines: faces tilted toward the viewer read darker, backs catch the sky
      vec2 vh = normalize(v.xz + 0.0001);
      float tilt = dot(n.xz, vh);
      base *= 1.0 - clamp(tilt * 7.0, -0.3, 0.45) * smoothstep(45.0, 110.0, dist);
      // faint vertical streaks down the face
      float along = vAlong;
      float streak = vnoise(vec2(along * 1.5, vFlow * 0.25));
      base *= 1.0 + (streak - 0.5) * 0.22 * faceK;
      // same look as the barrel: light coming through the thin water near the top of the
      // face, and water streaming up the face in flowing streaks
      base = mix(base, vec3(0.24, 0.80, 0.70), smoothstep(0.45, 0.97, vFace) * (0.4 + 0.6 * back) * 0.6 * faceK);
      // (the flow coordinate runs up the face, over the crest and out along the lip, in
      // metres, so the streaks move with the water at ~4 m/s relative to the wave)
      float fst = vnoise(vec2(along * 1.7, vFlow * 0.7 - uTime * 3.0));
      float lipK = smoothstep(0.15, 0.7, vT);
      base = mix(base, vec3(0.80, 0.93, 0.95), smoothstep(0.72, 0.95, fst) * faceK * max(0.28 * smoothstep(0.25, 0.85, vFace), 0.35 * lipK));
      // diffuse + fresnel sky reflection + sun glint
      float diff = mix(0.62 + 0.38 * max(0.0, dot(n, uSun)), 0.80 + 0.20 * max(0.0, dot(n, uSun)), faceK); // faces lit like the barrel (light passes through)
      float fres = pow(1.0 - max(0.0, dot(n, v)), 5.0);
      vec3 c = base * diff;
      c = mix(c, uSky, fres * 0.75 * (1.0 - smoothstep(0.05, 0.3, steep) * 0.7));
      // the concave face catches the sky where it flattens out into the trough and goes
      // dark where it stands up: a smooth gradient that shows the curve of the face
      float upK = clamp(n.y, 0.0, 1.0);
      c = mix(c, uSky * 0.9, faceK * upK * upK * 0.38);
      c *= 1.0 - faceK * (1.0 - upK) * 0.08;
      c += vec3(0.03, 0.11, 0.09) * back * faceK * (0.5 + 0.5 * smoothstep(0.2, 0.9, vFace)); // semi-transparent sea water
      // the throwing lip: thin, so it glows where the sun comes through it; foamy at the tip
      c = mix(c, vec3(0.24, 0.80, 0.70) * (0.85 + 0.15 * diff), lipK * back * 0.6);
      float tipF = smoothstep(0.82, 1.0, vT) * (0.6 + 0.4 * vnoise(vWorld.xz * 4.0 + uTime * 2.0));
      c = mix(c, vec3(0.93, 0.97, 0.98), tipF);
      // inside the tube: the ceiling is the lip seen from below (lit through it, brighter
      // toward the tip, light rippling through); the back wall deep in the tube is darker
      vec3 ceil = mix(vec3(0.14, 0.56, 0.58), vec3(0.32, 0.86, 0.78), smoothstep(0.1, 1.0, vT) * (0.6 + 0.4 * back));
      ceil *= 0.9 + 0.2 * vnoise(vec2(along * 0.9, vFlow * 0.8 - uTime * 2.5));
      c = mix(c, mix(vec3(0.09, 0.40, 0.46), ceil, smoothstep(0.0, 0.25, vT)), vIn * 0.6);
      vec3 h = normalize(uSun + v);
      // sun glitter: sparkles on ripples, not a mirror blob
      float sp = pow(max(0.0, dot(n, h)), 60.0);
      float glit = step(0.78, vnoise(vWorld.xz * 2.3 + vec2(uTime * 1.7, -uTime * 1.1)) * 0.6 + vnoise(vWorld.xz * 5.1 - uTime * 2.0) * 0.4);
      c += (vec3(1.0, 0.95, 0.8) * step(0.25, sp) * glit * 0.6 + vec3(0.9, 0.85, 0.7) * sp * 0.18) * (1.0 - faceK);
      // foam: lacy, dithered
      float fn = vnoise(vWorld.xz * 0.9 + vec2(0.0, uTime*0.15)) * 0.6 + vnoise(vWorld.xz * 2.7) * 0.4;
      float th = 0.3 + fn * 0.9; float f = smoothstep(th, th + 0.14, vFoam * 0.9) * 0.9 * (1.0 - 0.75 * faceK);
      vec3 foamC = mix(vec3(0.72, 0.84, 0.88), vec3(0.97, 0.99, 1.0), 0.5 + 0.5 * n.y * diff);
      c = mix(c, foamC, f);
      // wet sand band
      c = mix(c, vec3(0.75,0.68,0.5), vWet);
      // fog
      c = mix(c, uHorizon, smoothstep(uFogNear, uFogFar, dist));
      gl_FragColor = vec4(posterize(c, 14.0), 1.0);
    }`;

  // particles (whitewater + spray)
  const VERT_PART = `
    attribute float aSize; attribute float aAlpha; attribute float aShade;
    varying float vAlpha; varying float vShade; uniform float uScale;
    void main(){ vAlpha=aAlpha; vShade=aShade;
      vec4 mv = modelViewMatrix * vec4(position,1.0);
      gl_PointSize = clamp(aSize * uScale / -mv.z, 1.0, 40.0); if (-mv.z < 2.5) vAlpha *= max(0.0, (-mv.z - 1.0) / 1.5);
      gl_Position = projectionMatrix * mv; }`;
  const FRAG_PART = `
    precision highp float; varying float vAlpha; varying float vShade; uniform vec3 uHorizon; uniform vec3 uSunCol;
    ${FRAG_COMMON}
    void main(){
      vec2 p = gl_PointCoord - 0.5; float r = length(p);
      if (r > 0.5) discard;
      float a = vAlpha * (1.0 - smoothstep(0.25, 0.5, r));
      if (a < bayer4(gl_FragCoord.xy) * 0.95 + 0.02) discard;
      // lit from above-left: bright top, grey-blue underside
      float lit = clamp(0.62 - p.y * 0.9 + p.x * 0.2, 0.0, 1.0);
      vec3 c = mix(vec3(0.58, 0.70, 0.78), vec3(1.0, 1.0, 0.98), lit) * vShade;
      gl_FragColor = vec4(posterize(c, 10.0), 1.0);
    }`;

  // sky dome
  const VERT_SKY = `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }`;
  const FRAG_SKY = `precision highp float; varying vec3 vDir; uniform vec3 uSun; uniform vec3 uHorizon; uniform vec3 uZenith;
    ${FRAG_COMMON}
    void main(){ float y = max(vDir.y, 0.0);
      vec3 c = mix(uHorizon, uZenith, pow(y, 0.55));
      float s = max(0.0, dot(normalize(vDir), uSun));
      c += vec3(1.0,0.9,0.6) * (pow(s, 600.0) * 2.0 + pow(s, 12.0) * 0.18);
      // pixel clouds
      vec2 q = vDir.xz / max(0.08, vDir.y) * 1.2;
      float cl = vnoise(q*0.9) * 0.6 + vnoise(q*2.3) * 0.4;
      float ck = smoothstep(0.62, 0.72, cl) * smoothstep(0.02, 0.25, vDir.y) * (1.0 - smoothstep(0.5, 0.9, vDir.y));
      c = mix(c, vec3(1.0, 1.0, 1.0), ck * 0.85);
      if (vDir.y < 0.0) c = uHorizon;
      gl_FragColor = vec4(posterize(c, 18.0), 1.0); }`;

  // Strips of NC columns x NS vertices: copy each inactive column (alpha at vertex `probe`
  // is 0) from the nearest active column; strips with nothing active are hidden.
  function collapseStrip(pos, alpha, c0, NC, NS, probe) {
    let last = -1;
    const copyCol = (dst, src) => { for (let q = 0; q < NS; q++) { const d = (dst * NS + q) * 3, s = (src * NS + q) * 3; pos[d] = pos[s]; pos[d + 1] = pos[s + 1]; pos[d + 2] = pos[s + 2]; } };
    const near = new Int32Array(NC).fill(-1);
    for (let i = 0; i < NC; i++) { if (alpha[(c0 + i) * NS + probe] > 0) last = i; near[i] = last; }
    last = -1;
    for (let i = NC - 1; i >= 0; i--) {
      if (alpha[(c0 + i) * NS + probe] > 0) { last = i; continue; }
      const l = near[i], r = last;
      const src = l < 0 ? r : r < 0 ? l : (i - l <= r - i ? l : r);
      if (src >= 0) copyCol(c0 + i, c0 + src);
      else for (let q = 0; q < NS; q++) { const d = ((c0 + i) * NS + q) * 3; pos[d] = 0; pos[d + 1] = -60; pos[d + 2] = 0; }
    }
  }

  // ---------------------------------------------------------------- Renderer
  class Renderer {
    constructor(canvas, ocean) {
      this.canvas = canvas; this.ocean = ocean;
      this.px = 3; // pixel size
      const r = this.three = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
      r.setPixelRatio(1);
      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(55, 16 / 9, 0.3, 4000);
      this.sun = new THREE.Vector3(-0.45, 0.62, -0.62).normalize(); // afternoon sun out to sea: backlights the lip, face in shade
      this.colors = { sky: new THREE.Color(0.55, 0.78, 0.95), horizon: new THREE.Color(0.78, 0.88, 0.93), zenith: new THREE.Color(0.22, 0.48, 0.86) };
      this.time = 0;
      this.buildSky();
      this.buildWater();
      this.buildIsland();
      this.buildParticles();
      this.buildWaves();
      this.buildFoam();
      this.buildClouds();
      this.buildBirds();
      const amb = new THREE.HemisphereLight(0xcfe8ff, 0x5a7a70, 0.75); this.scene.add(amb);
      const dl = new THREE.DirectionalLight(0xfff2d8, 0.85); dl.position.copy(this.sun).multiplyScalar(100); this.scene.add(dl);
      this.resize();
    }
    resize() {
      const w = this.canvas.clientWidth || window.innerWidth, h = this.canvas.clientHeight || window.innerHeight;
      const W = Math.max(160, Math.floor(w / this.px)), H = Math.max(90, Math.floor(h / this.px));
      this.three.setSize(W, H, false);
      this.camera.aspect = W / H; this.camera.updateProjectionMatrix();
      this.partMat.uniforms.uScale.value = H / (2 * Math.tan(this.camera.fov * Math.PI / 360));
      this.W = W; this.H = H;
    }
    buildSky() {
      const geo = new THREE.SphereGeometry(3000, 32, 16);
      this.skyMat = new THREE.ShaderMaterial({ vertexShader: VERT_SKY, fragmentShader: FRAG_SKY, side: THREE.BackSide, depthWrite: false,
        uniforms: { uSun: { value: this.sun }, uHorizon: { value: this.colors.horizon }, uZenith: { value: this.colors.zenith } } });
      const m = new THREE.Mesh(geo, this.skyMat); m.renderOrder = -10; m.frustumCulled = false; this.scene.add(m); this.skyMesh = m;
    }
    buildWater() {
      const pos = new Float32Array(NV * 3), nrm = new Float32Array(NV * 3);
      this.wFoam = new Float32Array(NV); this.wDepth = new Float32Array(NV); this.wThin = new Float32Array(NV); this.wWet = new Float32Array(NV);
      this.wEta = new Float32Array(NV); this.wFace = new Float32Array(NV);
      this.wFlow = new Float32Array(NV); const wZero = new Float32Array(NV);
      this.wS1 = new Float32Array(NV); this.wC1 = new Float32Array(NV); this.wS2 = new Float32Array(NV); this.wC2 = new Float32Array(NV);
      this.wEk = new Float32Array(NV); this.wLand = new Float32Array(NV);
      for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
        const k = j * NX + i, x = WX0 + i * WDX, z = zRows[j];
        pos[k * 3] = x; pos[k * 3 + 1] = 0; pos[k * 3 + 2] = z;
        nrm[k * 3 + 1] = 1;
        const d = S.depth(x, z);
        this.wDepth[k] = d;
        // static per-vertex terms of the flat-sea chop and grid edges (the per-frame update
        // only rotates the phases instead of calling sin() twice per vertex)
        const a1 = x * 0.7 + z * 0.3, a2 = z * 0.9 + x * 0.2;
        this.wS1[k] = 0.035 * Math.sin(a1); this.wC1[k] = 0.035 * Math.cos(a1);
        this.wS2[k] = 0.03 * Math.sin(a2); this.wC2[k] = 0.03 * Math.cos(a2);
        this.wEk[k] = edgeK(x, z); this.wLand[k] = d < 0.05 ? clamp(d * 10 + 0.5, 0, 1) : -1;
        this.wWet[k] = d < 0.25 ? clamp((0.25 - d) * 3, 0, 1) : 0;
      }
      const idx = [];
      for (let j = 0; j < NZ - 1; j++) for (let i = 0; i < NX - 1; i++) {
        const a = j * NX + i, b = a + 1, c = a + NX, d = c + 1;
        // skip quads fully on land
        if (this.wDepth[a] < -0.6 && this.wDepth[b] < -0.6 && this.wDepth[c] < -0.6 && this.wDepth[d] < -0.6) continue;
        idx.push(a, c, b, b, c, d);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
      g.setAttribute('aFoam', new THREE.BufferAttribute(this.wFoam, 1));
      g.setAttribute('aDepth', new THREE.BufferAttribute(this.wDepth, 1));
      g.setAttribute('aThin', new THREE.BufferAttribute(this.wThin, 1));
      g.setAttribute('aWet', new THREE.BufferAttribute(this.wWet, 1));
      g.setAttribute('aFace', new THREE.BufferAttribute(this.wFace, 1));
      g.setAttribute('aT', new THREE.BufferAttribute(wZero, 1)); g.setAttribute('aIn', new THREE.BufferAttribute(wZero, 1));
      g.setAttribute('aFlow', new THREE.BufferAttribute(this.wFlow, 1).setUsage(THREE.DynamicDrawUsage));
      g.setIndex(idx);
      this.waterUniforms = {
        uSun: { value: this.sun }, uSky: { value: this.colors.sky }, uHorizon: { value: this.colors.horizon },
        uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uFogNear: { value: 250 }, uFogFar: { value: 900 },
      };
      const mat = new THREE.ShaderMaterial({ vertexShader: VERT_WATER, fragmentShader: FRAG_WATER, uniforms: this.waterUniforms });
      const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; this.scene.add(mesh);
      this.water = mesh; this.waterGeo = g;
      this.buildFarOcean();
      g.attributes.position.setUsage(THREE.DynamicDrawUsage);
      g.attributes.normal.setUsage(THREE.DynamicDrawUsage);
      g.attributes.aFoam.setUsage(THREE.DynamicDrawUsage);
      g.attributes.aThin.setUsage(THREE.DynamicDrawUsage);
      g.attributes.aFace.setUsage(THREE.DynamicDrawUsage);
    }
    buildFarOcean() {
      // The sea beyond the simulated grid, out to the horizon: one big plane drawn with the
      // same water shader (water colour from a baked depth map of the reef and the coast),
      // just under the grid, which sinks to meet it at its edges.  Fog takes it into the
      // horizon, so there is no edge anywhere.
      const DX0 = -900, DZ0 = -1000, DW = 1900, DH = 1800, R = 4;
      const nx = DW / R, nz = DH / R, data = new Uint8Array(nx * nz);
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) data[j * nx + i] = clamp(Math.round(S.depth(DX0 + (i + 0.5) * R, DZ0 + (j + 0.5) * R) / 50 * 255), 0, 255);
      const tex = new THREE.DataTexture(data, nx, nz, THREE.LuminanceFormat, THREE.UnsignedByteType);
      tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;
      const uni = Object.assign({}, this.waterUniforms, { uDepthTex: { value: tex }, uDepthBox: { value: new THREE.Vector4(DX0, DZ0, DW, DH) } });
      const frag = FRAG_WATER
        .replace('void main(){', `uniform sampler2D uDepthTex; uniform vec4 uDepthBox;
    void main(){
      vec2 duv = (vWorld.xz - uDepthBox.xy) / uDepthBox.zw;
      float inBox = step(0.0, duv.x) * step(duv.x, 1.0) * step(0.0, duv.y) * step(duv.y, 1.0);
      float farDepth = mix(45.0, texture2D(uDepthTex, duv).r * 50.0, inBox);`)
        .replace('float col = max(0.0, vDepth)', 'float col = max(0.0, farDepth)')
        // the same small chop as the grid, as a normal (the plane itself is flat)
        .replace('vec3 n = normalize(vNormal);', `float chA = cos(vWorld.x * 0.7 + uTime * 2.1 + vWorld.z * 0.3), chB = cos(vWorld.z * 0.9 - uTime * 1.7 + vWorld.x * 0.2);
      vec3 n = normalize(vec3(-(0.0245 * chA + 0.006 * chB), 1.0, -(0.0105 * chA + 0.027 * chB)));`);
      const vert = `varying float vFace; varying float vFoam; varying float vDepth; varying float vThin; varying vec3 vWorld; varying vec3 vNormal; varying float vEta; varying float vWet;
        varying float vT; varying float vIn; varying float vFlow; varying float vAlong;
        void main(){ vFace=0.0; vFoam=0.0; vDepth=0.0; vThin=0.0; vWet=0.0; vT=0.0; vIn=0.0; vFlow=0.0; vEta=0.0; vNormal=vec3(0.0,1.0,0.0);
          vec4 wp = modelMatrix * vec4(position,1.0); vWorld = wp.xyz; vAlong = wp.x; gl_Position = projectionMatrix * viewMatrix * wp; }`;
      const g = new THREE.PlaneGeometry(9000, 9000, 1, 1); g.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms: uni }));
      m.position.y = FAR_Y; m.renderOrder = -1; m.frustumCulled = false; this.scene.add(m);
      this.farOcean = m;
    }
    buildClouds() {
      // low-poly cumulus: clusters of faceted puffs, flat-bottomed, far out over the sea and
      // banked up over the island; they drift slowly with the trade wind
      const rng = S.mulberry(9);
      const puff = new THREE.IcosahedronGeometry(1, 0);
      const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0x9fb4c8, emissiveIntensity: 0.55, flatShading: true });
      const under = new THREE.MeshLambertMaterial({ color: 0xd7e2ec, emissive: 0x8ea3b8, emissiveIntensity: 0.6, flatShading: true });
      this.clouds = [];
      for (let n = 0; n < 22; n++) {
        const g = new THREE.Group();
        const big = 0.8 + rng() * 1.1, np = 7 + Math.floor(rng() * 7);
        for (let k = 0; k < np; k++) {
          const r = (22 + rng() * 26) * big;
          const m = new THREE.Mesh(puff, k < 3 ? under : mat);
          const a = (k / np - 0.5) * 2;
          m.position.set(a * 80 * big + (rng() - 0.5) * 30, (k < 3 ? 0 : r * 0.3 + rng() * r * 0.4), (rng() - 0.5) * 60 * big);
          m.scale.set(r * (1.1 + rng() * 0.4), r * (0.65 + rng() * 0.25), r);
          m.rotation.set(rng() * 3, rng() * 3, rng() * 3);
          g.add(m);
        }
        const overLand = n % 3 === 0;
        const ang = overLand ? Math.PI * 0.5 + (rng() - 0.5) * 1.6 : Math.PI * 1.5 + (rng() - 0.5) * 3.6;
        const dist = (overLand ? 700 : 900) + rng() * 900;
        g.position.set(Math.cos(ang) * dist, 170 + rng() * 220, Math.sin(ang) * dist);
        g.userData.v = 1.2 + rng() * 1.2;
        this.scene.add(g); this.clouds.push(g);
      }
    }
    buildBirds() {
      // a few low-poly seabirds that now and then fly across the view, flapping and gliding
      const mat = new THREE.MeshLambertMaterial({ color: 0x4a4f57, side: THREE.DoubleSide, flatShading: true });
      const lite = new THREE.MeshLambertMaterial({ color: 0xe8ecef, side: THREE.DoubleSide, flatShading: true });
      const body = new THREE.ConeGeometry(0.13, 0.9, 4); body.rotateX(Math.PI / 2);
      const wingG = new THREE.BufferGeometry();
      // one wing: root at the body, swept-back tip (span 1.1 m), built along +x
      wingG.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.22, 0, 0, -0.18, 0.55, 0.02, -0.05, 0.55, 0.02, -0.05, 0, 0, -0.18, 1.1, 0, -0.32], 3));
      wingG.computeVertexNormals();
      this.birds = [];
      for (let n = 0; n < 9; n++) {
        const b = new THREE.Group();
        b.add(new THREE.Mesh(body, lite));
        const wl = new THREE.Mesh(wingG, mat), wr = new THREE.Mesh(wingG, mat);
        wr.scale.x = -1; b.add(wl); b.add(wr);
        b.userData = { wl, wr, ph: Math.random() * 6, live: false, t: 0, v: new THREE.Vector3(), glide: 0 };
        b.scale.setScalar(1.8); b.visible = false;
        this.scene.add(b); this.birds.push(b);
      }
      this.birdT = 8 + Math.random() * 10;
    }
    updateSky(dt) {
      const cam = this.camera.position;
      for (const c of this.clouds) {
        c.position.x += c.userData.v * dt;
        if (c.position.x - cam.x > 1900) c.position.x -= 3800;
      }
      // a new flock every 20-60 s, crossing in front of the camera
      this.birdT -= dt;
      if (this.birdT < 0) {
        this.birdT = 20 + Math.random() * 40;
        const f = new THREE.Vector3(); this.camera.getWorldDirection(f); f.y = 0; if (f.lengthSq() < 1e-4) f.set(0, 0, -1); f.normalize();
        const side = new THREE.Vector3(-f.z, 0, f.x), dir = Math.random() < 0.5 ? 1 : -1;
        const head = side.clone().multiplyScalar(dir).addScaledVector(f, (Math.random() - 0.5) * 0.6).normalize();
        const start = cam.clone().addScaledVector(f, 28 + Math.random() * 45).addScaledVector(side, -dir * (45 + Math.random() * 25));
        start.y = cam.y + 4 + Math.random() * 12;
        const sp = 9 + Math.random() * 4, nb = 3 + Math.floor(Math.random() * 5);
        let k = 0;
        for (const b of this.birds) {
          if (b.userData.live || k >= nb) continue;
          const back = Math.ceil(k / 2) * 2.6, lat = (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 2.2;
          b.position.copy(start).addScaledVector(head, -back).addScaledVector(new THREE.Vector3(-head.z, 0, head.x), lat);
          b.position.y += (Math.random() - 0.5) * 1.5;
          b.userData.v.copy(head).multiplyScalar(sp * (0.97 + Math.random() * 0.06));
          b.userData.live = true; b.userData.t = 0; b.visible = true; k++;
        }
      }
      for (const b of this.birds) {
        const u = b.userData; if (!u.live) continue;
        u.t += dt; if (u.t > 30) { u.live = false; b.visible = false; continue; }
        b.position.addScaledVector(u.v, dt);
        b.position.y += Math.sin(u.t * 0.9 + u.ph) * 0.4 * dt;
        b.rotation.y = Math.atan2(u.v.x, u.v.z);
        // flap in bursts, glide in between
        u.glide = (Math.sin(u.t * 0.7 + u.ph) > 0.35) ? Math.min(1, u.glide + dt * 2) : Math.max(0, u.glide - dt * 2);
        const fl = Math.sin(u.t * 9 + u.ph) * 0.75 * (1 - u.glide) + 0.12;
        u.wl.rotation.z = fl; u.wr.rotation.z = -fl;
      }
    }
    buildIsland() {
      // land heightfield
      const X0 = -560, X1 = 580, Z0 = 60, Z1 = 820, D = 5;
      const nx = (X1 - X0) / D + 1, nz = (Z1 - Z0) / D + 1;
      const pos = [], col = [], idx = [];
      const sand = new THREE.Color(0.93, 0.85, 0.62), grass = new THREE.Color(0.30, 0.62, 0.30), dark = new THREE.Color(0.16, 0.42, 0.24), rock = new THREE.Color(0.45, 0.42, 0.38);
      const tmp = new THREE.Color();
      this.landH = (x, z) => {
        const dz = z - S.beachZ(x);
        if (dz < 0) return -1;
        let h = dz * 0.05;
        const inland = sstep(25, 90, dz);
        h += inland * (10 + 26 * Math.exp(-(((x + 40) / 150) ** 2)) * sstep(60, 220, dz) + 6 * Math.sin(x * 0.03) * Math.sin(z * 0.025 + 1) + 4 * Math.sin(x * 0.11 + z * 0.07));
        // the island's old volcano behind the beach (a skyline you can see from the lineup),
        // with ridges running down to the coast
        const pk = Math.exp(-(((x + 30) / 230) ** 2 + ((dz - 330) / 230) ** 2));
        h += inland * (95 * pk * pk * (0.85 + 0.15 * Math.sin(Math.atan2(dz - 330, x + 30) * 5)) + 30 * pk);
        return h;
      };
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        const x = X0 + i * D, z = Z0 + j * D;
        const h = this.landH(x, z);
        pos.push(x, Math.max(h, -2), z);
        const dz = z - S.beachZ(x);
        if (dz < 18) tmp.copy(sand); else { tmp.copy(grass).lerp(dark, clamp((h - 8) / 25, 0, 1)); if (h > 30) tmp.lerp(rock, 0.4); }
        tmp.offsetHSL(0, 0, (Math.sin(x * 1.7 + z * 2.3) * 0.5) * 0.03);
        col.push(tmp.r, tmp.g, tmp.b);
      }
      for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) { const a = j * nx + i; idx.push(a, a + nx, a + 1, a + 1, a + nx, a + nx + 1); }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setIndex(idx); g.computeVertexNormals();
      const land = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
      this.scene.add(land);
      // palms
      const trunkGeo = new THREE.CylinderGeometry(0.18, 0.28, 1, 5); trunkGeo.translate(0, 0.5, 0);
      const leafGeo = new THREE.ConeGeometry(0.9, 3.6, 4, 1, true); leafGeo.rotateX(Math.PI / 2); leafGeo.translate(0, 0, 1.6); leafGeo.scale(1, 0.25, 1);
      const trunkMat = new THREE.MeshLambertMaterial({ color: 0x8a6a45, flatShading: true });
      const leafMat = new THREE.MeshLambertMaterial({ color: 0x2f8a3c, flatShading: true, side: THREE.DoubleSide });
      const rng = S.mulberry(77);
      const palms = new THREE.Group();
      for (let n = 0; n < 220; n++) {
        const x = -420 + rng() * 840;
        const z = S.beachZ(x) + 14 + rng() * (n < 90 ? 30 : 140);
        const h0 = this.landH(x, z); if (h0 < 0) continue;
        const ht = 7 + rng() * 6; if (h0 > 40) continue;
        const p = new THREE.Group(); p.position.set(x, h0, z);
        const lean = (rng() - 0.3) * 0.35;
        // curved trunk in 3 segments
        let top = new THREE.Vector3(0, 0, 0); let ang = 0;
        for (let s = 0; s < 3; s++) {
          const seg = new THREE.Mesh(trunkGeo, trunkMat); seg.scale.set(1 - s * 0.15, ht / 3, 1 - s * 0.15);
          ang += lean; seg.position.copy(top); seg.rotation.z = ang; p.add(seg);
          top = top.clone().add(new THREE.Vector3(-Math.sin(ang) * ht / 3, Math.cos(ang) * ht / 3, 0));
        }
        for (let l = 0; l < 7; l++) {
          const leaf = new THREE.Mesh(leafGeo, leafMat); leaf.position.copy(top);
          leaf.rotation.set(0.35 + rng() * 0.3, (l / 7) * Math.PI * 2 + rng() * 0.4, 0, 'YXZ');
          p.add(leaf);
        }
        p.rotation.y = rng() * Math.PI * 2;
        palms.add(p);
      }
      this.scene.add(palms);
      // a few rocks on the reef edge at the channel
      const rockMat = new THREE.MeshLambertMaterial({ color: 0x6b6258, flatShading: true });
      for (let n = 0; n < 12; n++) {
        const x = -130 + rng() * 40, z = S.beachZ(x) - 4 + rng() * 6;
        const rk = new THREE.Mesh(new THREE.DodecahedronGeometry(1 + rng() * 2.5, 0), rockMat); rk.position.set(x, 0, z); this.scene.add(rk);
      }
    }
    buildParticles() {
      const N = this.PMAX = 14000;
      this.pPos = new Float32Array(N * 3); this.pVel = new Float32Array(N * 3);
      this.pSize = new Float32Array(N); this.pAlpha = new Float32Array(N); this.pShade = new Float32Array(N);
      this.pLife = new Float32Array(N); this.pAge = new Float32Array(N); this.pGrow = new Float32Array(N); this.pKind = new Uint8Array(N);
      this.pDrag = new Float32Array(N);
      this.pCount = 0;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute('aSize', new THREE.BufferAttribute(this.pSize, 1).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute('aAlpha', new THREE.BufferAttribute(this.pAlpha, 1).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute('aShade', new THREE.BufferAttribute(this.pShade, 1).setUsage(THREE.DynamicDrawUsage));
      this.partMat = new THREE.ShaderMaterial({ vertexShader: VERT_PART, fragmentShader: FRAG_PART, uniforms: { uScale: { value: 300 }, uHorizon: { value: this.colors.horizon }, uSunCol: { value: new THREE.Color(1, 1, 1) } } });
      const pts = new THREE.Points(g, this.partMat); pts.frustumCulled = false; this.scene.add(pts);
      this.partGeo = g; this.points = pts;
    }
    spawn(x, y, z, vx, vy, vz, size, life, grow, kind, shade, drag) {
      let i;
      if (this.pCount < this.PMAX) i = this.pCount++;
      else { i = (Math.random() * this.PMAX) | 0; }
      this.pPos[i * 3] = x; this.pPos[i * 3 + 1] = y; this.pPos[i * 3 + 2] = z;
      this.pVel[i * 3] = vx; this.pVel[i * 3 + 1] = vy; this.pVel[i * 3 + 2] = vz;
      this.pSize[i] = size; this.pLife[i] = life; this.pAge[i] = 0; this.pGrow[i] = grow; this.pKind[i] = kind; this.pShade[i] = shade || 1;
      this.pDrag[i] = drag === undefined ? 1.2 : drag; this.pAlpha[i] = 1;
    }
    buildWaves() {
      // Every wave near the reef is ONE continuous deforming surface (a wire mesh):
      // NX columns, 1 m apart along the crest, x NS vertices per cross-section.  Each
      // cross-section runs from the root of the back, over the crest, out along the
      // outside of the lip to its tip, back under it (the barrel ceiling), down the
      // hollow face inside the tube and out over the lower face to the toe of the wave.
      // Before the break the lip part of the section is folded up at the crest (zero
      // length), so the same vertices are the open face; as the crest pitches they
      // unfold into the lip, and as the barrel dies they fold back into the bore.  No
      // separate pieces, so nothing to line up.
      const SEG = this.SEG = { NB: 11, NO: 10, NC: 8, NI: 11, NT: 12 };
      const NS = this.NS = SEG.NB + SEG.NO + SEG.NC + SEG.NI + SEG.NT;
      const NSL = this.WSL = 5;
      const n = NSL * NX * NS;
      this.wvPos = new Float32Array(n * 3); this.wvNrm = new Float32Array(n * 3);
      this.wvT = new Float32Array(n); this.wvIn = new Float32Array(n); this.wvFace = new Float32Array(n);
      this.wvThin = new Float32Array(n); this.wvFoam = new Float32Array(n); this.wvDepth = new Float32Array(n);
      this.wvFlow = new Float32Array(n); this.wvWet = new Float32Array(n);
      this.wvAct = new Uint8Array(NSL * NX);
      this.wvSlots = new Array(NSL).fill(null);
      // per-column lip state for the whitewater and spray (index slot * NX + i)
      this.wvLand = new Float32Array(NSL * NX); this.wvLipW = new Float32Array(NSL * NX);
      this.wvLipY = new Float32Array(NSL * NX); this.wvD0 = new Float32Array(NSL * NX);
      // scratch for one cross-section
      this._sD = new Float32Array(NS); this._sY = new Float32Array(NS); this._sT = new Float32Array(NS);
      this._sI = new Float32Array(NS); this._sL = new Uint8Array(NS); this._sA = new Float32Array(NS);
      this._fd = new Float32Array(17); this._fy = new Float32Array(17);
      for (let i = 0; i < NSL * NX * NS; i++) this.wvPos[i * 3 + 1] = -60;
      const idx = [];
      for (let sl = 0; sl < NSL; sl++) for (let i = 0; i < NX - 1; i++) for (let s = 0; s < NS - 1; s++) {
        const a = (sl * NX + i) * NS + s, b = a + 1, c = a + NS, d = c + 1; idx.push(a, c, b, b, c, d);
      }
      const g = new THREE.BufferGeometry();
      const dyn = (arr, k) => new THREE.BufferAttribute(arr, k).setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('position', dyn(this.wvPos, 3)); g.setAttribute('normal', dyn(this.wvNrm, 3));
      g.setAttribute('aFoam', dyn(this.wvFoam, 1)); g.setAttribute('aDepth', dyn(this.wvDepth, 1));
      g.setAttribute('aThin', dyn(this.wvThin, 1)); g.setAttribute('aWet', dyn(this.wvWet, 1));
      g.setAttribute('aFace', dyn(this.wvFace, 1)); g.setAttribute('aT', dyn(this.wvT, 1));
      g.setAttribute('aIn', dyn(this.wvIn, 1)); g.setAttribute('aFlow', dyn(this.wvFlow, 1));
            g.setIndex(idx);
      const mat = new THREE.ShaderMaterial({ vertexShader: VERT_WATER, fragmentShader: FRAG_WATER, uniforms: this.waterUniforms, side: THREE.DoubleSide });
      const m = new THREE.Mesh(g, mat); m.frustumCulled = false; this.scene.add(m);
      this.waveGeo = g; this.waveMesh = m;
    }
    assignWaveSlots() {
      // the waves nearest the reef get a mesh; any others (far out) stay in the heightfield
      const oc = this.ocean, sl = this.wvSlots;
      for (let s = 0; s < sl.length; s++) {
        const w = sl[s];
        if (w && (w.dead || w.minZ > 200 || oc.waves.indexOf(w) < 0)) { w._ws = undefined; sl[s] = null; }
      }
      const cand = oc.waves.filter((w) => w._ws === undefined && !w.dead && w.minZ <= 200 && w.minZ > -330).sort((a, b) => b.minZ - a.minZ);
      for (const w of cand) { const s = sl.indexOf(null); if (s < 0) break; sl[s] = w; w._ws = s; }
    }
    gridK(i, z) { // nearest heightfield vertex in column i
      let j = zRowIndex(z); if (j >= NZ) j = NZ - 1;
      if (j > 0 && z - zRows[j - 1] < zRows[j] - z) j--;
      return j * NX + i;
    }
    updateWaves(dt, camPos) {
      const NS = this.NS, SEG = this.SEG, NSL = this.WSL;
      const P = this.wvPos, N = this.wvNrm, act = this.wvAct;
      const sD = this._sD, sY = this._sY, sT = this._sT, sI = this._sI, sL = this._sL, sA = this._sA;
      const fd = this._fd, fy = this._fy, NFT = fd.length;
      const TUBE = S.TUBE_PH, COLL = S.COLL_PH, PI = Math.PI;
      const t = this.time;
      this._wvFrame = (this._wvFrame || 0) + 1; // one count per frame: far slots alternate frames
      const qS = this._qS || (this._qS = new Float32Array(NX)), dScale = S.getDepthScale();
      const aT = this.wvT, aI = this.wvIn, aF = this.wvFace, aTh = this.wvThin, aFo = this.wvFoam, aDe = this.wvDepth, aWe = this.wvWet, aFl = this.wvFlow;
      const gDepth = this.wDepth, gFoam = this.wFoam, gWet = this.wWet;
      const o = this._ho || (this._ho = [0, 0]);
      const herm = (ax, ay, mx0, my0, bx, by, mx1, my1, u, o) => {
        const u2 = u * u, u3 = u2 * u, h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
        o[0] = h00 * ax + h10 * mx0 + h01 * bx + h11 * mx1; o[1] = h00 * ay + h10 * my0 + h01 * by + h11 * my1; return o;
      };
      for (let sl = 0; sl < NSL; sl++) {
        const w = this.wvSlots[sl], base = sl * NX;
        // a wave far from the camera is refreshed every other frame (it barely moves on screen)
        if (w && camPos) {
          const cc = clamp(Math.round(camPos.x - S.COLX0), 0, S.NCOL - 1);
          if (w.colOk[cc] && Math.abs(w.colZ[cc] - camPos.z) > 150 && act[base] !== 2 && ((this._wvFrame + sl) & 1)) continue;
        }
        if (!w) {
          if (act[base] !== 2) { for (let i = 0; i < NX; i++) { act[base + i] = 0; for (let s = 0; s < NS; s++) P[((base + i) * NS + s) * 3 + 1] = -60; } act[base] = 2; }
          continue;
        }
        // the lip's throw may only grow gradually along the crest away from the unbroken
        // shoulder (a funnel-shaped mouth ~8 m long), so the pitching crest flows out of the face
        for (let i = 0; i < NX; i++) {
          const c = Math.round(WX0 + i * WDX - S.COLX0);
          qS[i] = (c < 0 || c >= S.NCOL || !w.colOk[c] || w.colAge[c] < 0) ? 0 : clamp(w.colAge[c] / (w.colTi[c] * 1.7), 0, 1);
        }
        // (the mouth scales with the wave: ~8 m long on a 4.5 m wave, longer on bigger ones)
        const dqOf = (i) => { const c = clamp(Math.round(WX0 + i * WDX - S.COLX0), 0, S.NCOL - 1); return 0.13 * WDX * clamp(4.5 / Math.max(1, w.colHb[c]), 0.3, 1); };
        for (let i = 1; i < NX; i++) qS[i] = Math.min(qS[i], qS[i - 1] + dqOf(i));
        for (let i = NX - 2; i >= 0; i--) qS[i] = Math.min(qS[i], qS[i + 1] + dqOf(i));
        const col = (i) => {
          const kk = base + i;
          const x = WX0 + i * WDX, c = Math.round(x - S.COLX0);
          act[kk] = 0; this.wvLipW[kk] = 0; this.wvLand[kk] = 0; this.wvLipY[kk] = 0; this.wvD0[kk] = 0;
          if (c < 0 || c >= S.NCOL || !w.colOk[c] || w.colH[c] < 0.02) return;
          act[kk] = 1;
          const H = w.colH[c], Hw = w.colHw[c], age = w.colAge[c], zc = w.colZ[c], nzc = Math.max(0.3, w.colDz[c]);
          const tImp = w.colTi[c] || 0.9;
          const prof = S.profileParams(H, w.colL[c], w.colR[c], age, Hw, w.colTi[c], w.colSE[c]);
          const wb = prof.wb, wf = prof.wf;
          const sh = (d) => S.shape(d, H, wb, wf, prof.n, prof.nb, prof.cc, prof.p, prof.ov);
          // ---- lip state (q = how far the lip has been thrown, 0 = still the open face)
          let Hb = H, Hv = H, q = 0, on = 0, W = 0, dT = 0, yT = H;
          const broken = age >= 0;
          if (broken && w.colHb[c] > 0.6) {
            const ph = age / tImp;
            Hb = w.colHb[c];
            if (ph < COLL) {
              const plunge = clamp((w.colXi[c] - 0.2) / 0.6, 0.3, 1); // Iribarren -> plunging intensity
              const fun = 1 - 0.4 * sstep(TUBE - 1.5, COLL, ph); // funnel: narrows down the whitewater
              Hv = Math.max(H, Math.min(Hb * fun, 1.25 * H)); // crest feeding the lip: the barrel shrinks as the wave loses energy
              const shoal = sstep(0.12, 0.35, this.wDepth[this.gridK(i, zc)] * dScale / Math.max(0.5, Hv)); // fades where the bore runs into the shallows (real depth: the reef scales with big swells)
              const settle = sstep(COLL - 1.2, COLL, ph); // the barrel holds over the whitewater, then folds into the bore
              on = sstep(0.02, 0.15, ph) * shoal * (1 - settle);
              q = qS[i] * on;
              // a heavy reef wave throws its lip right out to the lower face (~1.6 Hb out);
              // the lip is never quite even along the crest
              W = Hv * 1.6 * (0.85 + 0.25 * plunge) * (1 + 0.05 * q * Math.sin(x * 0.31 + age * 0.7));
              dT = (0.06 * Hv + 0.14 * Hv * q) * on;
              yT = lerp(H, Hv * (1 + 0.10 * q), on);
              this.wvLipW[kk] = W; this.wvLand[kk] = dT + W; this.wvLipY[kk] = yT;
            }
          }
          // ---- the cross-section, as smooth curves (cubic Hermite pieces with matched tangents,
          // so there are no kinks): A = top of the wave, Tp = tip of the lip, C = the top of the
          // tube under A (inset by the lip's thickness), R = where the tube's back wall leaves the
          // open face (below R the surface is exactly the face the rider surfs).
          // The lip's flight is ballistic: out ~ q, down ~ q^2; its tip turns from pointing
          // forward to pointing down and hooks a little back under itself as it lands.
          const out = q * (1.2 - 0.2 * q), dTip = dT + W * out;
          // early on the lip angles a little down toward the face (~20 deg) instead of flying out
          // level; by q ~0.6 this has gone and the throw is exactly as before
          const early = 1 - sstep(0, 0.6, q);
          const yTip = Math.max(Math.max(0, sh(dTip)) + 0.02, yT * (1 - q * q) - W * out * 0.36 * early);
          const phi = -0.35 * early - 0.5 * PI * 1.12 * Math.pow(q, 1.3), tpx = Math.cos(phi), tpy = Math.sin(phi);
          const thk = sstep(0, 0.25, q), th0 = Hv * (0.05 + 0.20 * q) * thk;
          const wq = sstep(0, 0.2, q); // 0: plain face (unbroken), 1: the full breaking section
          for (let k = 0; k < NFT; k++) { fd[k] = wf * 0.95 * Math.pow(k / (NFT - 1), 1.3); fy[k] = sh(fd[k]); }
          const faceAt = (yy) => { // the face is monotonic: invert it from the table
            if (yy >= fy[0]) return 0;
            for (let k = 1; k < NFT; k++) if (fy[k] <= yy) { const a = (fy[k - 1] - yy) / Math.max(1e-6, fy[k - 1] - fy[k]); return fd[k - 1] + (fd[k] - fd[k - 1]) * a; }
            return fd[NFT - 1];
          };
          const yR = 0.55 * H, dR = faceAt(yR);
          const sR = Math.max(0.05, (sh(dR - 0.05) - sh(dR + 0.05)) / 0.1); // face slope at R
          const yC = yT - th0, dC = dT + 0.25 * (dTip - dT); // the tube's ceiling peaks a little out under the lip
          const Lo = Math.hypot(dTip - dT, yTip - yT) * 1.15, Lc = Math.hypot(dTip - dC, yTip - yC) * 1.15;
          const lR = 1 / Math.hypot(1, sR), Lr = Math.hypot(dC - dR, yC - yR) * 1.5; // long tangents: the back wall stands up and rounds over into the ceiling
          const dB = Math.max(-0.8 * wb, -Math.max(1.5, 0.5 * Hv, 4 * (yT - H))), yB = sh(dB), sB = (sh(dB + 0.05) - sh(dB - 0.05)) / 0.1, lB = 1 / Math.hypot(1, sB), Lb = Math.hypot(dT - dB, yT - sh(dB)) * 1.1;
          let s = 0;
          const put = (pd, py, ld, ly, tt, ink, part) => { sD[s] = pd + (ld - pd) * wq; sY[s] = py + (ly - py) * wq; sT[s] = tt; sI[s] = ink; sL[s] = part; s++; };
          // back: root -> top of the wave (rounding over into the lip once it pitches)
          for (let k = 0; k < SEG.NB; k++) {
            const u = k / (SEG.NB - 1), db = -wb * Math.pow(1 - u, 1.5);
            const yb = sh(db);
            if (db <= dB || wq === 0) put(db, yb, db, yb, 0, 0, 0);
            else { herm(dB, yB, Lb * lB, Lb * sB * lB, dT, yT, Lb, 0, (db - dB) / -dB, o); put(db, yb, o[0], o[1], 0, 0, 0); }
          }
          // outside of the lip: top -> tip
          for (let k = 1; k <= SEG.NO; k++) { const u = k / SEG.NO; if (wq > 0) herm(dT, yT, Lo, 0, dTip, yTip, Lo * tpx, Lo * tpy, u, o); put(0, H, o[0], o[1], u, 0, 1); }
          // underside of the lip (the barrel ceiling): tip -> top of the tube
          const cover = sstep(0.15, 0.8, q);
          // (it meets the tip at an angle from the inside, so the lip has a rounded edge and
          // the underside can never bulge out through the outer surface near the tip)
          const dlt = 0.5 * thk, cpx = Math.cos(phi + dlt), cpy = Math.sin(phi + dlt);
          for (let k = 0; k < SEG.NC; k++) { const u = 1 - k / SEG.NC; if (wq > 0) herm(dC, yC, Lc, 0, dTip, yTip, Lc * cpx, Lc * cpy, u, o); put(0, H, o[0], o[1], u, cover, 1); }
          // back wall of the tube: top of the tube -> R, curling from the ceiling down into the face
          for (let k = 0; k < SEG.NI; k++) {
            const u = k / (SEG.NI - 1), yp = H - (H - yR) * Math.pow(u, 0.9);
            if (wq > 0) herm(dR, yR, -Lr * lR, Lr * sR * lR, dC, yC, Lr, 0, 1 - u, o);
            put(faceAt(yp), yp, o[0], o[1], 0, cover * 0.8 * Math.pow(sstep(0.15, 1.0, 1 - u), 1.5), 2);
          }
          // lower face (the floor of the tube) out to the toe
          for (let k = 1; k <= SEG.NT; k++) { const dd = dR + (wf - dR) * Math.pow(k / SEG.NT, 1.25), yy = sh(dd); put(dd, yy, dd, yy, 0, 0, 0); }
          this.wvD0[kk] = dR;
          // flow coordinate (m along the surface, increasing the way the water moves relative
          // to the wave): up the face, over the crest and out to the tip of the lip; down the back
          sA[0] = 0;
          for (let k = 1; k < NS; k++) { const ex = sD[k] - sD[k - 1], ey = sY[k] - sY[k - 1]; sA[k] = sA[k - 1] + Math.sqrt(ex * ex + ey * ey); }
          const iTop = SEG.NB - 1, iTip = SEG.NB + SEG.NO - 1, iIn = iTip + 1 + SEG.NC;
          const aTop = sA[iTop], aTip = sA[iTip] - aTop, aIn = sA[iIn];
          // shading inputs
          const thinK = broken ? 1 - sstep(0, 1.6 * tImp, age) : w.colR[c] * w.colR[c];
          const thinH = clamp(H / 1.2, 0, 1), Hn = 1 / Math.max(0.5, Hv), tipK = sstep(0.05, 0.3, q), lipFoam = 1 - sstep(0, 0.2, q);
          let gj = 0; const cA = x * 0.7 + t * 2.1, cB = x * 0.2 - t * 1.7, wtp = waveTaper(x, zc), edgeX = x < WX0 + 4 || x > WX1 - 4;
          for (let k = 0; k < NS; k++) {
            const v = (kk * NS + k), dd = sD[k];
            const z = zc + dd / nzc;
            if (k === 0) gj = Math.min(NZ - 1, zRowIndex(z));
            while (gj < NZ - 1 && zRows[gj] < z) gj++;
            while (gj > 0 && zRows[gj - 1] >= z) gj--;
            const gk = (gj > 0 && z - zRows[gj - 1] < zRows[gj] - z ? gj - 1 : gj) * NX + i;
            const lipPart = sL[k] === 1;
            let y = sY[k] * wtp;
            const dep = gDepth[gk];
            if (!lipPart) y += 0.035 * fsin(cA + z * 0.3) + 0.03 * fsin(z * 0.9 + cB); // same chop as the flat sea
            // where the water runs out onto the sand the wave (lip included) flattens to nothing
            if (dep < 0.05) y = Math.max(y, 0) * clamp(dep * 10 + 0.5, 0, 1) - (dep < 0 ? 0.3 : 0);
            if (edgeX || z < zRows[0] + 20) { const ek = edgeK(x, z); if (ek < 1) y = FAR_Y + (y - FAR_Y) * ek; }
            P[v * 3] = x; P[v * 3 + 1] = y; P[v * 3 + 2] = z;
            aT[v] = sT[k] * tipK; aI[v] = sI[k];
            const fc = sY[k] * Hn * (dd < 0 && !lipPart ? 0.75 : 1); aF[v] = fc < 0 ? 0 : fc > 1.2 ? 1.2 : fc;
            aTh[v] = thinK > 0 && dd > -0.8 && dd < wf * 0.55 ? thinK * Math.max(0, 1 - Math.abs(dd + 0.1) / (wf * 0.6)) * thinH : 0;
            aFo[v] = gFoam[gk] * (lipPart ? lipFoam : 1);
            aDe[v] = dep; aWe[v] = lipPart ? 0 : gWet[gk];
            aFl[v] = k <= iTop ? aTop - sA[k] : k <= iTip ? sA[k] - aTop : k < iIn ? aTip * sT[k] : aIn - sA[k];
          }
        };
        // columns far from the camera: compute every other one and average the ones between
        const cx = camPos ? camPos.x : 0, cz = camPos ? camPos.z : 0, NV1 = NS;
        const far = (i) => { const c = clamp(Math.round(WX0 + i * WDX - S.COLX0), 0, S.NCOL - 1); return Math.abs(WX0 + i * WDX - cx) + Math.abs(w.colZ[c] - cz) > 110; };
        for (let i = 0; i < NX; i++) if (!(i & 1) || i === NX - 1 || !far(i)) col(i); else act[base + i] = 3;
        for (let i = 1; i < NX - 1; i += 2) {
          const kk = base + i; if (act[kk] !== 3) continue;
          const ci = Math.round(WX0 + i * WDX - S.COLX0);
          if (!act[kk - 1] || !act[kk + 1] || ci < 0 || ci >= S.NCOL || !w.colOk[ci] || w.colH[ci] < 0.02) { col(i); continue; } // only fill real wave columns
          act[kk] = 1;
          const a = (kk - 1) * NV1, b = (kk + 1) * NV1, d = kk * NV1;
          for (let s = 0; s < NV1; s++) {
            for (let e = 0; e < 3; e++) { P[(d + s) * 3 + e] = 0.5 * (P[(a + s) * 3 + e] + P[(b + s) * 3 + e]); N[(d + s) * 3 + e] = 0.5 * (N[(a + s) * 3 + e] + N[(b + s) * 3 + e]); }
            aT[d + s] = 0.5 * (aT[a + s] + aT[b + s]); aI[d + s] = 0.5 * (aI[a + s] + aI[b + s]); aF[d + s] = 0.5 * (aF[a + s] + aF[b + s]);
            aTh[d + s] = 0.5 * (aTh[a + s] + aTh[b + s]); aFo[d + s] = 0.5 * (aFo[a + s] + aFo[b + s]); aDe[d + s] = 0.5 * (aDe[a + s] + aDe[b + s]);
            aWe[d + s] = 0.5 * (aWe[a + s] + aWe[b + s]); aFl[d + s] = 0.5 * (aFl[a + s] + aFl[b + s]);
          }
          this.wvLipW[kk] = 0.5 * (this.wvLipW[kk - 1] + this.wvLipW[kk + 1]); this.wvLand[kk] = 0.5 * (this.wvLand[kk - 1] + this.wvLand[kk + 1]);
          this.wvLipY[kk] = 0.5 * (this.wvLipY[kk - 1] + this.wvLipY[kk + 1]); this.wvD0[kk] = 0.5 * (this.wvD0[kk - 1] + this.wvD0[kk + 1]);
        }
        act[base] = act[base] === 2 ? 0 : act[base];
        // normals from the mesh itself (smooth shading across the whole surface)
        for (let i = 0; i < NX; i++) {
          const kk = base + i; if (!act[kk]) continue;
          const i0 = i > 0 && act[kk - 1] ? i - 1 : i, i1 = i < NX - 1 && act[kk + 1] ? i + 1 : i;
          for (let s = 0; s < NS; s++) {
            const v = kk * NS + s;
            let s0 = s, s1 = s, tx = 0, ty = 0, tz = 0;
            for (let e = 1; e < 5; e++) {
              s0 = Math.max(0, s - e); s1 = Math.min(NS - 1, s + e);
              const a = (kk * NS + s0) * 3, b = (kk * NS + s1) * 3;
              tx = P[b] - P[a]; ty = P[b + 1] - P[a + 1]; tz = P[b + 2] - P[a + 2];
              if (tx * tx + ty * ty + tz * tz > 1e-4) break;
            }
            let ux = 1, uy = 0, uz = 0;
            if (i0 !== i1) {
              const a = ((base + i0) * NS + s) * 3, b = ((base + i1) * NS + s) * 3;
              ux = P[b] - P[a]; uy = P[b + 1] - P[a + 1]; uz = P[b + 2] - P[a + 2];
            }
            // n = Ts x Ti, oriented to the air side of the section (left of travel in (d, y))
            let nx = ty * uz - tz * uy, ny = tz * ux - tx * uz, nz = tx * uy - ty * ux;
            const rx = 0, ry = tz, rz = -ty;
            if (nx * rx + ny * ry + nz * rz < 0) { nx = -nx; ny = -ny; nz = -nz; }
            let l = Math.sqrt(nx * nx + ny * ny + nz * nz);
            if (l < 1e-6) { nx = rx; ny = ry; nz = rz; l = Math.sqrt(nx * nx + ny * ny + nz * nz); if (l < 1e-6) { nx = 0; ny = 1; nz = 0; l = 1; } }
            N[v * 3] = nx / l; N[v * 3 + 1] = ny / l; N[v * 3 + 2] = nz / l;
          }
        }
        // columns with no wave collapse onto the nearest live column: degenerate, invisible
        let last = -1; const near = this._near || (this._near = new Int32Array(NX));
        for (let i = 0; i < NX; i++) { if (act[base + i]) last = i; near[i] = last; }
        last = -1;
        for (let i = NX - 1; i >= 0; i--) {
          if (act[base + i]) { last = i; continue; }
          const l = near[i], r = last;
          const src = l < 0 ? r : r < 0 ? l : (i - l <= r - i ? l : r);
          for (let s = 0; s < NS; s++) {
            const d = ((base + i) * NS + s) * 3;
            if (src >= 0) { const so = ((base + src) * NS + s) * 3; P[d] = P[so]; P[d + 1] = P[so + 1]; P[d + 2] = P[so + 2]; }
            else { P[d] = 0; P[d + 1] = -60; P[d + 2] = 0; }
          }
        }
      }
      // upload only the slots in use (they are filled from slot 0 up)
      let hi = 0; for (let sl = 0; sl < NSL; sl++) if (this.wvSlots[sl] || this._wvLive > sl) hi = sl + 1;
      this._wvLive = 0; for (let sl = 0; sl < NSL; sl++) if (this.wvSlots[sl]) this._wvLive = sl + 1;
      const at = this.waveGeo.attributes, nv = hi * NX * NS;
      this.waveGeo.setDrawRange(0, hi * (NX - 1) * (NS - 1) * 6); // only draw the slots in use
      for (const nm of ['position', 'normal', 'aFoam', 'aDepth', 'aThin', 'aWet', 'aFace', 'aT', 'aIn', 'aFlow']) {
        const a = at[nm]; a.updateRange.offset = 0; a.updateRange.count = nv * a.itemSize; a.needsUpdate = nv > 0;
      }
    }

    buildFoam() {
      // Whitewater as a solid rolling wall: for every broken column a cross-section
      // that rises out of the water at the bore front, rolls over a lumpy top and
      // tapers into the foam trail behind.  Shaded flat (chunky), churned by noise.
      const FS = this.FS = 14, NSL = this.FSLOTS = 4; // one strip per wave slot (several bores can be alive)
      const n = NX * FS * NSL;
      this.foamPos = new Float32Array(n * 3); this.foamA = new Float32Array(n); this.foamH = new Float32Array(n);
      const idx = [];
      for (let sl = 0; sl < NSL; sl++) for (let i = 0; i < NX - 1; i++) for (let s = 0; s < FS - 1; s++) {
        const a = (sl * NX + i) * FS + s, b = a + 1, c = a + FS, d = c + 1; idx.push(a, b, c, b, d, c);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(this.foamPos, 3).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute('aA', new THREE.BufferAttribute(this.foamA, 1).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute('aH', new THREE.BufferAttribute(this.foamH, 1).setUsage(THREE.DynamicDrawUsage));
      g.setIndex(idx);
      const mat = new THREE.ShaderMaterial({
        side: THREE.DoubleSide, uniforms: this.waterUniforms, extensions: { derivatives: true },
        vertexShader: `attribute float aA; attribute float aH; varying float vA; varying float vH; varying vec3 vW;
          void main(){ vA=aA; vH=aH; vec4 wp=modelMatrix*vec4(position,1.0); vW=wp.xyz; gl_Position=projectionMatrix*viewMatrix*wp; }`,
        fragmentShader: `precision highp float; uniform vec3 uSun; uniform vec3 uCam; uniform float uTime; uniform vec3 uHorizon; uniform float uFogNear; uniform float uFogFar;
          varying float vA; varying float vH; varying vec3 vW; ${FRAG_COMMON}
          void main(){
            // churning whitewater: solid clumps of foam that roll and boil, with only a thin
            // dithered fringe around them (not an even see-through curtain)
            float nz = vnoise(vec2(vW.x * 0.8 + vW.z * 0.5, vW.y * 1.1 - uTime * 1.6)) * 0.5
                     + vnoise(vW.xz * 2.1 + vec2(uTime * 0.4, -uTime * 1.1)) * 0.3
                     + vnoise(vW.xy * 4.7 + uTime * 0.9) * 0.2;
            float a = smoothstep(0.40, 0.58, vA * (0.5 + 0.95 * nz));
            if (vA < 0.03 || a < bayer4(gl_FragCoord.xy) * 0.96 + 0.02) discard;
            vec3 n = normalize(cross(dFdx(vW), dFdy(vW))); vec3 v = normalize(uCam - vW); if (dot(n, v) < 0.0) n = -n;
            float lit = 0.62 + 0.38 * max(0.0, dot(n, normalize(uSun + vec3(0.0, 0.6, 0.0))));
            // aerated water: bright where it faces up / the sky, blue-grey in its own shadow
            // and near the base where it is mixed with green water
            float baseK = smoothstep(0.0, 0.55, vH);
            vec3 c = mix(vec3(0.50, 0.68, 0.72), vec3(0.98, 0.99, 1.0), lit * (0.55 + 0.45 * baseK));
            c *= 0.80 + 0.30 * smoothstep(0.25, 0.85, nz) + 0.08 * vnoise(vW.xy * 9.0 - uTime * 2.0); // boiling, mottled foam
            c = mix(c, vec3(0.30, 0.62, 0.64), (1.0 - baseK) * 0.35);
            float dist = length(uCam - vW); c = mix(c, uHorizon, smoothstep(uFogNear, uFogFar, dist));
            gl_FragColor = vec4(posterize(c, 9.0), 1.0); }`,
      });
      const m = new THREE.Mesh(g, mat); m.frustumCulled = false; this.scene.add(m);
      this.foamGeo = g; this.foamMesh = m;
    }

    // ------------------------------------------------------------ per frame
    updateWater(dt) {
      const oc = this.ocean;
      const pos = this.waterGeo.attributes.position.array, nrm = this.waterGeo.attributes.normal.array;
      const eta = this.wEta, thin = this.wThin, foam = this.wFoam, face = this.wFace;
      eta.fill(0); thin.fill(0); face.fill(0);
      const fdec = Math.exp(-dt / 4.5);
      for (let k = 0; k < NV; k++) foam[k] *= fdec;
      for (const w of oc.waves) {
        if (w.minZ > 200) continue;
        for (let i = 0; i < NX; i++) {
          const x = WX0 + i * WDX; const c = Math.round(x - S.COLX0);
          if (c < 0 || c >= S.NCOL || !w.colOk[c]) continue;
          const H = w.colH[c]; const Hw = w.colHw[c];
          if (H < 0.02 && Hw < 0.05) continue;
          const zc = w.colZ[c], L = w.colL[c], age = w.colAge[c], r = w.colR[c];
          const p = S.profileParams(H, L, r, age, Hw, w.colTi[c], w.colSE[c]);
          const nz = Math.max(0.3, w.colDz[c]);
          const zA = zc - p.wb / nz, zB = zc + p.wf / nz;
          let j = zRowIndex(zA);
          const broken = age >= 0;
          const diss = w.colDiss[c];
          const meshed = w._ws !== undefined; // drawn by its own wave mesh: just sink the sea under it
          for (; j < NZ && zRows[j] <= zB; j++) {
            const d = (zRows[j] - zc) * nz;
            const k = j * NX + i;
            if (meshed) {
              if (H >= 0.02) eta[k] -= 0.06 * sstep(-p.wb, -0.75 * p.wb, d) * (1 - sstep(0.75 * p.wf, p.wf, d));
            } else {
            const e = S.shape(d, H, p.wb, p.wf, p.n, p.nb, p.cc, p.p, p.ov) * waveTaper(x, zc);
            eta[k] += e;
            if (H > 0.3) face[k] = Math.max(face[k], d > 0 ? e / H : 0.75 * e / H);
            // thin, lit water near the top of a steep face; it carries on into the pitching
            // section (fading as the lip throws over it) so the shading doesn't seam at the peel
            const thinK = broken ? 1 - sstep(0, 1.6 * (w.colTi[c] || 0.9), age) : r * r;
            if (thinK > 0 && d > -0.8 && d < p.wf * 0.55) thin[k] = Math.max(thin[k], thinK * (1 - Math.abs(d + 0.1) / (p.wf * 0.6)) * clamp(H / 1.2, 0, 1));
            }
            if (broken) {
              // foam: bore front and trail
              const front = d > -1.5 && d < p.wf + 0.3 ? 1 : 0;
              const trail = d < 0 ? Math.exp(d / (6 + age * 2)) : 0;
              const add = (front * clamp(Hw * 0.6 + diss * 0.4, 0, 1.5) + trail * clamp(Hw, 0, 2) * 0.08) * dt * 1.6;
              foam[k] = Math.min(1.1, foam[k] + add);
            }
          }
        }
      }
      // lagoon chop + tiny ripples so flat water isn't dead
      const t = this.time;
      const s1 = Math.sin(t * 2.1), c1 = Math.cos(t * 2.1), s2 = Math.sin(t * 1.7), c2 = Math.cos(t * 1.7);
      const S1 = this.wS1, C1 = this.wC1, S2 = this.wS2, C2 = this.wC2, EK = this.wEk, LD = this.wLand, DE = this.wDepth, FL = this.wFlow;
      for (let k = 0; k < NV; k++) {
        let e = eta[k];
        const ld = LD[k];
        if (ld >= 0) e = (e > 0 ? e : 0) * ld;
        // 0.035 sin(a1 + 2.1t) + 0.03 sin(a2 - 1.7t)
        e += S1[k] * c1 + C1[k] * s1 + S2[k] * c2 - C2[k] * s2;
        const ek = EK[k]; if (ek < 1) e = FAR_Y + (e - FAR_Y) * ek;
        pos[k * 3 + 1] = DE[k] < 0 ? e - 0.3 : e;
        FL[k] = face[k] * 4;
      }
      // normals by finite differences (row by row, flat indexing)
      for (let j = 0; j < NZ; j++) {
        const j0 = j > 0 ? j - 1 : j, j1 = j < NZ - 1 ? j + 1 : j;
        const izr = 1 / (zRows[j1] - zRows[j0]);
        const row = j * NX, r0 = j0 * NX, r1 = j1 * NX;
        for (let i = 0; i < NX; i++) {
          const i0 = i > 0 ? i - 1 : i, i1 = i < NX - 1 ? i + 1 : i;
          const hx = (pos[(row + i1) * 3 + 1] - pos[(row + i0) * 3 + 1]) / ((i1 - i0) * WDX);
          const hz = (pos[(r1 + i) * 3 + 1] - pos[(r0 + i) * 3 + 1]) * izr;
          const l = 1 / Math.sqrt(hx * hx + 1 + hz * hz), k3 = (row + i) * 3;
          nrm[k3] = -hx * l; nrm[k3 + 1] = l; nrm[k3 + 2] = -hz * l;
        }
      }
      const at = this.waterGeo.attributes;
      at.position.needsUpdate = true; at.normal.needsUpdate = true; at.aFoam.needsUpdate = true; at.aThin.needsUpdate = true; at.aFace.needsUpdate = true; at.aFlow.needsUpdate = true;
    }

    updateLipAndWhitewater(dt, camPos) {
      const oc = this.ocean;
      const FS = this.FS, fp = this.foamPos, fa = this.foamA, fh = this.foamH; fa.fill(0);
      const T = this.time;
      const rnd = Math.random;
      for (const w of oc.waves) {
        if (w.minZ > 200) continue;
        if (w._slot === undefined) w._slot = (this.slotN = (this.slotN || 0) + 1) % this.FSLOTS;
        const FO = w._slot * NX; // foam strip offset (in columns)
        for (let i = 0; i < NX; i++) {
          const x = WX0 + i * WDX; const c = Math.round(x - S.COLX0);
          if (c < 0 || c >= S.NCOL || !w.colOk[c]) continue;
          const age = w.colAge[c];
          const H = w.colH[c], Hw = w.colHw[c];
          const nx = w.colDx[c], nz = w.colDz[c];
          const zc = w.colZ[c];
          const cc = w.colC[c];
          const wtp = waveTaper(x, zc); if (wtp < 0.05) continue; // the wave tapers off at the ends of the strip
          const dist2 = (x - camPos.x) ** 2 + (zc - camPos.z) ** 2;
          const lod = dist2 > 260 * 260 ? 0.15 : dist2 > 140 * 140 ? 0.4 : 1;
          if (age < 0) {
            // feathering spray off a crest about to pitch (offshore wind blows it back)
            const r = w.colR[c];
            if (r > 0.88 && H > 0.8 && rnd() < (r - 0.88) * 6 * dt * 30 * lod) {
              this.spawn(x + rnd() - 0.5, H * (0.95 + rnd() * 0.1), zc, -nx * 2, 1.5 + rnd() * 2, -nz * (3 + rnd() * 3), 0.35 + rnd() * 0.3, 0.6 + rnd() * 0.5, 0.6, 2, 1.0, 0.4);
            }
            continue;
          }
          const xi = w.colXi[c], Hb = w.colHb[c];
          const plunge = clamp((xi - 0.2) / 0.6, 0.3, 1); // Iribarren -> plunging intensity
          const tImp = w.colTi[c]; // time for the lip to fall; tube open until TUBE_PH, gone by COLL_PH
          const ph = age / tImp; // 0 = starts to pitch, 1 = lip lands, >1 barrel closing
          // the lip itself is part of the wave mesh (updateWaves); read where it lands
          let dLand = 0, lipW = 0, lipY = 0, d0 = 0;
          if (w._ws !== undefined) { const kk = w._ws * NX + i; lipW = this.wvLipW[kk]; dLand = this.wvLand[kk]; lipY = this.wvLipY[kk]; d0 = this.wvD0[kk]; }
          if (lipW > 0) {
            // landing: the curtain hits the flat in front of the wave; spray shoots out low
            // and forward, and a churning foamball fills the back of the tube
            if (ph > 0.9 * 1.7 && ph < 1.3 * 1.7) {
              const nn = (1.2 + 1.5 * plunge) * Hb * dt * 30 * lod;
              for (let qq = 0; qq < nn; qq++) {
                const dd = dLand + (rnd() - 0.3) * 0.6;
                const up = Math.sqrt(2 * 9.81 * Hb * 0.25) * (0.3 + rnd() * 0.7);
                this.spawn(x + rnd() - 0.5, 0.1 + rnd() * 0.2, zc + nz * dd, nx * (cc * 1.1 + rnd() * 2.5), up, nz * (cc * 1.1 + rnd() * 2.5),
                  0.18 + rnd() * 0.2 * Hb, 0.4 + rnd() * 0.4, 0.5, 0, 0.95, 1.2);
              }
            }
            if (ph > 1.05 * 1.7 && ph < S.TUBE_PH && rnd() < 0.8 * lod) {
              const nn = 1 + (rnd() < Hb * 0.3 ? 1 : 0);
              for (let qq = 0; qq < nn; qq++) {
                const dd = d0 + (dLand - d0) * (0.2 + rnd() * 0.6);
                this.spawn(x + rnd() - 0.5, rnd() * Hb * 0.35, zc + nz * dd, nx * cc * (0.9 + rnd() * 0.2), 0.3 + rnd() * 0.8, nz * cc * (0.9 + rnd() * 0.2),
                  0.15 + rnd() * 0.12 * Hb, 0.4 + rnd() * 0.4, 0.3, 1, 0.85 + rnd() * 0.15, 1.0);
              }
            }
          }
          // ---- rolling whitewater wall
          if (Hw > 0.12) {
            const p = S.profileParams(H, w.colL[c], w.colR[c], age, Hw, w.colTi[c], w.colSE[c]);
            const grow = clamp((age - tImp * (S.TUBE_PH - 0.4)) / (tImp * 1.3), 0, 1); // swallows the barrel as it collapses
            const under = lipW > 0 && ph < S.COLL_PH - 0.8; // the foam rolls inside the barrel, spilling out of its mouth
            const top = wtp * (under ? Math.min(Hw, 0.32 * lipY) : Math.min(Hw * 1.05, Hb * 0.95)) * (0.95 + 0.12 * Math.sin(x * 0.9 + T * 1.7) * Math.sin(x * 0.37 - T * 0.6));
            const dc = under ? dLand - 0.35 * lipW : Math.max(p.wf * 0.25 + 0.1, dLand > 0 ? dLand - 0.3 : 0);
            const Rf = under ? 0.35 * lipW + 0.3 + 0.3 * grow : clamp(0.35 + 0.5 * Hw, 0.4, 2.2) * (0.6 + 0.4 * grow);
            const Rb = under ? 0.4 * lipW : 1.2 + 2.4 * Hw;
            const wc = S.shape(0, H, p.wb, p.wf, p.n, p.nb, p.cc, p.p, p.ov);
            for (let q = 0; q < FS; q++) {
              const th = Math.PI * q / (FS - 1);
              const cs = Math.cos(th), sn = Math.sin(th);
              const dd = dc + (cs > 0 ? Rf : Rb) * cs;
              const we = S.shape(dd, H, p.wb, p.wf, p.n, p.nb, p.cc, p.p, p.ov);
              // tumbling lumps travel over the roll (front goes down, top goes forward)
              // big rounded clumps tumbling over and down the front, like a pack of
              // tumbleweeds rolling together (each column's clump has its own phase)
              const ph1 = x * 0.83 + th * 2.6 - T * 4.2, ph2 = x * 0.37 - th * 1.7 + T * 2.3 + Math.sin(x * 0.21) * 2.0;
              const lump = Hw * (0.26 * (Math.pow(Math.abs(Math.sin(ph1)), 0.5) - 0.55) + 0.12 * Math.sin(ph2));
              const prof = cs > 0 ? Math.pow(sn, 0.55) : Math.pow(sn, 1.6);
              const yy = Math.max(we + 0.05, wc + (top * grow - wc) * prof + lump * sn);
              const k = (FO + i) * FS + q;
              fp[k * 3] = x; fp[k * 3 + 1] = yy; fp[k * 3 + 2] = zc + dd / Math.max(0.3, nz); // same mapping as the wave mesh
              fa[k] = clamp((Hw - 0.12) * 2.2, 0, 1) * (under ? 0.65 : 1) * Math.min(1, wtp * 1.5) * (cs < -0.6 ? 1 - (-cs - 0.6) / 0.4 * 0.8 : 1) * Math.min(1, grow * 2);
              fh[k] = clamp((yy - we) / Math.max(0.3, top), 0, 1);
            }
            // tumbling clumps: big foam balls thrown up and forward off the roll as the
            // barrel collapses; they ride along with the wave and fall onto the front
            if (grow > 0.05 && age < tImp * (S.COLL_PH + 4.5) && rnd() < (grow < 1 ? 0.6 : 0.3) * lod * dt * 30) {
              const dd = under ? dLand + rnd() * 0.8 : dc + (rnd() - 0.5) * Rf * 1.4;
              this.spawn(x + rnd() - 0.5, top * (under ? 0.1 + rnd() * 0.5 : 0.55 + rnd() * 0.4), zc + nz * dd,
                nx * cc * (1.0 + rnd() * 0.15), 1.0 + rnd() * 2.2 * Math.sqrt(Hw), nz * cc * (1.0 + rnd() * 0.15),
                0.5 + rnd() * 0.45 * Math.min(2.5, Hw), 0.9 + rnd() * 0.9, 0.05, 1, 0.85 + rnd() * 0.15, 0.15);
            }
            // a little spray and boil off the top of the roll (most of the volume is the mesh)
            const n = Hw * 0.7 * dt * 30 * lod * grow;
            for (let q = 0; q < n; q++) {
              const dd = dc + (rnd() - 0.3) * Rf;
              this.spawn(x + rnd() - 0.5, top * (0.75 + rnd() * 0.35), zc + nz * dd,
                nx * cc * (0.8 + rnd() * 0.4), 0.5 + rnd() * 1.6 * Math.sqrt(Hw), nz * cc * (0.8 + rnd() * 0.4),
                0.25 + rnd() * 0.35 * Math.min(2.2, Hw), 0.5 + rnd() * 0.6, 0.5, 1, 0.9 + rnd() * 0.1, 1.6);
            }
          }
        }
      }
      // inactive columns collapse onto the nearest active column of their strip, so every
      // triangle that touches them is degenerate (no stretched sheets)
      for (let sl = 0; sl < this.FSLOTS; sl++) collapseStrip(fp, fa, sl * NX, NX, FS, 3);
      // integrate particles
      const P = this.pPos, V = this.pVel;
      let n = this.pCount;
      for (let i = 0; i < n; i++) {
        this.pAge[i] += dt;
        const a = this.pAge[i], L = this.pLife[i];
        if (a >= L) { // swap-remove
          n--; this._copyP(n, i); i--; continue;
        }
        const kind = this.pKind[i];
        const drag = this.pDrag[i];
        const gy = kind === 2 ? -4 : -9.81 * 0.75;
        V[i * 3] *= 1 - drag * dt * 0.5; V[i * 3 + 2] *= 1 - drag * dt * 0.5;
        V[i * 3 + 1] = V[i * 3 + 1] * (1 - drag * dt * 0.3) + gy * dt;
        P[i * 3] += V[i * 3] * dt; P[i * 3 + 1] += V[i * 3 + 1] * dt; P[i * 3 + 2] += V[i * 3 + 2] * dt;
        // settle on the water: foam can't sink
        if (P[i * 3 + 1] < 0.05) { P[i * 3 + 1] = 0.05; if (V[i * 3 + 1] < 0) V[i * 3 + 1] *= -0.1; }
        const t = a / L;
        this.pAlpha[i] = t < 0.1 ? t * 10 : t > 0.6 ? (1 - t) / 0.4 : 1;
      }
      this.pCount = n;
      // sizes grow with age (billowing)
      const g = this.partGeo;
      g.setDrawRange(0, n);
      g.attributes.position.needsUpdate = true; g.attributes.aAlpha.needsUpdate = true;
      g.attributes.aSize.needsUpdate = true; g.attributes.aShade.needsUpdate = true;
      const fg = this.foamGeo.attributes; fg.position.needsUpdate = true; fg.aA.needsUpdate = true; fg.aH.needsUpdate = true;
    }
    _copyP(src, dst) {
      if (src === dst) return;
      for (let k = 0; k < 3; k++) { this.pPos[dst * 3 + k] = this.pPos[src * 3 + k]; this.pVel[dst * 3 + k] = this.pVel[src * 3 + k]; }
      this.pSize[dst] = this.pSize[src]; this.pAlpha[dst] = this.pAlpha[src]; this.pShade[dst] = this.pShade[src];
      this.pLife[dst] = this.pLife[src]; this.pAge[dst] = this.pAge[src]; this.pGrow[dst] = this.pGrow[src];
      this.pKind[dst] = this.pKind[src]; this.pDrag[dst] = this.pDrag[src];
    }
    growParticles(dt) {
      for (let i = 0; i < this.pCount; i++) this.pSize[i] += this.pGrow[i] * dt;
    }
    render(dt, camPos) {
      this.time += dt;
      this.waterUniforms.uTime.value = this.time;
      this.waterUniforms.uCam.value.copy(this.camera.position);
      this.skyMesh.position.copy(this.camera.position);
      this.assignWaveSlots();
      this.updateWater(dt);
      this.updateWaves(dt, this.camera.position);
      this.updateLipAndWhitewater(dt, this.camera.position);
      this.growParticles(dt);
      this.updateSky(dt);
      this.three.render(this.scene, this.camera);
    }
  }

  root.SurfRender = { Renderer, WX0, WX1, zRows };
})(typeof window !== 'undefined' ? window : globalThis);
