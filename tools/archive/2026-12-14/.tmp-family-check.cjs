const { chromium } = require('playwright-core');
(async()=>{
 const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--use-gl=angle','--use-angle=swiftshader','--enable-webgl','--ignore-gpu-blocklist']});
 const page=await browser.newPage({viewport:{width:1280,height:720}}); const errors=[];
 page.on('pageerror',e=>errors.push(e.message)); page.on('console',m=>{if(m.type()==='error') errors.push(m.text())});
 await page.goto('http://127.0.0.1:5173/',{waitUntil:'networkidle'}); await page.locator('#btnSandbox').click(); await page.waitForTimeout(500); await page.keyboard.press('t'); await page.waitForTimeout(1300); await page.screenshot({path:'.family-check.png'}); console.log(JSON.stringify({errors},null,2)); await browser.close();
})().catch(e=>{console.error(e);process.exitCode=1});
