const fs=require('fs');let src=fs.readFileSync(__dirname+'/../src/physics.js','utf8');
const args=process.argv.slice(2);const H0=+args[0];
for(const kv of args.slice(1)){const [k,v]=kv.split('=');src=src.replace(new RegExp(k+': [0-9.]+'),k+': '+v);}
eval(src); const S=globalThis.SurfPhys;
const w=new S.Wave(H0,-660); const dt=1/30; const brk={};
for(let t=0;t<120 && !w.dead;t+=dt){ w.step(dt);
  for(let i=0;i<S.NRAY;i++){ if(w.age[i]>=0 && w.age[i]<dt*1.01){ const x=Math.round(w.x[i]); if(!(x in brk)) brk[x]={t,z:w.z[i],Hb:w.Hb[i],xi:w.xi[i],ang:Math.atan2(w.dx[i],w.dz[i])*57.3}; } } }
const out=[];let prev=null,px=0;for(let x=-12;x<=60;x+=4){const b=brk[x]||brk[x+1]||brk[x-1];if(b){
 const es=x>=0?S.REEF.edgeSlope*(x/(x+10)):0; const ea=Math.atan(es)*57.3;
 let along='';if(prev){const dl=Math.hypot(x-px,b.z-prev.z);along=` v${(dl/(b.t-prev.t)).toFixed(1)}`;}
 out.push(`${x}:t${b.t.toFixed(1)} z${b.z.toFixed(0)} H${b.Hb.toFixed(1)} xi${b.xi.toFixed(1)} a${(ea+b.ang).toFixed(0)}${along}`);prev=b;px=x;}}
console.log(args.join(' ')+'\n  '+out.join('\n  '));
