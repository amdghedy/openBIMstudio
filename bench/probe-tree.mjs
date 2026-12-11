import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 950 } });
const r = {};
try {
  await page.goto('http://127.0.0.1:3000/', { waitUntil: 'load', timeout: 60000 });
  await page.waitForTimeout(14000);
  r.tree = await page.evaluate(() => {
    const walk = (el, depth) => {
      if (depth > 2) return [];
      return [...el.children].map((c) => ({
        d: depth,
        tag: c.tagName.toLowerCase(),
        id: c.id || undefined,
        cls: (c.className && typeof c.className === 'string') ? c.className.slice(0, 60) : undefined,
        disp: getComputedStyle(c).display,
        kids: walk(c, depth + 1),
      }));
    };
    return walk(document.querySelector('#app') || document.body, 0);
  });
  r.sheetCommands = await page.evaluate(() => window.__OBS_CTX__.features.commandPalette.list()
    .filter((c) => /sheet|panel/i.test(c.id)).map((c) => c.id).slice(0, 40));
} catch (e) { r.error = String(e).slice(0, 300); } finally { console.log(JSON.stringify(r, null, 1)); await b.close(); }
