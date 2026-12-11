import { chromium } from '@playwright/test';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch(); const page = await b.newPage({ viewport: { width: 1600, height: 950 } });
const r = {};
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.fragments, null, { timeout: 90000 });
  r.keys = await page.evaluate(() => Object.keys((window).__OBS_CTX__?.features ?? {}).filter((k) => /view|vg|templ|palette/i.test(k)));
  r.globals = await page.evaluate(() => Object.keys(window).filter((k) => /obs|vg/i.test(k)).slice(0, 40));
  r.palette = await page.evaluate(() => {
    const p = (window).__OBS_CTX__?.features?.commandPalette;
    return p ? { has: true, sample: (p.list?.() ?? []).map((c) => c.id).filter((i) => /vis|vg|graph/i.test(String(i))).slice(0, 10) } : { has: false };
  });
  // try the shortcut with focus on the body
  await page.click('body', { position: { x: 5, y: 5 } }).catch(() => {});
  await page.keyboard.press('Control+Shift+V');
  await page.waitForTimeout(1200);
  r.afterShortcut = await page.evaluate(() => !!document.getElementById('obs-vg-dialog'));
  // any toolbar button mentioning graphics
  r.buttons = await page.evaluate(() => [...document.querySelectorAll('button,[role="button"]')].map((e) => (e.textContent || '').replace(/\s+/g, ' ').trim()).filter((t) => /visib|graphic/i.test(t)).slice(0, 10));
} catch (e) { r.error = String(e).slice(0, 200); } finally { await b.close(); }
console.log(JSON.stringify(r, null, 2));
