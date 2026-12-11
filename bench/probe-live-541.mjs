import { chromium } from '@playwright/test';
const URL = 'https://openbimstudio.amdghedy.workers.dev/';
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
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [6, 0], height: 3, thickness: 0.2 }); });
  await page.waitForTimeout(800);
  await page.evaluate(() => { window.__OBS_CTX__.features.issues.createIssue('Column clashes with duct', 'Level 2 grid C-4'); });
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'issues');
  await page.waitForTimeout(700);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(900);
  const heads = await page.$$('[data-issue-head]');
  out.headCount = heads.length;
  if (heads.length) await heads[0].click();
  await page.waitForTimeout(600);
  out.hasInputs = await page.evaluate(() => ({
    assignee: !!document.querySelector('input[aria-label="Issue assignee"]'),
    due: !!document.querySelector('input[aria-label="Issue due date"]'),
  }));
  await page.fill('input[aria-label="Issue assignee"]', 'Amr Hassan');
  await page.dispatchEvent('input[aria-label="Issue assignee"]', 'change');
  await page.waitForTimeout(700);
  let hs = await page.$$('[data-issue-head]');
  if (hs.length) await hs[0].click();
  await page.waitForTimeout(400);
  hs = await page.$$('[data-issue-head]');
  if (hs.length) await hs[0].click();
  await page.waitForTimeout(500);
  const dueInput = await page.$('input[aria-label="Issue due date"]');
  if (dueInput) {
    await page.fill('input[aria-label="Issue due date"]', '2026-12-01');
    await page.dispatchEvent('input[aria-label="Issue due date"]', 'change');
    await page.waitForTimeout(700);
  }
  await page.screenshot({ path: '/downloads/live-541-expanded.png' });
  hs = await page.$$('[data-issue-head]');
  if (hs.length) await hs[0].click();
  await page.waitForTimeout(600);
  out.state = await page.evaluate(() => {
    const i = window.__OBS_CTX__.features.issues.getIssues()[0];
    return { assignee: i.assignee, dueIso: i.dueDate ? new Date(i.dueDate).toISOString() : null };
  });
  out.rowText = await page.evaluate(() => {
    const head = document.querySelector('[data-issue-head]');
    const card = head?.parentElement;
    return card ? (card.textContent || '').replace(/\s+/g, ' ').trim() : null;
  });
  await page.screenshot({ path: '/downloads/live-541-row.png' });
  console.log(JSON.stringify(out, null, 1));
} catch (e) { out.error = String(e).slice(0, 400); console.log(JSON.stringify(out, null, 1)); } finally { await b.close(); }
