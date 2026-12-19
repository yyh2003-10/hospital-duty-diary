const { chromium } = require('playwright-core');
(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist']
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle', timeout: 30000 });
  await page.locator('#btnSandbox').click();
  await page.waitForTimeout(700);
  await page.keyboard.down('j');
  await page.waitForTimeout(90);
  await page.keyboard.up('j');
  await page.waitForTimeout(80);
  await page.screenshot({ path: '.nurse-attack-check.png' });
  console.log(JSON.stringify({ errors }, null, 2));
  await browser.close();
})().catch(error => { console.error(error); process.exitCode = 1; });
