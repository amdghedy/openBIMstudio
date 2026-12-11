import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1400, height: 900 } });
const logs = [];
page.on('console', (m) => logs.push(`C ${m.type()} ${m.text().slice(0, 180)}`));
page.on('pageerror', (e) => logs.push('PAGEERROR ' + String(e).slice(0, 180)));
await page.addInitScript(() => {
  window.__toasts = [];
  window.addEventListener('obs-toast', (e) => { try { window.__toasts.push(e.detail?.message ?? String(e.detail)); } catch { /* */ } });
});
const snap = () => page.evaluate(() => ({
  saves: document.querySelectorAll('.obs-ribbon__project-save').length,
  status: [...document.querySelectorAll('.obs-ribbon__project-status')].map((e) => e.textContent),
  names: [...document.querySelectorAll('.obs-ribbon__project-name')].map((e) => e.textContent),
  project: window.__OBS_CTX__?.features?.projects?.getCurrentProject?.()?.name ?? null,
  toasts: window.__toasts ?? [],
}));
await page.goto('http://127.0.0.1:3000/', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.authoring?.createElementByType, null, { timeout: 90000 });
await page.waitForTimeout(5000);
await page.evaluate(() => { (document.querySelector("[data-open3d]"))?.click(); });
await page.waitForTimeout(9000);
await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [5, 0], height: 3, thickness: 0.2 }); });
await page.waitForTimeout(4000);
console.log('before:', JSON.stringify(await snap()));
await page.evaluate(() => { document.querySelector('.obs-ribbon__project-save')?.click(); });
await page.waitForTimeout(10000);
console.log('after:', JSON.stringify(await snap()));
console.log('logs:', JSON.stringify(logs.filter((l) => /ribbon|project|toast|error|warn/i.test(l)).slice(-15), null, 1));
await b.close();
