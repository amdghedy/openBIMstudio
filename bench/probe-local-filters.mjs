import { chromium } from '@playwright/test';
const URL = 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const out = {};
const rows = () => page.evaluate(() => [...document.querySelectorAll('[data-issue-head]')].map((e) => (e.textContent || '').replace(/\s+/g, ' ').trim()));
const chips = () => page.evaluate(() => [...document.querySelectorAll('[data-issue-filter]')].map((e) => (e.textContent || '').trim()));
const title = () => page.evaluate(() => (document.querySelector('#obs-issues-title')?.textContent || [...document.querySelectorAll('span')].find((s) => (s.textContent || '').startsWith('🗣 Issues'))?.textContent || '').trim());
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('[data-open3d]', { timeout: 120000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 90000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await page.waitForTimeout(2000);
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [6, 0], height: 3, thickness: 0.2 }); });
  await page.waitForTimeout(600);
  // three issues: one late and assigned, one assigned and not late, one unassigned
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
  }, ids);
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'issues');
  await page.waitForTimeout(600);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(900);
  out.chipsAll = await chips();
  out.titleAll = await title();
  out.rowsAll = (await rows()).length;
  await page.screenshot({ path: '/downloads/live-544-all.png' });

  await page.click('[data-issue-filter="overdue"]');
  await page.waitForTimeout(500);
  out.titleOverdue = await title();
  out.rowsOverdue = await rows();
  await page.screenshot({ path: '/downloads/live-544-overdue.png' });

  await page.click('[data-issue-filter="mine"]');
  await page.waitForTimeout(500);
  out.titleMine = await title();
  out.rowsMine = await rows();

  await page.click('[data-issue-filter="open"]');
  await page.waitForTimeout(400);
  out.titleOpen = await title();
  out.rowsOpen = (await rows()).length;

  await page.click('[data-issue-filter="all"]');
  await page.waitForTimeout(400);
  out.titleBack = await title();
  out.rowsBack = (await rows()).length;
  console.log(JSON.stringify(out, null, 1));
} catch (e) { out.error = String(e).slice(0, 400); console.log(JSON.stringify(out, null, 1)); } finally { await b.close(); }
