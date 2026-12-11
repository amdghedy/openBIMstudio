import { chromium } from '@playwright/test';
const ctx = await chromium.launchPersistentContext('/tmp/obs-profile-boot', { args: ['--use-gl=swiftshader'], viewport: { width: 1280, height: 900 } });
const page = ctx.pages()[0] || await ctx.newPage();
const logs = [];
page.on('console', (m) => logs.push({ t: Date.now(), s: m.text().slice(0, 200) }));
const r = { timeline: [] };
try {
  await page.goto('http://127.0.0.1:3000/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 60000 });
  for (let i = 0; i < 12; i++) {
    await page.waitForTimeout(3000);
    r.timeline.push(await page.evaluate(() => ({
      count: window.__OBS_CTX__?.features?.authoring?.getElementCount?.(),
      toc: (window.__OBS_TOC_COUNT__ ?? null),
    })).catch(() => null));
  }
  r.toc = logs.filter(l => l.s.includes('[TOC boot]')).map(l => l.s.replace('[TOC boot] ', ''));
  r.last = logs.slice(-12).map(l => l.s);
  r.count = await page.evaluate(() => window.__OBS_CTX__?.features?.authoring?.getElementCount?.());
  r.mirror = await page.evaluate(() => (localStorage.getItem('obs.session.elements.v1') || '').length);
} catch (e) { r.error = String(e).slice(0, 300); } finally { console.log(JSON.stringify(r, null, 2)); await ctx.close(); }
