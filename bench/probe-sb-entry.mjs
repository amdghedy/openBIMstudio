import { chromium } from '@playwright/test';

const URL = process.env.OBS_URL || 'https://openbimstudio.amdghedy.workers.dev/';
const log = (o) => console.log(JSON.stringify(o));

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  try {
    await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.locator('#obs-hero-3d').click({ timeout: 60000 });
    await page.waitForFunction(() => !document.querySelector('.obs-home.is-open'), null, { timeout: 30000 });
    await page.waitForSelector('.obs-ribbon', { timeout: 30000 });

    const ribbon = page.locator('.obs-ribbon');
    await ribbon.getByRole('button', { name: 'Systems', exact: true }).click();
    await page.waitForTimeout(800);

    const btn = page.locator('.obs-ribbon button[title^="System Browser"]');
    const count = await btn.count();
    const box = count ? await btn.first().boundingBox() : null;
    log({ stage: 'systems-tab', buttonCount: count, box, label: count ? (await btn.first().innerText()).trim() : null });

    const before = await page.evaluate(() => {
      const el = document.getElementById('obs-system-browser');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { display: getComputedStyle(el).display, w: r.width, h: r.height, x: r.x, y: r.y, text: (el.innerText || '').slice(0, 160) };
    });
    log({ stage: 'panel-before-click', before });

    if (count) {
      await btn.first().click();
      await page.waitForTimeout(1200);
    }
    const after = await page.evaluate(() => {
      const el = document.getElementById('obs-system-browser');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        display: getComputedStyle(el).display, w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.x), y: Math.round(r.y),
        rows: el.querySelectorAll('[data-system-id], .obs-sb-row, .obs-sb-sys').length,
        text: (el.innerText || '').slice(0, 400),
        visible: (window).__OBS_CTX__?.features?.systemBrowser?.isVisible?.() ?? null,
      };
    });
    log({ stage: 'panel-after-click', after });
    await page.screenshot({ path: '/downloads/system-browser-check.png' });
  } catch (e) {
    log({ stage: 'error', message: String(e).slice(0, 300) });
  }
  await browser.close();
})();
