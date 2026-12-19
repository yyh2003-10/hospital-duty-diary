const { chromium } = require('playwright-core');
(async()=>{
 const b=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--use-gl=angle','--use-angle=swiftshader','--enable-webgl','--ignore-gpu-blocklist']});
 const p=await b.newPage({viewport:{width:1280,height:720}}); const errors=[];
 p.on('pageerror',e=>errors.push(e.message)); p.on('console',m=>{if(m.type()==='error') errors.push(m.text())});
 await p.goto('http://127.0.0.1:5173/',{waitUntil:'networkidle'}); await p.locator('#btnSandbox').click(); await p.waitForTimeout(500);
 await p.keyboard.press('t'); await p.waitForTimeout(2200); await p.screenshot({path:'.enemy-action-check.png'});
 console.log(JSON.stringify({errors},null,2)); await b.close();
})().catch(e=>{console.error(e);process.exitCode=1});
