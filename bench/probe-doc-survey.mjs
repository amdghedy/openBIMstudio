import { chromium } from '@playwright/test';
const BASE = 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1400, height: 900 } });
await page.goto(BASE, { waitUntil: 'domcontentloaded' });
await page.locator('#obs-hero-3d').click({ timeout: 30000 });
await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.commandPalette, { timeout: 60000 });
await page.waitForTimeout(3000);
const out = await page.evaluate(() => {
  const cp = (window).__OBS_CTX__.features.commandPalette;
  const list = (cp.list?.() ?? []).map((c) => ({ id: c.id, title: c.title ?? c.label ?? '' }));
  const pick = (re) => list.filter((c) => re.test(c.id + ' ' + c.title));
  return {
    total: list.length,
    sheet: pick(/sheet/i),
    plot: pick(/plot|print|pdf/i),
    annot: pick(/annot|dimension|tag|text/i),
    schedule: pick(/schedule/i),
  };
});
console.log(JSON.stringify(out, null, 2));
await b.close();
