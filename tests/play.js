// drive the real game with an in-page autopilot and take screenshots
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
(async()=>{
  const opts=Object.fromEntries(process.argv.slice(2).map(a=>a.split('=')));
  const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
  const page=await browser.newPage({viewport:{width:+(opts.w||960),height:+(opts.h||540)}});
  page.on('console',m=>{ const t=m.text(); if((m.type()==='error'||m.type()==='warning') && !/GPU stall|flatShading|GL Driver/.test(t)) console.log('CONSOLE',m.type(),t.slice(0,300)); if(m.type()==='log') console.log('LOG',t.slice(0,300)); });
  page.on('pageerror',e=>console.log('PAGEERROR',e.message));
  await page.route('https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js', r=>r.fulfill({path:'/root/dl/three/package/build/three.min.js',contentType:'application/javascript'}));
  await page.route(/fonts\.(googleapis|gstatic)/, r=>r.abort());
  if(opts.amp!==undefined) await page.addInitScript((a)=>{ window.AMP_OVR=+a; }, opts.amp);
  if(opts.camf) await page.addInitScript((v)=>{ const [back,side,side0,look]=v.split(',').map(Number); window.__camF={back,side,side0,look}; }, opts.camf);
  // physics overrides for A/B tests: au= (open-face amplitude dispersion), dk= dr= (along-crest speed averaging)
  for(const [k,g] of [['au','AMP_U_OVR'],['dk','DIFF_K_OVR'],['dr','DIFF_R_OVR']]) if(opts[k]!==undefined) await page.addInitScript(([g,v])=>{ window[g]=+v; }, [g,opts[k]]);
  await page.goto('http://localhost:8123/'+(opts.page||'index.html'));
  await page.waitForFunction(()=>window.__frames>3,{timeout:120000});
  if(opts.title){ await page.screenshot({path:opts.title}); }
  if(opts.side) await page.evaluate((side)=>{ window.__camOverride=(c,s)=>{ const r=+side; const rx=-s.fz, rz=s.fx; const D=Math.abs(r); const sg=Math.sign(r); c.position.set(s.x+rx*sg*D+s.fx*0.3, s.y+0.3+D*0.25, s.z+rz*sg*D+s.fz*0.3); c.lookAt(s.x+s.fx*0.1, s.y+(s.state==="ride"?0.7:0.15), s.z+s.fz*0.1); }; },opts.side);
  if(opts.wipe) await page.evaluate(()=>{ const iv=setInterval(()=>{ const G=window.__G; if(G.mode==='ride' && G.ride.t>2){ window.__wipeout('Test wipeout'); clearInterval(iv);} },50); });
  if(opts.wcam) await page.evaluate((m)=>{ window.__camOverride=(c,s)=>{ const bw=s.info.wave; if(!bw) return; const H=Math.max(2,bw.H)*(+m); const n=[bw.dx,bw.dz], t=[bw.dz,-bw.dx];
    c.position.set(s.x+n[0]*2.2*H+t[0]*1.2*H, 0.6*H, s.z+n[1]*2.2*H+t[1]*1.2*H); c.lookAt(s.x-t[0]*0.8*H+n[0]*0.4*H, 0.35*H, s.z-t[1]*0.8*H+n[1]*0.4*H); }; },opts.wcam);
  if(opts.ft) await page.evaluate((ft)=>{ window.__setSetSize(+ft); },opts.ft);
  if(opts.px) await page.evaluate((px)=>{ window.__rend.px=+px; window.__rend.resize(); },opts.px);
  await page.evaluate((o)=>{ window.__start(); window.__G.cam=o.cam||'follow'; if(o.stance) window.__G.stance=+o.stance; if(o.assist==='0') window.__G.assist=false; },opts);
  await page.waitForTimeout(+(o_wait=opts.wait||800));
  if(opts.lineup){ await page.screenshot({path:opts.lineup}); }
  // pick a set wave
  await page.evaluate((o)=>{
    const G=window.__G; G.takeX=+(o.take||20); if(o.lead) window.__leadK=(zb,zs,w)=>(zb-zs)*(+o.lead);
    const S=window.SurfPhys;
    const go=()=>{ const list=window.__incoming().filter(w=>w.isSet||o.any); const w=list.find(w=>{const c=G.takeX-S.COLX0; return w.colZ[c] < -250;}); if(w){ window.__goWave(w); return true;} return false; };
    if(!go()){ const iv=setInterval(()=>{ if(go()) clearInterval(iv); },100); }
    // autopilot: writes keys each frame
    const K=window.__keys; window.__apActive=true;
    // autopilot: picks a heading on the face (speed-matched angle plus a correction toward
    // a target height on the face) and feeds it through the same camera-free heading input
    if(o.keys==='4'){ // sign check: hold RIGHT for 0.6 s after 1 s
      window.__apActive=false; const K=window.__keys; setInterval(()=>{ const G=window.__G; if(G.mode!=='ride'){K['arrowright']=false; return;} const t=G.ride.t; K['arrowright']=t>1&&t<1.6; },30); return; }
    if(o.keys==='2'||o.keys==='3'){ // board-relative keys, human-ish closed loop: look at the heading and where you are on the face
      // keys=3 adds a bottom turn (RIGHT) then a top turn (LEFT) at 1.5 s
      window.__apActive=false; const K=window.__keys; const seq=o.keys==='3';
      setInterval(()=>{ const G=window.__G; const s=window.__surfer; K['arrowleft']=K['arrowright']=K[' ']=false; if(G.mode!=='ride') return; const bw=s.info.wave; if(!bw) return; const t=G.ride.t;
        if(seq && t>1.5 && t<1.9){ K['arrowright']=true; return; } if(seq && t>=1.9 && t<2.7){ K['arrowleft']=true; return; }
        const ang=Math.atan2(s.fx*bw.dz - s.fz*bw.dx, s.fx*bw.dx+s.fz*bw.dz)*57.3, u=bw.d/bw.wf;
        const tg=(+(o.tg||55)) + (u>0.6?25:u<0.25?-25:0); if(ang<tg-6) K['arrowleft']=true; else if(ang>tg+6) K['arrowright']=true; K[' ']=u>0.3&&u<0.6; if(o.hold) K['arrow'+o.hold]=true; },30); return; }
    if(o.keys==='5'){ // proportional trim: point down the line, steer to hold mid-face, weight forward for speed
      window.__apActive=false; const K=window.__keys;
      setInterval(()=>{ const G=window.__G; const s=window.__surfer; K['arrowleft']=K['arrowright']=K['arrowup']=K['arrowdown']=K[' ']=false; if(G.mode!=='ride') return; const bw=s.info.wave; if(!bw) return;
        const ang=Math.atan2(s.fx*bw.dz - s.fz*bw.dx, s.fx*bw.dx+s.fz*bw.dz)*57.3, u=bw.d/bw.wf;
        let tg=Math.max(35,Math.min(115,(+(o.tg||75)) + (+(o.ku||70))*(u-(+(o.u0||0.4))))); if(s.speed < bw.c*(+(o.vk||1.2)) && u<0.7) tg=Math.min(tg,(+(o.tdrop||35)));
        // anticipate: where the heading will be once the current turn rate settles (a human eases off early)
        const yr=(s.yawRate||0)*57.3, side=Math.sign(Math.atan2(s.fx*bw.dz - s.fz*bw.dx, 1e-9)||1);
        const pred=ang + (+(o.ant||0.3))*(window.__lastAng!==undefined? (ang-window.__lastAng)/0.03 : 0); window.__lastAng=ang;
        if(pred<tg-5) K['arrowleft']=true; else if(pred>tg+5) K['arrowright']=true; else if(u>0.2&&u<0.65 && !o.stall) K['arrowup']=true;
        // stall=N: brake (Down) while more than N m ahead of the curl, to get barrelled
        if(o.stall){ const S=window.SurfPhys, W=bw.wave; let cx=null; for(let x=-20;x<140;x++){ if(W.colAge[x-S.COLX0]>=0) cx=x; else if(cx!==null) break; } if(cx!==null && s.x-cx > +o.stall) K['arrowdown']=true; } },30); return; }
    if(o.keys==='1'){ // drive with real key state: hold right, alternate up/down on the face
      window.__apActive=false; const K=window.__keys; setInterval(()=>{ const G=window.__G; const t=G.ride?G.ride.t:0; if(G.mode!=='ride'){K['arrowright']=K['arrowup']=K['arrowdown']=false; return;} K['arrowright']=true; const ph=(t%2.0)/2.0; K['arrowup']=ph<0.3; K['arrowdown']=ph>=0.5&&ph<0.8; },30); return; }
    window.__dirInput=()=>{
      const sf=window.__surfer, bw=sf.info.wave;
      if(sf.state!=='ride' || !bw || o.noap==='1') return null;
      const nx=bw.dx,nz=bw.dz, tx=nz,tz=-nx; const dStar=(+(o.dstar||0.42))*bw.wf;
      const dd=(sf.vx*nx+sf.vz*nz)-bw.c;
      const kd=+(o.kd||1.4), kv=+(o.kv||0.25);
      let beta=Math.asin(Math.max(0,Math.min(1,bw.c/Math.max(sf.speed,0.1))))+kd*(dStar-bw.d)/bw.wf-kv*dd;
      if(o.turns==='1'){ const ph=(window.__G.ride.t%2.4)/2.4; beta += ph<0.5? 0.9 : -0.9; }
      beta=Math.max(-0.9,Math.min(1.4,beta));
      return {x:tx*Math.cos(beta)+nx*Math.sin(beta), z:tz*Math.cos(beta)+nz*Math.sin(beta)};
    };
  },opts);
  const shots=(opts.shots||'').split(',').filter(Boolean).map(Number);
  let si=0; const t0=Date.now(); let lastMode='';
  while(Date.now()-t0 < +(opts.timeout||150000)){
    const st=await page.evaluate(()=>({m:window.__G.mode, rt:window.__G.ride?window.__G.ride.t:0, perf:window.__perf, msg:window.__G.msg, x:window.__surfer.x, v:window.__surfer.speed, st:window.__surfer.state, pt:window.__surfer.stateT}));
    if(opts.trace && (st.m==='paddle'||st.m==='waiting')){ const pc=await page.evaluate(()=>{ const s=window.__surfer, bw=s.info.wave, G=window.__G; const w=G.wave, S=window.SurfPhys, c=Math.round(s.x)-S.COLX0; return {st:s.state, z:s.z, cz:w.colZ[c], H:w.colH[c], h:S.depth(s.x,s.z), d:bw?bw.d:null, wf:bw?bw.wf:null, c:bw?bw.c:null, vn:bw?(s.vx*bw.dx+s.vz*bw.dz):null, slope:s.slope, age:w.colAge[c], caught:G.caught}; }); console.log('P',JSON.stringify(pc,(k,v)=>typeof v==='number'?+v.toFixed(2):v)); }
    if(opts.trace && st.m==='ride'){ const rc=await page.evaluate(()=>{ const s=window.__surfer, bw=s.info.wave; if(!bw) return null; const ang=Math.atan2(s.fx*bw.dz - s.fz*bw.dx, s.fx*bw.dx+s.fz*bw.dz)*57.3; const S=window.SurfPhys, W=bw.wave; let cx=null; for(let x=-20;x<120;x++){ if(W.colAge[x-S.COLX0]>=0) cx=x; else if(cx!==null) break; } return {ang, u:bw.d/bw.wf, v:s.speed, lean:s.lean*57.3, st:s.state, x:s.x, cx, age:bw.age, c:bw.c, H:bw.H, dep:S.depth(s.x,s.z), z:s.z, ti:W.colTi[bw.col], lipT:window.__G.lipT||0}; }); if(rc) console.log('t',st.rt.toFixed(2),'H',rc.H.toFixed(1),'dep',rc.dep.toFixed(1),'z',rc.z.toFixed(0),'ti',rc.ti.toFixed(2),'lipT',rc.lipT.toFixed(2),'heading-vs-shore',rc.ang.toFixed(0),'u',rc.u.toFixed(2),'v',rc.v.toFixed(1),'c',rc.c.toFixed(1),'lean',rc.lean.toFixed(0),'x',rc.x.toFixed(1),'curlX',rc.cx,'age',rc.age.toFixed(2)); }
    if(opts.race && st.m==='ride'){ const rc=await page.evaluate(()=>{const w=window.__G.wave; let bx=-99; for(let x=-10;x<70;x++){const c=x-SurfPhys.COLX0; if(w.colAge[c]>=0 && w.colAge[c]<3) bx=Math.max(bx,x);} const s=window.__surfer; return {bx, x:s.x, v:s.speed, d:s.info.wave&&s.info.wave.d/s.info.wave.wf};}); console.log('race t',st.rt.toFixed(1),'rider x',rc.x.toFixed(1),'break x',rc.bx,'v',rc.v.toFixed(1),'u',rc.d&&rc.d.toFixed(2)); }
    if(st.m!==lastMode){ console.log('mode',st.m,'rt',st.rt.toFixed(2),'x',st.x.toFixed(1),'msg',st.msg, JSON.stringify(st.perf)); lastMode=st.m; }
    if(si<shots.length){
      const s=shots[si];
      const hit = s<0 ? (st.m==='paddle' && st.pt >= -s-1) : (st.m==='ride' && st.rt>=s);
      if(hit){ if(opts.hide){ await page.evaluate((h)=>{ const R=window.__rend; for(const n of h.split('+')){ if(n==='points')R.points.visible=false; if(n==='lip')R.lipGeo&&(R.scene.children.find(c=>c.geometry===R.lipGeo).visible=false); if(n==='water')R.water.visible=false; } },opts.hide); await page.waitForTimeout(100);} if(opts.crop){ await page.screenshot({path:`${opts.out||'/tmp/p'}_${si}.png`, clip: await page.evaluate(()=>{ const s=window.__surfer, c=window.__rend.camera; const v=new THREE.Vector3(s.x,s.y+0.6,s.z).project(c); const W=innerWidth,H=innerHeight; const x=(v.x+1)/2*W, y=(1-v.y)/2*H; return {x:Math.max(0,Math.min(W-320,x-160)), y:Math.max(0,Math.min(H-240,y-120)), width:320, height:240}; })}); } else await page.screenshot({path:`${opts.out||'/tmp/p'}_${si}.png`}); console.log('shot',si,'rt',st.rt.toFixed(2)); si++; }
    }
    if(st.m==='summary'){ await page.waitForTimeout(+(opts.sumwait||400)); await page.screenshot({path:`${opts.out||'/tmp/p'}_sum.png`}); break; }
    await page.waitForTimeout(60);
  }
  const fin=await page.evaluate(()=>({sum:window.__G.summary&&{r:window.__G.summary.result,t:window.__G.summary.t,turns:window.__G.summary.turns.length},perf:window.__perf}));
  console.log(JSON.stringify(fin));
  await browser.close();
})();
