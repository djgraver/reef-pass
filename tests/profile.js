require('../src/physics.js'); const S=globalThis.SurfPhys;
const oc=new S.Ocean(); oc.waves=[]; oc.nextSpawn=1e9; const w=new S.Wave(1.6,-660); oc.waves.push(w);
const cx=+(process.argv[2]||24); const ci=cx-S.COLX0; const dt=1/30; const snaps=[]; let lastT=-9;
for(let k=0;k<30*100;k++){ w.step(dt); w.resample(); const bt=w.breakT[ci];
  const rel = bt<0 ? null : w.t-bt;
  // snapshot when r crosses thresholds before break, and after
  const r=w.colR[ci];
  if(bt<0 && r>0.5 && w.t-lastT>1.0){ lastT=w.t; snaps.push(['pre r='+r.toFixed(2), w.t]); take(); }
  if(rel!==null && rel>=0 && rel<dt*1.01){ snaps.push(['break',w.t]); take(); }
  if(rel!==null && Math.abs(rel-0.5)<dt*0.51){ snaps.push(['+0.5s',w.t]); take(); break; }
}
function take(){ const zc=w.colZ[ci]; const row=[]; for(let d=-25; d<=8; d+=0.25){ row.push(oc.eta(cx, zc + d/ w.colDz[ci])); } snaps[snaps.length-1].push(row, S.depth(cx,zc), w.colH[ci]); }
console.log(JSON.stringify(snaps.map(s=>({label:s[0],t:s[1],h:s[3],H:s[4],eta:s[2]}))));
