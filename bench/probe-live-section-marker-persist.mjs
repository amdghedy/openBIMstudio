// Phase 4 item 4 live check, second half: annotations render in the Views-panel
// plan (not the main canvas), so draw a section from the plan canvas, open the
// Views panel on the plan view, and look for the marker there.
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
  await page.evaluate(() => (window).__OBS_CTX__?.features?.planView?.toggle?.());
  await page.waitForTimeout(2500);
  const tab = page.getByText('Annotate', { exact: true }).first();
  await tab.click({ timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(1000);
  const btn = page.locator('button, [role="button"]').filter({ hasText: /^Section Line$/ }).first();
  await btn.click({ timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(600);
  const vp = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
  for (const fx of [0.36, 0.56]) {
    await page.mouse.move(Math.round(vp.w * fx), Math.round(vp.h * 0.55));
    await page.mouse.down(); await page.mouse.up();
    await page.waitForTimeout(600);
  }
  await page.waitForTimeout(2000);
  r.footer = await page.evaluate(() => document.querySelector('[data-status]')?.textContent ?? null);

  // Open the Views panel and select the plan view, where annotations render.
  r.panelOpen = await page.evaluate(() => {
    const vp2 = (window).__OBS_CTX__?.features?.viewsPanel;
    vp2?.open?.();
    return !!vp2;
  });
  await page.waitForTimeout(2000);
  const planItem = page.getByText(/Level 0|Floor Plan|Plan/i).first();
  r.planItemClicked = await planItem.click({ timeout: 8000 }).then(() => true).catch(() => false);
  await page.waitForTimeout(2500);
  r.view = await page.evaluate(() => {
    const texts = [...document.querySelectorAll('svg text')].map((t) => t.textContent?.trim()).filter(Boolean);
    return { shortTexts: texts.filter((t) => t.length <= 3), hasA: texts.includes('A'), count: texts.length };
  });
  await page.screenshot({ path: `${OUT}/section-3-views-panel.png`, timeout: 20000 }).catch(() => {});

  // Persistence: save, reload, reopen the plan, look for the marker again.
  await page.keyboard.press('Control+s');
  await page.waitForTimeout(4000);
  r.saveState = await page.evaluate(() => (window).__OBS_CTX__?.features?.projects?.getSaveState?.()?.state ?? null);
  await page.reload();
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.planView, null, { timeout: 90000 });
  await page.waitForTimeout(6000);
  await page.evaluate(() => (window).__OBS_CTX__?.features?.planView?.toggle?.());
  await page.waitForTimeout(3000);
  r.afterReload = await page.evaluate(() => {
    const texts = [...document.querySelectorAll('svg text')].map((t) => t.textContent?.trim()).filter(Boolean);
    return { hasA: texts.includes('A'), shortTexts: texts.filter((t) => t.length <= 3) };
  });
  await page.screenshot({ path: `${OUT}/section-marker-after-reload.png`, timeout: 20000 }).catch(() => {});
} catch (e) {
  r.error = String(e);
  await page.screenshot({ path: `${OUT}/section-error2.png`, timeout: 20000 }).catch(() => {});
} finally {
  await browser.close();
}
console.log(JSON.stringify(r, null, 2));
