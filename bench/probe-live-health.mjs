import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
p.on('pageerror', (e) => errors.push(String(e.message).slice(0, 200)));
const t0 = Date.now();
await p.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'domcontentloaded', timeout: 60000 });
await p.locator('#obs-hero-3d').click({ timeout: 60000, noWaitAfter: true });
await p.waitForSelector('.obs-ribbon', { timeout: 60000 });
await p.waitForTimeout(4000);
const info = await p.evaluate(() => ({
  ribbon: !!document.querySelector('.obs-ribbon'),
  canvas: !!document.querySelector('canvas'),
  status: (document.querySelector('.obs-status-bar') || {}).textContent?.slice(0, 120) ?? null,
  ctx: !!window.__OBS_CTX__,
  build: document.querySelector('meta[name=build]')?.getAttribute('content') ?? null,
}));
console.log('boot ms', Date.now() - t0, JSON.stringify(info), 'errors', errors.length, errors.slice(0, 3).join(' | '));
await p.screenshot({ path: '/downloads/live-health-1332.png' });
await b.close();
