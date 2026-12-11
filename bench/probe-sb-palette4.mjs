import { chromium } from '@playwright/test';
const log = (o) => console.log(JSON.stringify(o));
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const c = await b.newContext({ viewport: { width: 1440, height: 900 } });
const p = await c.newPage();
try {
  await p.goto('http://127.0.0.1:3000/', { waitUntil: 'domcontentloaded', timeout: 90000 });
  await p.locator('#obs-hero-3d').click({ timeout: 60000 });
  await p.waitForFunction(() => !document.querySelector('.obs-home.is-open'), null, { timeout: 30000 });
  await p.waitForSelector('.obs-ribbon', { timeout: 30000 });
  await p.keyboard.press('Control+p');
  const pal = p.locator('#obs-command-palette');
  await pal.waitFor({ state: 'visible', timeout: 15000 });
  await pal.locator('input').first().fill('System Browser');
  await p.waitForTimeout(700);
  const row = pal.getByText('Toggle MEP', { exact: false }).first();
  log({ stage: 'row', count: await row.count() });
  await row.click();
  await p.waitForTimeout(1500);
  log({ stage: 'after-click', panel: await p.evaluate(() => { const el = document.getElementById('obs-system-browser'); const r = el.getBoundingClientRect(); return { display: getComputedStyle(el).display, w: Math.round(r.width), h: Math.round(r.height), visible: window.__OBS_CTX__?.features?.systemBrowser?.isVisible?.() }; }), paletteOpen: await p.evaluate(() => !!document.querySelector('#obs-command-palette')?.getClientRects().length) });
  await p.screenshot({ path: '/downloads/sb-palette-local.png' });
} catch (e) { log({ stage: 'error', message: String(e).slice(0, 300) }); }
await b.close();
