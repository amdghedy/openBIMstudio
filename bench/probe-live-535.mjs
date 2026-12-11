import { chromium } from '@playwright/test';
const URL = 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const ctx = await b.newContext({ viewport: { width: 1400, height: 900 } });
const page = await ctx.newPage();
const out = {};
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('[data-open3d]', { timeout: 120000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 90000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await page.waitForTimeout(2000);

  // one sheet so the register has a row to issue
  await page.evaluate(() => { const t = document.querySelectorAll('.obs-ribbon__tab'); for (const x of t) if ((x.textContent || '').trim() === 'View') { x.click(); break; } });
  await page.waitForTimeout(400);
  await page.evaluate(() => { const b = [...document.querySelectorAll('.obs-ribbon button')].find(x => (x.textContent || '').trim() === 'Sheet'); if (b) b.click(); });
  await page.waitForSelector('.obs-sheets', { timeout: 30000 });
  await page.click('.obs-sheets [data-act="new"]');
  await page.waitForTimeout(800);
  await page.evaluate(() => { const c = document.querySelector('.obs-sheets [data-act="close"]'); if (c) c.click(); });

  // #535: palette -> drawing register -> Issue transmittal -> history row
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'transmittal');
  await page.waitForTimeout(600);
  out.paletteTop = await page.evaluate(() => [...document.querySelectorAll('#obs-command-palette li, #obs-command-palette [role=option], #obs-command-palette .obs-palette__row')].slice(0, 4).map(e => (e.textContent || '').trim()));
  await page.keyboard.press('Enter');
  await page.waitForSelector('#obs-reg-issue-btn', { timeout: 30000 });
  out.registerOpened = true;
  await page.click('#obs-reg-issue-btn');
  await page.waitForSelector('.obs-form-modal input', { timeout: 20000 });
  await page.fill('.obs-form-modal input', 'Cairo Municipality');
  await page.evaluate(() => { const btn = [...document.querySelectorAll('.obs-form-modal button')].find(b => (b.textContent || '').trim() === 'OK'); if (btn) btn.click(); });
  await page.waitForFunction(() => (document.querySelector('#obs-reg-history')?.textContent || '').includes('Cairo Municipality'), null, { timeout: 30000 });
  out.history = await page.evaluate(() => (document.querySelector('#obs-reg-history')?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 400));
  await page.screenshot({ path: '/downloads/live-535-transmittal.png' });
  console.log(JSON.stringify(out, null, 1));
} catch (e) {
  out.error = String(e).slice(0, 400);
  console.log(JSON.stringify(out, null, 1));
} finally { await b.close(); }
