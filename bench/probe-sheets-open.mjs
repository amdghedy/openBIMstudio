import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
await p.goto('http://127.0.0.1:3100/');
await p.locator('#obs-hero-3d').click({ timeout: 60000, noWaitAfter: true });
await p.waitForFunction(() => !!window.__OBS_CTX__, null, { timeout: 40000 });
await p.waitForSelector('.obs-ribbon', { timeout: 30000 });
await p.keyboard.press('Control+p');
const pal = p.locator('#obs-command-palette');
await pal.waitFor({ state: 'visible', timeout: 15000 });
await pal.locator('input').first().fill('Sheets');
await p.waitForTimeout(800);
console.log('PALETTE TEXT >>>', (await pal.innerText()).slice(0, 400).replace(/\n/g, ' | '));
await p.keyboard.press('Enter');
await p.waitForTimeout(2500);
console.log('after Enter: .obs-sheets count =', await p.locator('.obs-sheets').count(),
  ' dockpanels =', await p.locator('[data-obs-dock-panel]').count());
// ribbon path
await p.getByRole('button', { name: 'Output', exact: true }).first().click();
await p.waitForTimeout(500);
const btns = await p.locator('.obs-ribbon button').allInnerTexts();
console.log('output tab buttons >>>', btns.filter(t => /sheet/i.test(t)).join(' | '));
const ns = p.locator('.obs-ribbon button').filter({ hasText: 'New Sheet' }).first();
if (await ns.count()) { await ns.click(); await p.waitForTimeout(2000); }
console.log('after New Sheet: .obs-sheets count =', await p.locator('.obs-sheets').count(),
  ' dockpanels =', await p.locator('[data-obs-dock-panel]').count());
const info = await p.evaluate(() => {
  const el = document.querySelector('.obs-sheets');
  const dock = el && el.closest('[data-obs-dock-panel]');
  const r = dock && dock.getBoundingClientRect();
  return { hasSheets: !!el, dockId: dock && dock.getAttribute('data-obs-dock-panel'), rect: r && { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), w: Math.round(r.width) } };
});
console.log('sheet panel >>>', JSON.stringify(info));
await b.close();
