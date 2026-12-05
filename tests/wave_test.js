require('../src/physics.js'); const S=globalThis.SurfPhys;
const H0=+process.argv[2]||1.5;
console.log('L0',S.L0.toFixed(1),'c deep',S.C_DEEP.toFixed(2),'c(2m)',S.cOf(2).toFixed(2),'c(3m)',S.cOf(3).toFixed(2));
const w=new S.Wave(H0,-660); const dt=1/30;
const brk={}; let t=0;
for(;t<120 && !w.dead;t+=dt){ w.step(dt);
  for(let i=0;i<S.NRAY;i++){ if(w.age[i]>=0 && w.age[i]<dt*1.01){ const x=Math.round(w.x[i]); if(!(x in brk)) brk[x]={t,z:w.z[i],Hb:w.Hb[i],xi:w.xi[i],h:S.depth(w.x[i],w.z[i]),dx:w.dx[i],dz:w.dz[i]}; } } }
const xs=Object.keys(brk).map(Number).sort((a,b)=>a-b);
console.log('break columns',xs.length,'range',xs[0],xs[xs.length-1]);
for(const x of xs.filter(x=>x%8===0 && x>-60 && x<200)){const b=brk[x];console.log(`x=${x} t=${b.t.toFixed(2)} z=${b.z.toFixed(1)} Hb=${b.Hb.toFixed(2)} h=${b.h.toFixed(2)} xi=${b.xi.toFixed(2)} crestAng=${(Math.atan2(b.dx,b.dz)*57.3).toFixed(0)}`);}
// peel rate between x=5 and x=75
const near=(x)=>{let best=null;for(const k of xs){if(best===null||Math.abs(k-x)<Math.abs(best-x))best=k;}return best;};
const a=near(5),b=near(75);console.log('peel x',a,'->',b,'dt',(brk[b].t-brk[a].t).toFixed(2),'rate',((b-a)/(brk[b].t-brk[a].t)).toFixed(2),'m/s');
for(let x=0;x<=90;x+=10){const p=near(x),q=near(x+10);if(brk[p]&&brk[q])console.log(`peel ${x}-${x+10}: ${((q-p)/(brk[q].t-brk[p].t)).toFixed(1)} m/s`);}
