require('../src/physics.js'); const S=globalThis.SurfPhys;
const w=new S.Wave(+process.argv[2]||1.5,-660); const dt=1/30;
const t0=+process.argv[3]||50, t1=+process.argv[4]||66;
for(let t=0;t<t1;t+=dt){ w.step(dt); if(t>t0 && Math.abs(t%2)<dt*1.01){ let s=`t=${t.toFixed(0)}`; for(let x=-60;x<=80;x+=10){const i=x-S.COLX0; s+=` [${x}:z${w.colZ[i].toFixed(0)} H${w.colH[i].toFixed(1)}${w.colAge[i]>=0?'*':''} a${(Math.asin(w.colDx[i])*57.3).toFixed(0)} h${S.depth(x,w.colZ[i]).toFixed(1)}]`;} console.log(s);} }
