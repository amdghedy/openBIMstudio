import { chromium } from '@playwright/test';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch(); const page = await b.newPage({ viewport: { width: 1600, height: 950 } });
const r = {};
const dialogs = () => page.evaluate(() => [...document.querySelectorAll('[id*="vg"],[id*="graphic"],[id*="visib"],[role="dialog"]')].map((e) => `${e.id || e.className}`).slice(0, 10));
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.fragments, null, { timeout: 90000 });
  r.cmds = await page.evaluate(() => (window).__OBS_CTX__?.features?.commandPalette?.list?.()
    .filter((c) => /visibility|graphics|template/i.test(`${c.id} ${c.label}`))
    .map((c) => `${c.id} :: ${c.label}`).slice(0, 20));
  r.viewGraphicsApi = await page.evaluate(() => {
    const v = (window).__OBS_CTX__?.features?.viewGraphics;
    return v ? { keys: Object.keys(v).slice(0, 20) } : null;
  });
  for (const id of ['view.graphic-options', 'bim.view.graphics', 'view.visibilityGraphics']) {
    const out = await page.evaluate((cid) => {
      const c = (window).__OBS_CTX__?.features?.commandPalette?.list?.()?.find((x) => x.id === cid);
      if (!c) return 'missing';
      try { c.run(); } catch (e) { return 'err ' + String(e).slice(0, 80); }
      return 'ran';
    }, id);
    await page.waitForTimeout(900);
    r[id] = { out, dialogs: await dialogs() };
    await page.keyboard.press('Escape');
    await page.evaluate(() => (window).__OBS_CTX__?.features?.viewGraphics?.close?.());
    await page.waitForTimeout(400);
  }
} catch (e) { r.error = String(e).slice(0, 200); } finally { await b.close(); }
console.log(JSON.stringify(r, null, 2));
