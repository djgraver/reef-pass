require('../src/physics.js'); const S=globalThis.SurfPhys;
const w=new S.Wave(1.5,-660); const dt=1/30;
for(let t=0;t<60;t+=dt){ w.step(dt); if(Math.abs(t%5)<dt*0.99){ let s=`t=${t.toFixed(0)}`; for(let x=-40;x<=80;x+=10){const i=x-S.COLX0; s+=` [${x}: z${w.colZ[i].toFixed(0)} H${w.colH[i].toFixed(2)} dx${w.colDx[i].toFixed(2)}]`;} console.log(s);} }
