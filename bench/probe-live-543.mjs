import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const out = {};
try {
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('[data-open3d]', { timeout: 120000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 90000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await page.waitForTimeout(2000);
  // two walls, an issue that is late, a team member, and a transmittal
  await page.evaluate(() => {
    window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [6, 0], height: 3, thickness: 0.2 });
    window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 6], end: [6, 6], height: 3, thickness: 0.2 });
  });
  await page.waitForTimeout(600);
  await page.evaluate(() => { window.__OBS_CTX__.features.issues.createIssue('Column clashes with duct', 'Level 2 grid C-4'); });
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'issues');
  await page.waitForTimeout(600);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(700);
  let hs = await page.$$('[data-issue-head]');
  if (hs.length) await hs[0].click();
  await page.waitForTimeout(400);
  await page.fill('input[aria-label="Issue assignee"]', 'Amr Hassan');
  await page.dispatchEvent('input[aria-label="Issue assignee"]', 'change');
  await page.waitForTimeout(500);
  hs = await page.$$('[data-issue-head]');
  if (hs.length) await hs[0].click();
  await page.waitForTimeout(300);
  hs = await page.$$('[data-issue-head]');
  if (hs.length) await hs[0].click();
  await page.waitForTimeout(400);
  const due = await page.$('input[aria-label="Issue due date"]');
  if (due) {
    await page.fill('input[aria-label="Issue due date"]', '2026-12-01');
    await page.dispatchEvent('input[aria-label="Issue due date"]', 'change');
    await page.waitForTimeout(500);
  }
  // close the issues panel via its palette command, then add a team member
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'Project — Team');
  await page.waitForTimeout(500);
  await page.keyboard.press('Enter');
  await page.waitForSelector('#obs-team-modal', { timeout: 20000 });
  await page.fill('#obs-team-name', 'Sara Fathy');
  await page.selectOption('#obs-team-role', 'MEP engineer');
  await page.click('#obs-team-add');
  await page.waitForTimeout(300);
  await page.evaluate(() => document.querySelector('#obs-team-close').click());
  await page.waitForTimeout(300);
  // one sheet + one transmittal so the brief has a log to report
  await page.evaluate(() => { const t = document.querySelectorAll('.obs-ribbon__tab'); for (const x of t) if ((x.textContent || '').trim() === 'View') { x.click(); break; } });
  await page.waitForTimeout(400);
  await page.evaluate(() => { const btn = [...document.querySelectorAll('.obs-ribbon button')].find((x) => (x.textContent || '').trim() === 'Sheet'); if (btn) btn.click(); });
  await page.waitForSelector('.obs-sheets', { timeout: 30000 });
  await page.click('.obs-sheets [data-act="new"]');
  await page.waitForTimeout(800);
  await page.evaluate(() => { const c = document.querySelector('.obs-sheets [data-act="close"]'); if (c) c.click(); });
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'transmittal');
  await page.waitForTimeout(600);
  await page.keyboard.press('Enter');
  await page.waitForSelector('#obs-reg-issue-btn', { timeout: 30000 });
  await page.click('#obs-reg-issue-btn');
  await page.waitForSelector('.obs-form-modal input', { timeout: 20000 });
  await page.fill('.obs-form-modal input', 'Cairo Municipality');
  await page.evaluate(() => { const btn = [...document.querySelectorAll('.obs-form-modal button')].find((x) => (x.textContent || '').trim() === 'OK'); if (btn) btn.click(); });
  await page.waitForFunction(() => (document.querySelector('#obs-reg-history')?.textContent || '').includes('Cairo Municipality'), null, { timeout: 30000 });
  await page.evaluate(() => { const c = document.querySelector('#obs-reg-close, [data-reg-close]'); if (c) c.click(); });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);

  // project brief
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'project brief');
  await page.waitForTimeout(600);
  await page.keyboard.press('Enter');
  await page.waitForSelector('#obs-project-brief-modal', { timeout: 20000 });
  await page.waitForTimeout(5000);
  out.brief = await page.evaluate(() => (document.querySelector('#obs-brief-text')?.textContent || '').trim());
  await page.screenshot({ path: '/downloads/live-543-brief.png' });
  console.log(JSON.stringify(out, null, 1));
} catch (e) { out.error = String(e).slice(0, 300); console.log(JSON.stringify(out, null, 1)); } finally { await b.close(); }
