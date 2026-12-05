// usage: node shot.js "<query>" out.png [w h]
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
(async()=>{
  const [q,out,w,h,page_]=process.argv.slice(2);
  const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
  const page=await browser.newPage({viewport:{width:+(w||960),height:+(h||540)}});
  page.on('console',m=>{ if(m.type()==='error'||m.type()==='warning') console.log('CONSOLE',m.type(),m.text().slice(0,300)); });
  page.on('pageerror',e=>console.log('PAGEERROR',e.message));
  await page.route('https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js', r=>r.fulfill({path:'/root/dl/three/package/build/three.min.js',contentType:'application/javascript'}));
  await page.goto('http://localhost:8123/'+(page_||'test.html')+'?'+q);
  await page.waitForFunction(()=>window.__done===true,{timeout:240000});
  const info=await page.evaluate(()=>({pre:window.__prewarmMs,frames:window.__frames,perf:window.__perf}));
  console.log(JSON.stringify(info));
  await page.screenshot({path:out});
  await browser.close();
})();
