import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1400, height: 900 } });
await page.goto('http://127.0.0.1:3000/', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.authoring?.createElementByType, null, { timeout: 90000 });
await page.waitForTimeout(5000);
await page.evaluate(() => { (document.querySelector("[data-open3d]"))?.click(); });
await page.waitForTimeout(9000);
await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [5, 0], height: 3, thickness: 0.2 }); });
await page.waitForFunction(() => !!document.querySelector('.obs-ribbon__project-save'), null, { timeout: 30000 }).catch(() => {});
await page.evaluate(() => { document.querySelector('.obs-ribbon__project-save')?.click(); });
const t0 = Date.now();
const out = [];
for (let i = 0; i < 24; i++) {
  const s = await page.evaluate(() => ({
    project: window.__OBS_CTX__?.features?.projects?.getCurrentProject?.()?.name ?? null,
    status: document.querySelector('.obs-ribbon__project-status')?.textContent ?? null,
    btn: document.querySelector('.obs-ribbon__project-save')?.textContent ?? null,
    saves: document.querySelectorAll('.obs-ribbon__project-save').length,
  })).catch(() => null);
  out.push({ t: Math.round((Date.now() - t0) / 1000), ...(s || {}) });
  await page.waitForTimeout(1000);
}
console.log(JSON.stringify(out.filter((o, i) => i === 0 || o.status !== out[i - 1].status || o.project !== out[i - 1].project), null, 1));
await b.close();
