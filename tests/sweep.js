require('../src/physics.js'); const S=globalThis.SurfPhys;
const H0=+process.argv[2]||1.5;
const w=new S.Wave(H0,-660); const dt=1/30; const brk={};
for(let t=0;t<120 && !w.dead;t+=dt){ w.step(dt);
  for(let i=0;i<S.NRAY;i++){ if(w.age[i]>=0 && w.age[i]<dt*1.01){ const x=Math.round(w.x[i]/2)*2; if(!(x in brk)) brk[x]={t,z:w.z[i],Hb:w.Hb[i],xi:w.xi[i],ang:Math.atan2(w.dx[i],w.dz[i])*57.3}; } } }
let line='';let prev=null;
for(let x=-20;x<=100;x+=4){const b=brk[x]||brk[x+2];if(!b){line+=`\n x=${x} none`;continue;}
 const edgeAng=Math.atan(S.REEF.edgeSlope)*57.3; const peelA= edgeAng + b.ang; // angle between crest and contour approx
 line+=`\n x=${x} t=${b.t.toFixed(2)} z=${b.z.toFixed(0)} Hb=${b.Hb.toFixed(2)} xi=${b.xi.toFixed(2)} ray=${b.ang.toFixed(0)} peelAng~${peelA.toFixed(0)}`+(prev?` rate=${(4/(b.t-prev.t)).toFixed(1)}`:'');prev=b;}
console.log(line);
