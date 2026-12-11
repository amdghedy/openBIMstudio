import { chromium } from '@playwright/test';
const log = (o) => console.log(JSON.stringify(o));
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const c = await b.newContext({ viewport: { width: 1440, height: 900 } });
const p = await c.newPage();
const state = (id) => p.evaluate((sel) => { const el = document.getElementById(sel); if (!el) return 'missing'; const r = el.getBoundingClientRect(); return { display: getComputedStyle(el).display, w: Math.round(r.width), h: Math.round(r.height) }; }, id);
try {
  await p.goto('http://127.0.0.1:3000/', { waitUntil: 'domcontentloaded', timeout: 90000 });
  await p.locator('#obs-hero-3d').click({ timeout: 60000 });
  await p.waitForFunction(() => !document.querySelector('.obs-home.is-open'), null, { timeout: 30000 });
  await p.waitForSelector('.obs-ribbon', { timeout: 30000 });
  // ENTER path
  await p.keyboard.press('Control+p');
  const pal = p.locator('#obs-command-palette');
  await pal.waitFor({ state: 'visible', timeout: 15000 });
  await pal.locator('input').first().fill('System Browser');
  await p.waitForTimeout(500);
  await p.keyboard.press('Enter');
  await p.waitForTimeout(1500);
  log({ stage: 'enter-sb', panel: await state('obs-system-browser'), palette: await state('obs-command-palette') });
  // ENTER path for Sheets
  await p.keyboard.press('Control+p');
  await pal.waitFor({ state: 'visible', timeout: 15000 });
  await pal.locator('input').first().fill('Toggle Sheets');
  await p.waitForTimeout(500);
  await p.keyboard.press('Enter');
  await p.waitForTimeout(1500);
  const sheets = await p.evaluate(() => { const ids = [...document.querySelectorAll('[id*="sheet" i]')].map((e) => { const r = e.getBoundingClientRect(); return { id: e.id, w: Math.round(r.width), h: Math.round(r.height), display: getComputedStyle(e).display }; }); return ids.slice(0, 6); });
  log({ stage: 'enter-sheets', sheets });
  // CLICK path for Sheets (toggle back off then on)
  await p.keyboard.press('Control+p');
  await pal.waitFor({ state: 'visible', timeout: 15000 });
  await pal.locator('input').first().fill('Toggle Sheets');
  await p.waitForTimeout(500);
  const row = pal.getByText('Toggle Sheets', { exact: false }).first();
  if (await row.count()) await row.click();
  await p.waitForTimeout(1500);
  const sheets2 = await p.evaluate(() => { const ids = [...document.querySelectorAll('[id*="sheet" i]')].map((e) => { const r = e.getBoundingClientRect(); return { id: e.id, w: Math.round(r.width), h: Math.round(r.height), display: getComputedStyle(e).display }; }); return ids.slice(0, 6); });
  log({ stage: 'click-sheets', sheets: sheets2 });
} catch (e) { log({ stage: 'error', message: String(e).slice(0, 300) }); }
await b.close();
