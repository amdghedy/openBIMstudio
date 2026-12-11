import { chromium } from '@playwright/test';
const URL = process.env.PROBE_URL || 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const out = {};
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('[data-open3d]', { timeout: 120000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 90000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await page.waitForTimeout(2000);
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: 6, height: 3, thickness: 0.2 }); });
  await page.waitForTimeout(600);
  await page.evaluate(() => {
    const api = window.__OBS_CTX__.features.issues;
    api.createIssue('Column clashes with duct', 'Level 2 grid C-4');
    api.createIssue('Missing fire damper', 'Shaft S-3');
    api.createIssue('Door swing hits partition', 'Level 1');
  });
  await page.evaluate(() => { window.__OBS_CTX__.features.issues.setAuthor('Amr Hassan'); });
  const ids = await page.evaluate(() => window.__OBS_CTX__.features.issues.getIssues().map((i) => i.id));
  await page.evaluate((ids) => {
    const api = window.__OBS_CTX__.features.issues;
    api.setAssignee(ids[0], 'Amr Hassan');
    api.setDueDate(ids[0], new Date(2026, 11, 1, 23, 59, 59).getTime());
    api.setAssignee(ids[1], 'Sara Fathy');
    api.setDueDate(ids[1], new Date(2026, 11, 20, 23, 59, 59).getTime());
    api.setDueDate(ids[2], new Date(2026, 11, 3, 23, 59, 59).getTime());
  }, ids);

  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'Late issues');
  await page.waitForTimeout(700);
  out.paletteFirst = await page.evaluate(() => {
    const root = document.getElementById('obs-command-palette');
    const list = root?.lastElementChild?.lastElementChild;
    const rows = list ? [...list.children] : [];
    return rows.slice(0, 3).map((e) => (e.textContent || '').replace(/\s+/g, ' ').trim());
  });
  await page.screenshot({ path: '/downloads/live-546-palette.png' });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1200);
  out.panel = await page.evaluate(() => {
    const el = document.getElementById('obs-late-issues-text');
    return el ? (el.textContent || '') : null;
  });
  out.panelOpen = await page.evaluate(() => {
    const el = document.getElementById('obs-late-issues-modal');
    return el ? getComputedStyle(el).display : null;
  });
  await page.screenshot({ path: '/downloads/live-546-panel.png' });
  console.log(JSON.stringify(out, null, 1));
} catch (e) { out.error = String(e).slice(0, 500); console.log(JSON.stringify(out, null, 1)); } finally { await b.close(); }
