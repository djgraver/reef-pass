require('../src/physics.js'); const S=globalThis.SurfPhys;
const H0=+(process.argv[2]||1.6), startX=+(process.argv[3]||16), lead=+(process.argv[4]||14);
const oc=new S.Ocean(); oc.waves=[]; oc.nextSpawn=1e9;
const w=new S.Wave(H0,-660); oc.waves.push(w);
const dt=1/60; let t=0;
// run until crest reaches near startX region ~ (breaking zone - lead)
const ci=startX-S.COLX0;
// predicted break z for this column from a dry run
const w2=new S.Wave(H0,-660); let zb=null; for(let tt=0;tt<100;tt+=1/30){w2.step(1/30); if(w2.breakT[ci]>=0){zb=w2.colZ[ci];break;}}
console.log('break z at x',startX,'=',zb&&zb.toFixed(1));
while(w.colZ[ci] < zb-45){ w.step(dt); t+=dt; }
w.resample();
const sf=new S.Surfer(); sf.reset(startX, zb + (+(process.argv[5]||-6))); sf.state='paddle'; sf.psi=0.25; sf.paddling=true;
if(process.env.INJECT){ // run until wave crest is near, then place rider mid-face with speed
  while(true){ w.step(dt); w.resample(); t+=dt; const inf={}; oc.sample(startX, w.colZ[ci]+3, inf); const b=inf.wave; if(b && w.colZ[ci] > zb - +process.env.INJECT) break; }
  w.resample(); const inf={}; const zc=w.colZ[ci]; const nx=w.colDx[ci], nz=w.colDz[ci];
  oc.sample(startX, zc+1, inf); const b=inf.wave; const dd=0.4*b.wf; sf.x=startX+nx*dd; sf.z=zc+nz*dd;
  const tx=nz,tz=-nx, vt=+(process.env.VT||5); sf.vx=b.c*nx+vt*tx; sf.vz=b.c*nz+vt*tz; sf.psi=Math.atan2(sf.vx,sf.vz); sf.state='ride';
  console.log('inject at t',t.toFixed(2),'wf',b.wf.toFixed(2),'c',b.c.toFixed(2),'n',nx.toFixed(2),nz.toFixed(2));
}
let log=[]; let popped=false, end='';
for(let k=0;k<60*30;k++){
  w.step(dt); w.resample(); t+=dt;
  const inf=sf.info; const bw=inf.wave;
  let input={steer:0,weight:0};
  if(sf.state==='paddle'){
    // pop when board moving shoreward near wave speed on the face
    if(bw && bw.d>0 && sf.vz > 0.8*bw.c && !popped){ sf.state='popup'; sf.stateT=0; popped=true; log.push(`POP t=${t.toFixed(2)} vz=${sf.vz.toFixed(2)} c=${bw.c.toFixed(2)} d=${bw.d.toFixed(2)} wf=${bw.wf.toFixed(2)} H=${bw.H.toFixed(2)}`); }
    if(bw && bw.d < -2 && sf.stateT>3){end='missed';break;}
  }
  if(sf.state==='ride' && bw){
    const nx=bw.dx,nz=bw.dz; const tx=nz,tz=-nx;
    const dStar=(+(process.env.DS||0.45))*bw.wf;
    // speed regulation: if column under us already breaking, drive down-line harder (trim)
    if(sf._pd===undefined)sf._pd=bw.d; const dd=(bw.d-sf._pd)/dt; sf._pd=bw.d;
    let beta=Math.asin(S.clamp(bw.c/Math.max(sf.speed,0.1),0,1)) + (+(process.env.KD||1.4))*(dStar-bw.d)/bw.wf - (+(process.env.KV||0.25))*dd;
    beta=S.clamp(beta,-0.9,1.4);
    const hx=tx*Math.cos(beta)+nx*Math.sin(beta), hz=tz*Math.cos(beta)+nz*Math.sin(beta);
    const fx=sf.fx,fz=sf.fz; const hr=-hx*fz+hz*fx; const hf=hx*fx+hz*fz;
    const err=Math.atan2(hr,hf);
    if(process.env.KEYS){ const ph=(sf.rideT%2.0)/2.0; const iy = process.env.KEYS==='r' ? 0 : (ph<0.3?1:(ph>=0.5&&ph<0.8?-1:0));
      let x=tx-iy*nx, z=tz-iy*nz; const l=Math.hypot(x,z); x/=l; z/=l; const v=Math.max(sf.speed,bw.c*1.15); x=x*v+nx*bw.c; z=z*v+nz*bw.c; const m=Math.hypot(x,z); input={dir:{x:x/m,z:z/m}}; }
    else if(process.env.DIR) input={dir:{x:hx,z:hz}}; else input.steer=S.clamp(err*2.2,-1,1);
  }
  sf.step(dt,oc,input);
  if(sf.state==='ride' && bw){
    const age=bw.age; 
    if(age>0.55 && bw.d>-1 && bw.d<bw.wf+1){ end=`engulfed (age ${age.toFixed(2)})`; }
    if(bw.d < -0.35*bw.wb){ end='fell off back'; }
    if(sf.bal>1){ end='balance fall'; }
    if(k%15===0) log.push(`t=${t.toFixed(1)} x=${sf.x.toFixed(1)} z=${sf.z.toFixed(1)} v=${sf.speed.toFixed(1)} d=${bw.d.toFixed(2)}/${bw.wf.toFixed(1)} H=${bw.H.toFixed(2)} age=${bw.age.toFixed(2)} lean=${(sf.lean*57).toFixed(0)} req=${(sf.leanReq*57).toFixed(0)} bal=${sf.bal.toFixed(2)} skid=${sf.skid.toFixed(2)} gn=${sf.gn.toFixed(1)} h=${bw.h.toFixed(1)} r=${bw.r.toFixed(2)}`);
    if(end) break;
  }
}
console.log(log.join('\n')); console.log('END',end||'timeout','rideT',sf.rideT.toFixed(1),'x',sf.x.toFixed(1));
