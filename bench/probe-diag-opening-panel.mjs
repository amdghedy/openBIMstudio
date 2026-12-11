// Diagnostic: how the plan properties panel is laid out in the DOM when the
// Floor Plan Opening tool is armed (used to locate the Width / Height fields).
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
  if (await inp.count()) { await inp.fill('panel diag'); await page.keyboard.press('Enter'); }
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
  out.hits = await page.evaluate(() => [...document.querySelectorAll('*')]
    .filter((e) => /type defaults/i.test(e.textContent || ''))
    .slice(-4)
    .map((e) => ({ tag: e.tagName, cls: e.className, kids: e.children.length, txt: (e.textContent || '').trim().slice(0, 80) })));
  out.inputs = await page.evaluate(() => [...document.querySelectorAll('input')].map((i) => {
    const row = i.closest('label') || i.parentElement;
    return { type: i.type, value: i.value, label: (row?.textContent || '').trim().slice(0, 40) };
  }));
  out.panelText = await page.evaluate(() => {
    const el = [...document.querySelectorAll('*')].filter((e) => /type defaults/i.test(e.textContent || '')).pop();
    let box = el;
    for (let i = 0; i < 6 && box?.parentElement; i++) box = box.parentElement;
    return (box?.innerText || '').slice(0, 1200);
  });
} catch (e) { out.error = String(e); }
finally { console.log(JSON.stringify(out, null, 2)); await b.close(); }
