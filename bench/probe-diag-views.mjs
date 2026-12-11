import { chromium } from '@playwright/test';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const OUT = process.env.OUT ?? '/downloads';
const r = { base: BASE };
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.fragments, null, { timeout: 90000 });
  r.commands = await page.evaluate(() => {
    const list = (window).__OBS_CTX__?.features?.commandPalette?.list?.() ?? [];
    return list.filter((c) => /view|sheet|section/i.test(`${c.label} ${c.id}`)).map((c) => `${c.id} :: ${c.label}`);
  });
  r.features = await page.evaluate(() => Object.keys((window).__OBS_CTX__?.features ?? {}).filter((k) => /view|sheet/i.test(k)));
  // Create a section from the plan canvas first.
  await page.evaluate(() => (window).__OBS_CTX__?.features?.planView?.toggle?.());
  await page.waitForTimeout(2000);
  await page.getByText('Annotate', { exact: true }).first().click({ timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(800);
  await page.locator('button, [role="button"]').filter({ hasText: /^Section Line$/ }).first().click({ timeout: 8000 }).catch(() => {});
  const vp = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
  for (const fx of [0.36, 0.56]) {
    await page.mouse.move(Math.round(vp.w * fx), Math.round(vp.h * 0.55));
    await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(500);
  }
  await page.waitForTimeout(1500);
  r.footer = await page.evaluate(() => document.querySelector('[data-status]')?.textContent ?? null);
  // Open the Views panel and report what it contains.
  r.opened = await page.evaluate(() => {
    const v = (window).__OBS_CTX__?.features?.viewsPanel;
    v?.open?.();
    return !!v;
  });
  await page.waitForTimeout(2500);
  r.afterOpen = await page.evaluate(() => {
    const texts = [...document.querySelectorAll('svg text')].map((t) => t.textContent?.trim()).filter(Boolean);
    const body = (document.body.innerText || '').replace(/\s+/g, ' ');
    return {
      svgShort: texts.filter((t) => t.length <= 3).slice(0, 20),
      hasA: texts.includes('A'),
      mentionsSection: /Section/i.test(body),
      sectionSnippet: (body.match(/.{0,80}Section.{0,80}/i) || [null])[0],
      svgCount: document.querySelectorAll('svg').length,
    };
  });
  await page.screenshot({ path: `${OUT}/diag-views.png`, timeout: 20000 }).catch(() => {});
} catch (e) {
  r.error = String(e);
} finally {
  await browser.close();
}
console.log(JSON.stringify(r, null, 2));
