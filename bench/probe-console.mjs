import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 950 } });
const logs = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(m.type() + ': ' + m.text().slice(0, 300)); });
page.on('pageerror', (e) => logs.push('pageerror: ' + String(e).slice(0, 400)));
const r = {};
try {
  await page.goto('http://127.0.0.1:3000/', { waitUntil: 'load', timeout: 60000 });
  await page.waitForTimeout(12000);
  r.logs = logs.slice(0, 20);
  r.title = await page.title();
  r.html = await page.evaluate(() => ({ bodyKids: document.body.children.length, firstIds: [...document.body.children].slice(0, 12).map((e) => e.id || e.className) }));
} catch (e) { r.error = String(e).slice(0, 300); } finally { console.log(JSON.stringify(r, null, 1)); await b.close(); }
