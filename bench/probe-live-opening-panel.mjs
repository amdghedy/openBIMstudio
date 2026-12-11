// Minimal: with the Opening tool armed in the Floor Plan, capture the left
// properties panel — the state that used to say "No schema for opening".
import { chromium } from '@playwright/test';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 900 } });
const out = { base: BASE };
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.authoring, null, { timeout: 90000 });
  await page.waitForTimeout(2500);
  await page.evaluate(() => (window).__OBS_CTX__.features.commandPalette.open());
  await page.waitForTimeout(400);
  await page.keyboard.type('New project', { delay: 25 });
  await page.waitForTimeout(500);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(900);
  const inp = page.locator('.obs-form-modal input').first();
  if (await inp.count()) { await inp.fill('opening panel probe'); await page.keyboard.press('Enter'); }
  await page.waitForTimeout(3500);
  await page.evaluate(() => (window).__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [30, 0], height: 3, thickness: 0.2 }));
  await page.waitForTimeout(1200);
  await page.evaluate(() => (window).__OBS_CTX__.features.planView.toggle());
  await page.waitForTimeout(3500);
  await page.evaluate(() => {
    const tab = document.querySelector('[data-tab="architecture"]');
    if (tab) tab.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const btn = [...document.querySelectorAll('button')].find((x) => /^Opening$/i.test((x.textContent || '').trim()));
    if (btn) btn.click();
  });
  await page.waitForTimeout(2000);
  out.bodyHasNoSchema = await page.evaluate(() => /No schema for opening/i.test(document.body.innerText));
  out.bodyHasOpeningUse = await page.evaluate(() => /Opening use/i.test(document.body.innerText));
  out.bodyHasSill = await page.evaluate(() => /Sill height/i.test(document.body.innerText));
  // the properties panel text, isolated: the element that contains the
  // "type defaults" header
  out.panelText = await page.evaluate(() => {
    const all = [...document.querySelectorAll('div')];
    const hdr = all.find((d) => d.children.length === 0 && /type defaults|View Properties/i.test(d.textContent || ''));
    if (!hdr) return null;
    let box = hdr.parentElement;
    for (let i = 0; i < 3 && box?.parentElement; i++) box = box.parentElement;
    return (box?.innerText || '').slice(0, 900);
  });
  await page.screenshot({ path: '/downloads/opening-panel.png', timeout: 20000 }).catch(() => {});
} catch (e) { out.error = String(e); }
finally { console.log(JSON.stringify(out, null, 2)); await b.close(); }
