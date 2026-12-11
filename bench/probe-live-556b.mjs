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
  const openCmd = async (q, sel) => {
    await page.keyboard.press('Control+p');
    await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
    await page.fill('#obs-command-palette input', q);
    await page.waitForTimeout(900);
    try {
      await page.locator('#obs-command-palette >> text=Issues — Late (past due)').first().click({ timeout: 4000 });
    } catch {
      await page.keyboard.press('Enter');
    }
    await page.waitForSelector(sel, { timeout: 30000 });
    await page.waitForTimeout(700);
  };
  await openCmd('Project — Team', '#obs-team-modal');
  await page.fill('#obs-team-name', 'Amr Hassan');
  await page.selectOption('#obs-team-role', 'Architect');
  await page.click('#obs-team-add');
  await page.waitForTimeout(300);
  await page.evaluate(() => document.querySelector('#obs-team-close').click());
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    const api = window.__OBS_CTX__.features.issues;
    api.createIssue('Door swing hits partition', 'Level 1');
    api.createIssue('Missing fire damper', 'Shaft S-3');
  });
  const ids = await page.evaluate(() => window.__OBS_CTX__.features.issues.getIssues().map((i) => i.id));
  await page.evaluate((ids) => {
    const api = window.__OBS_CTX__.features.issues;
    const past = new Date(2026, 11, 1, 23, 59, 59).getTime();
    api.setAssignee(ids[0], 'Amr Hassan'); api.setDueDate(ids[0], past);
    api.setDueDate(ids[1], past);
  }, ids);
  await openCmd('past due', '#obs-late-issues-modal');
  await page.waitForTimeout(700);
  out.textBefore = await page.evaluate(() => (document.querySelector('#obs-late-issues-text')?.textContent || '').trim().slice(0, 300));
  out.pickers = await page.evaluate(() => [...document.querySelectorAll('[data-late-assign]')].map((e) => ({ id: e.getAttribute('data-late-assign'), value: e.value, options: [...e.options].map((o) => o.value) })));
  await page.screenshot({ path: '/downloads/live-556-lateassign-before.png' });
  // assign the unassigned row (2nd picker, the one whose value is empty) to Amr Hassan
  const target = out.pickers.findIndex((p) => p.value === '');
  const sel = (await page.$$('[data-late-assign]'))[target];
  await sel.selectOption('Amr Hassan');
  await page.waitForFunction(() => {
    const t = document.querySelector('#obs-late-issues-text')?.textContent || '';
    return t.length > 0 && !t.includes('Reading the issues') && !t.includes('unassigned');
  }, null, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(400);
  out.note = await page.evaluate(() => (document.querySelector('#obs-late-note')?.textContent || '').trim());
  out.textAfter = await page.evaluate(() => (document.querySelector('#obs-late-issues-text')?.textContent || '').trim().slice(0, 300));
  await page.screenshot({ path: '/downloads/live-556-lateassign-after.png' });
  console.log(JSON.stringify(out, null, 1));
} catch (e) { out.error = String(e).slice(0, 400); console.log(JSON.stringify(out, null, 1)); } finally { await b.close(); }
