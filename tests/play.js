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
  await page.goto('http://localhost:8123/'+(opts.page||'index.html'));
  await page.waitForFunction(()=>window.__frames>3,{timeout:120000});
  if(opts.title){ await page.screenshot({path:opts.title}); }
  await page.evaluate((o)=>{ window.__start(); window.__G.cam=o.cam||'follow'; if(o.stance) window.__G.stance=+o.stance; if(o.assist==='0') window.__G.assist=false; },opts);
  await page.waitForTimeout(+(o_wait=opts.wait||800));
  if(opts.lineup){ await page.screenshot({path:opts.lineup}); }
  // pick a set wave
  await page.evaluate((o)=>{
    const G=window.__G; G.takeX=+(o.take||20);
    const S=window.SurfPhys;
    const go=()=>{ const list=window.__incoming().filter(w=>w.isSet||o.any); const w=list.find(w=>{const c=G.takeX-S.COLX0; return w.colZ[c] < -250;}); if(w){ window.__goWave(w); return true;} return false; };
    if(!go()){ const iv=setInterval(()=>{ if(go()) clearInterval(iv); },100); }
    // autopilot: writes keys each frame
    const K=window.__keys; window.__apActive=true;
    function ap(){
      const sf=window.__surfer, bw=sf.info.wave;
      for(const k of ['arrowleft','arrowright','arrowup','arrowdown']) K[k]=false;
      if(sf.state==='ride' && bw && o.noap!=='1'){
        const nx=bw.dx,nz=bw.dz, tx=nz,tz=-nx; const dStar=(+(o.dstar||0.42))*bw.wf;
        if(sf._pd===undefined)sf._pd=bw.d; const dd=(bw.d-sf._pd)*60; sf._pd=bw.d;
        const kd=+(o.kd||1.4), kv=+(o.kv||0.25); let beta=Math.asin(Math.max(0,Math.min(1,bw.c/Math.max(sf.speed,0.1))))+kd*(dStar-bw.d)/bw.wf-kv*dd;
        beta=Math.max(-0.9,Math.min(1.4,beta));
        const hx=tx*Math.cos(beta)+nx*Math.sin(beta), hz=tz*Math.cos(beta)+nz*Math.sin(beta);
        const fx=sf.fx,fz=sf.fz; const hr=-hx*fz+hz*fx, hf=hx*fx+hz*fz; const err=Math.atan2(hr,hf);
        const steer=err*(+(o.ks||2.2)); if(steer>0.25) K['arrowright']=true; else if(steer<-0.25) K['arrowleft']=true;
        K['arrowup']=true;
      }
      requestAnimationFrame(ap);
    } ap();
  },opts);
  const shots=(opts.shots||'').split(',').filter(Boolean).map(Number);
  let si=0; const t0=Date.now(); let lastMode='';
  while(Date.now()-t0 < +(opts.timeout||150000)){
    const st=await page.evaluate(()=>({m:window.__G.mode, rt:window.__G.ride?window.__G.ride.t:0, perf:window.__perf, msg:window.__G.msg, x:window.__surfer.x, v:window.__surfer.speed, st:window.__surfer.state}));
    if(opts.race && st.m==='ride'){ const rc=await page.evaluate(()=>{const w=window.__G.wave; let bx=-99; for(let x=-10;x<70;x++){const c=x-SurfPhys.COLX0; if(w.colAge[c]>=0 && w.colAge[c]<3) bx=Math.max(bx,x);} const s=window.__surfer; return {bx, x:s.x, v:s.speed, d:s.info.wave&&s.info.wave.d/s.info.wave.wf};}); console.log('race t',st.rt.toFixed(1),'rider x',rc.x.toFixed(1),'break x',rc.bx,'v',rc.v.toFixed(1),'u',rc.d&&rc.d.toFixed(2)); }
    if(st.m!==lastMode){ console.log('mode',st.m,'rt',st.rt.toFixed(2),'x',st.x.toFixed(1),'msg',st.msg, JSON.stringify(st.perf)); lastMode=st.m; }
    if(si<shots.length){
      const s=shots[si];
      const hit = s<0 ? (st.m==='paddle' && -s<=1) : (st.m==='ride' && st.rt>=s);
      if(hit){ if(opts.hide){ await page.evaluate((h)=>{ const R=window.__rend; for(const n of h.split('+')){ if(n==='points')R.points.visible=false; if(n==='lip')R.lipGeo&&(R.scene.children.find(c=>c.geometry===R.lipGeo).visible=false); if(n==='water')R.water.visible=false; } },opts.hide); await page.waitForTimeout(100);} await page.screenshot({path:`${opts.out||'/tmp/p'}_${si}.png`}); console.log('shot',si,'rt',st.rt.toFixed(2)); si++; }
    }
    if(st.m==='summary'){ await page.waitForTimeout(400); await page.screenshot({path:`${opts.out||'/tmp/p'}_sum.png`}); break; }
    await page.waitForTimeout(60);
  }
  const fin=await page.evaluate(()=>({sum:window.__G.summary&&{r:window.__G.summary.result,t:window.__G.summary.t,turns:window.__G.summary.turns.length},perf:window.__perf}));
  console.log(JSON.stringify(fin));
  await browser.close();
})();
