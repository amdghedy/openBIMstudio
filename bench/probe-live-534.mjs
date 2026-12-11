import { chromium } from '@playwright/test';
import fs from 'node:fs';
const URL = 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const ctx = await b.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
const out = {};
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('[data-open3d]', { timeout: 120000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 90000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await page.waitForTimeout(2000);

  const tabs = await page.evaluate(() => [...document.querySelectorAll('.obs-ribbon__tab')].map(t => (t.textContent || '').trim()));
  out.tabs = tabs;
  let found = null;
  for (let i = 0; i < tabs.length; i++) {
    await page.evaluate((idx) => { const t = document.querySelectorAll('.obs-ribbon__tab')[idx]; if (t) t.click(); }, i);
    await page.waitForTimeout(350);
    const has = await page.evaluate(() => [...document.querySelectorAll('.obs-ribbon button')].some(b => (b.textContent || '').trim() === 'Sheet'));
    if (has) { found = tabs[i]; break; }
  }
  out.sheetTab = found;
  if (!found) throw new Error('no tab exposes a "Sheet" ribbon button');
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('.obs-ribbon button')].find(b => (b.textContent || '').trim() === 'Sheet');
    btn.click();
  });
  await page.waitForSelector('.obs-sheets', { timeout: 30000 });
  out.panel = await page.evaluate(() => ({
    header: (document.querySelector('.obs-panel-header')?.textContent || '').trim(),
    rows: document.querySelectorAll('.obs-sheets__list .obs-sheets__row').length,
    titleblockSection: (document.querySelector('.obs-sheets__tb-head')?.textContent || '').trim(),
  }));
  await page.evaluate(() => { const d = document.querySelector('details.obs-sheets__tb'); if (d) d.open = true; });
  await page.waitForTimeout(400);
  const edited = 'LIVE-PROBE-534';
  out.field = await page.evaluate((val) => {
    const inputs = [...document.querySelectorAll('input.obs-sheets__tb-value')];
    const target = inputs.find((i) => (i.getAttribute('aria-label') || '').toLowerCase().startsWith('project')) || inputs[0];
    if (!target) return null;
    target.focus(); target.value = val;
    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.dispatchEvent(new Event('change', { bubbles: true }));
    target.blur();
    return { ariaLabel: target.getAttribute('aria-label'), value: target.value, inputs: inputs.length };
  }, edited);
  await page.screenshot({ path: '/downloads/live-534-edited.png' });
  const [dl] = await Promise.all([
    page.waitForEvent('download', { timeout: 30000 }),
    page.click('.obs-sheets [data-act="export"]'),
  ]);
  const p = '/downloads/live-534-sheet.svg';
  await dl.saveAs(p);
  const svg = fs.readFileSync(p, 'utf8');
  out.export = { filename: dl.suggestedFilename(), bytes: svg.length, carriesEditedValue: svg.includes(edited), hits: (svg.match(new RegExp(edited, 'g')) || []).length };
  console.log(JSON.stringify(out, null, 1));
} catch (e) {
  out.error = String(e).slice(0, 400);
  console.log(JSON.stringify(out, null, 1));
} finally { await b.close(); }
