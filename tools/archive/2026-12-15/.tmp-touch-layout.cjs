const { chromium } = require('playwright-core');
(async()=>{
 const b=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--use-gl=angle','--use-angle=swiftshader','--enable-webgl','--ignore-gpu-blocklist']});
 for (const viewport of [{width:640,height:360},{width:844,height:390}]) {
  const p=await b.newPage({viewport,hasTouch:true,isMobile:true}); const errors=[];
  p.on('pageerror',e=>errors.push(e.message)); p.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
  await p.goto('http://127.0.0.1:5173/?touch', {waitUntil:'networkidle'}); await p.locator('#btnSandbox').click(); await p.waitForTimeout(500);
  const layout=await p.evaluate(()=>{
   const ids=['joyZone','btnAtk','btnInteract','btnSpray','#bars','#contextHint'];
   const rect=id=>{const e=document.querySelector(id.startsWith('#')?id:'#'+id);const r=e.getBoundingClientRect();return {display:getComputedStyle(e).display,x:Math.round(r.x),y:Math.round(r.y),right:Math.round(r.right),bottom:Math.round(r.bottom),w:Math.round(r.width),h:Math.round(r.height)}};
   return {touch:document.body.classList.contains('touch'),playing:document.body.classList.contains('playing'),controls:Object.fromEntries(ids.map(id=>[id,rect(id)])),width:innerWidth,height:innerHeight};
  });
  const bad=Object.entries(layout.controls).filter(([_,r])=>r.display!=='none'&&(r.x<0||r.y<0||r.right>viewport.width||r.bottom>viewport.height));
  await p.screenshot({path:`.touch-layout-${viewport.width}.png`});
  console.log(JSON.stringify({viewport,layout,bad,errors},null,2)); await p.close();
 }
 await b.close();
})().catch(e=>{console.error(e);process.exitCode=1});
