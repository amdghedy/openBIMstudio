// Why does the System Browser panel stay hidden after show()? Count duplicate
// panel elements, read their display, and see where the feature handle's own
// panel sits in the DOM.
import { chromium } from '@playwright/test';

const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 900 } });
const r = { base: BASE };
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.systemBrowser, null, { timeout: 90000 });
  await page.waitForTimeout(2000);
  r.state = await page.evaluate(async () => {
    const ctx = (window).__OBS_CTX__;
    const before = document.querySelectorAll('#obs-system-browser').length;
    const handle = ctx.features.systemBrowser;
    handle.show();
    await new Promise((res) => setTimeout(res, 1200));
    const panels = [...document.querySelectorAll('#obs-system-browser')].map((p) => ({
      display: p.style.display,
      parent: p.parentElement ? (p.parentElement.id || p.parentElement.className || p.parentElement.tagName) : null,
      children: p.childElementCount,
      rect: (() => { const b = p.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)]; })(),
    }));
    return {
      countBefore: before,
      countAfter: document.querySelectorAll('#obs-system-browser').length,
      isVisible: handle.isVisible(),
      panels,
      handleKeys: Object.keys(handle),
    };
  });
} catch (e) {
  r.error = e instanceof Error ? e.message : String(e);
}
console.log(JSON.stringify(r, null, 2));
await b.close();
