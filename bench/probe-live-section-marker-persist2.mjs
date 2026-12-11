// #483 live check: does a section marker survive save + reload in a real project?
import { chromium } from '@playwright/test';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const OUT = process.env.OUT ?? '/downloads';
const r = { base: BASE };
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const markerTexts = () => page.evaluate(() => {
  const texts = [...document.querySelectorAll('svg text')].map((t) => t.textContent?.trim()).filter(Boolean);
  return { hasA: texts.includes('A'), shortTexts: texts.filter((t) => t.length <= 3) };
});
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.planView, null, { timeout: 90000 });
  await page.waitForTimeout(2500);

  // a real project, so save + reload has something to restore
  await page.evaluate(() => (window).__OBS_CTX__.features.commandPalette.open());
  await page.waitForTimeout(400);
  await page.keyboard.type('New project', { delay: 25 });
  await page.waitForTimeout(500);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(900);
  const inp = page.locator('.obs-form-modal input').first();
  if (await inp.count()) { await inp.fill('section marker probe'); await page.keyboard.press('Enter'); }
  await page.waitForTimeout(3500);
  r.projectId = await page.evaluate(() => localStorage.getItem('obs.projects.lastId'));

  await page.evaluate(() => (window).__OBS_CTX__?.features?.planView?.toggle?.());
  await page.waitForTimeout(2500);
  await page.getByText('Annotate', { exact: true }).first().click({ timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(800);
  await page.locator('button, [role="button"]').filter({ hasText: /^Section Line$/ }).first().click({ timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(600);
  const vp = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
  for (const fx of [0.36, 0.56]) {
    await page.mouse.move(Math.round(vp.w * fx), Math.round(vp.h * 0.55));
    await page.mouse.down(); await page.mouse.up();
    await page.waitForTimeout(600);
  }
  await page.waitForTimeout(2000);
  r.footer = await page.evaluate(() => document.querySelector('[data-status]')?.textContent ?? null);
  r.beforeSave = await markerTexts();
  await page.screenshot({ path: `${OUT}/section-marker-before-save.png`, timeout: 20000 }).catch(() => {});

  await page.keyboard.press('Control+s');
  await page.waitForTimeout(5000);
  r.saveState = await page.evaluate(() => (window).__OBS_CTX__?.features?.projects?.getSaveState?.()?.state ?? null);
  await page.reload();
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.planView, null, { timeout: 90000 });
  await page.waitForTimeout(7000);
  r.reopenedProject = await page.evaluate(() => (window).__OBS_CTX__?.features?.projects?.getCurrentProject?.()?.id ?? null);
  await page.evaluate(() => (window).__OBS_CTX__?.features?.planView?.toggle?.());
  await page.waitForTimeout(3500);
  r.afterReload = await markerTexts();
  await page.screenshot({ path: `${OUT}/section-marker-after-reload.png`, timeout: 20000 }).catch(() => {});
} catch (e) {
  r.error = String(e);
  await page.screenshot({ path: `${OUT}/section-marker-error.png`, timeout: 20000 }).catch(() => {});
} finally {
  await browser.close();
}
console.log(JSON.stringify(r, null, 2));
