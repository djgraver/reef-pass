// usage: node sweep2.js edgeSlope wall H0
const fs=require('fs');let src=fs.readFileSync(__dirname+'/../src/physics.js','utf8');
const [es,wall,H0]=process.argv.slice(2).map(Number);
src=src.replace(/edgeSlope: [0-9.]+/,'edgeSlope: '+es).replace(/wall: [0-9.]+/,'wall: '+wall);
eval(src); const S=globalThis.SurfPhys;
const w=new S.Wave(H0,-660); const dt=1/30; const brk={};
for(let t=0;t<120 && !w.dead;t+=dt){ w.step(dt);
  for(let i=0;i<S.NRAY;i++){ if(w.age[i]>=0 && w.age[i]<dt*1.01){ const x=Math.round(w.x[i]/2)*2; if(!(x in brk)) brk[x]={t,z:w.z[i],Hb:w.Hb[i],xi:w.xi[i],ang:Math.atan2(w.dx[i],w.dz[i])*57.3}; } } }
const out=[];for(let x=0;x<=80;x+=10){const b=brk[x]||brk[x+2];if(b)out.push(`${x}:t${b.t.toFixed(1)} H${b.Hb.toFixed(1)} a${(Math.atan(es)*57.3+b.ang).toFixed(0)}`);}
console.log(`es=${es} wall=${wall} H0=${H0} | `+out.join(' | '));
