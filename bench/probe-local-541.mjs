import { chromium } from '@playwright/test';
const URL = process.env.PROBE_URL || 'http://localhost:3000/';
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
  // one wall so the viewpoint has content
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [6, 0], height: 3, thickness: 0.2 }); });
  await page.waitForTimeout(800);
  await page.evaluate(() => { window.__OBS_CTX__.features.issues.createIssue('Column clashes with duct', 'Level 2 grid C-4'); });
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'issues');
  await page.waitForTimeout(600);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(800);
  const heads = await page.$$('[data-issue-head]');
  out.headCount = heads.length;
  if (heads.length) await heads[0].click();
  await page.waitForTimeout(600);
  out.hasInputs = await page.evaluate(() => ({
    assignee: !!document.querySelector('input[aria-label="Issue assignee"]'),
    due: !!document.querySelector('input[aria-label="Issue due date"]'),
  }));
  if (out.hasInputs.assignee) {
    await page.fill('input[aria-label="Issue assignee"]', 'Amr Hassan');
    await page.dispatchEvent('input[aria-label="Issue assignee"]', 'change');
    await page.waitForTimeout(600);
  }
  const heads2 = await page.$$('[data-issue-head]');
  if (heads2.length) await heads2[0].click(); // collapse
  await page.waitForTimeout(400);
  const heads3 = await page.$$('[data-issue-head]');
  if (heads3.length) await heads3[0].click(); // re-expand (row repainted after the edit)
  await page.waitForTimeout(500);
  const dueInput = await page.$('input[aria-label="Issue due date"]');
  if (dueInput) {
    await page.fill('input[aria-label="Issue due date"]', '2026-12-01');
    await page.dispatchEvent('input[aria-label="Issue due date"]', 'change');
    await page.waitForTimeout(600);
  }
  await page.screenshot({ path: '/downloads/local-541-expanded.png' });
  const heads4 = await page.$$('[data-issue-head]');
  if (heads4.length) await heads4[0].click(); // collapse to read the row
  await page.waitForTimeout(500);
  out.state = await page.evaluate(() => {
    const i = window.__OBS_CTX__.features.issues.getIssues()[0];
    return { title: i.title, assignee: i.assignee, dueDate: i.dueDate, dueIso: i.dueDate ? new Date(i.dueDate).toISOString() : null, status: i.status };
  });
  out.rowText = await page.evaluate(() => {
    const head = document.querySelector('[data-issue-head]');
    const card = head?.parentElement;
    return card ? (card.textContent || '').replace(/\s+/g, ' ').trim() : null;
  });
  await page.screenshot({ path: '/downloads/local-541-issue-assignment.png' });
  console.log(JSON.stringify(out, null, 1));
} catch (e) { out.error = String(e).slice(0, 400); console.log(JSON.stringify(out, null, 1)); } finally { await b.close(); }
