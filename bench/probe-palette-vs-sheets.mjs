// #585 live check: the CAD palette keeps clear of an open sheets panel.
import { chromium } from '@playwright/test';
const URL = process.env.OBS_URL || 'https://openbimstudio.amdghedy.workers.dev/';
const log = (o) => console.log(JSON.stringify(o));
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const c = await b.newContext({ viewport: { width: 1440, height: 900 } });
const p = await c.newPage();
p.on('dialog', (d) => d.accept().catch(() => {}));
try {
  await p.goto(URL, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await p.locator('#obs-hero-3d').click({ timeout: 110000, noWaitAfter: true });
  await p.waitForFunction(() => !document.querySelector('.obs-home.is-open'), null, { timeout: 40000 });
  await p.waitForSelector('.obs-ribbon', { timeout: 30000 });
  await p.waitForFunction(() => !!window.__OBS_CTX__?.features?.cad, null, { timeout: 60000 }).catch(() => {});
  // Sheets panel: ribbon Output -> New Sheet.
  const ribbon = p.locator('.obs-ribbon');
  await ribbon.getByRole('button', { name: 'Output', exact: true }).click();
  await p.getByRole('button', { name: /New Sheet/i }).first().click();
  // Several .obs-side-panel nodes exist; only the sheets one is on screen.
  await p.waitForSelector('.obs-side-panel:visible', { timeout: 30000 });
  const panel = await p.locator('.obs-side-panel:visible').first().boundingBox();
  await p.keyboard.press('Control+Shift+D');
  await p.waitForTimeout(1200);
  const pal = await p.evaluate(() => {
    const el = [...document.querySelectorAll('div')].find((d) => /CAD|Palette/i.test(d.className || '') && d.getBoundingClientRect().width > 100);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), cls: el.className };
  });
  const overlap = panel && pal ? !(pal.x + pal.w <= panel.x || panel.x + panel.width <= pal.x) : null;
  log({ panel: panel && { x: Math.round(panel.x), w: Math.round(panel.width) }, palette: pal, overlapsPanel: overlap });
  await p.screenshot({ path: '/downloads/palette-vs-sheets.png' });
} catch (e) {
  log({ stage: 'error', message: String(e).slice(0, 240) });
}
await b.close();
