import { chromium } from '@playwright/test';
const BASE = process.env.BASE;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const out = { base: BASE };
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.fragments, null, { timeout: 90000 });
  await page.evaluate(() => (window).__OBS_CTX__?.features?.planView?.toggle?.());
  await page.waitForTimeout(2000);
  await page.getByText('Annotate', { exact: true }).first().click({ timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(700);
  await page.locator('button, [role="button"]').filter({ hasText: /^Section Line$/ }).first().click({ timeout: 8000 }).catch(() => {});
  const vp = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
  for (const fx of [0.36, 0.56]) {
    await page.mouse.move(Math.round(vp.w * fx), Math.round(vp.h * 0.55));
    await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(500);
  }
  await page.waitForTimeout(1500);
  out.footer = await page.evaluate(() => document.querySelector('[data-status]')?.textContent ?? null);
  await page.evaluate(() => (window).__OBS_CTX__?.features?.viewsPanel?.open?.());
  await page.waitForTimeout(2500);
  out.panelText = await page.evaluate(() => {
    const el = document.querySelector('[class*="views"], [id*="views"]');
    return (el?.innerText ?? document.body.innerText).replace(/\s+/g, ' ').slice(0, 900);
  });
  const row = page.getByText('Level 0 Plan', { exact: false }).first();
  out.rowClicked = await row.click({ timeout: 8000 }).then(() => true).catch(() => false);
  await page.waitForTimeout(2500);
  out.marker = await page.evaluate(() => {
    const svgs = [...document.querySelectorAll('svg')];
    const texts = svgs.flatMap((s) => [...s.querySelectorAll('text')].map((t) => t.textContent?.trim())).filter(Boolean);
    const reds = [...document.querySelectorAll('svg line, svg path, svg polyline')].filter((e) => {
      const st = (e.getAttribute('stroke') || e.style?.stroke || '').toLowerCase();
      return st === '#dc2626' || st === 'rgb(220,38,38)';
    }).length;
    return { hasA: texts.includes('A'), shortTexts: texts.filter((t) => t.length <= 3).slice(0, 25), redStrokes: reds };
  });
  await page.screenshot({ path: (process.env.OUT ?? '/downloads') + '/section-4-marker.png', timeout: 20000 }).catch(() => {});
  out.localStorageKeys = await page.evaluate(() => Object.keys(localStorage).filter((k) => /view|annot/i.test(k)));
  out.annotations = await page.evaluate(() => {
    const raw = localStorage.getItem('obs.views.annotations.v1');
    return raw ? raw.slice(0, 600) : null;
  });
} catch (e) { out.error = String(e); } finally { await browser.close(); }
console.log(JSON.stringify(out, null, 2));
