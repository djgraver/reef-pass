require('../src/physics.js'); const S=globalThis.SurfPhys;
const w=new S.Wave(+process.argv[2]||1.5,-660); const dt=1/30;
for(let t=0;t<66 && !w.dead;t+=dt){ w.step(dt);
 if(Math.abs(t%2)<dt && t>44){ let s=`t=${t.toFixed(0)}:`; for(let i=0;i<S.NRAY;i++){const x=w.x[i]; if(Math.abs((x+20)%8)<0.75 && x>-24 && x<70) s+=` [${x.toFixed(0)},${w.z[i].toFixed(0)} a${(Math.atan2(w.dx[i],w.dz[i])*57.3).toFixed(0)} H${w.H[i].toFixed(1)}${w.age[i]>=0?'*':''} h${S.depth(x,w.z[i]).toFixed(1)}]`;} console.log(s);} }
