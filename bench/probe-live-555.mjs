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
  const openTeam = async () => {
    await page.keyboard.press('Control+p');
    await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
    await page.fill('#obs-command-palette input', 'Project — Team');
    await page.waitForTimeout(600);
    await page.keyboard.press('Enter');
    await page.waitForSelector('#obs-team-modal', { timeout: 20000 });
    await page.waitForTimeout(400);
  };
  await openTeam();
  await page.fill('#obs-team-name', 'Sara Fathy');
  await page.selectOption('#obs-team-role', 'MEP engineer');
  await page.click('#obs-team-add');
  await page.waitForTimeout(250);
  await page.evaluate(() => document.querySelector('#obs-team-close').click());
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    const api = window.__OBS_CTX__.features.issues;
    api.createIssue('Column clashes with duct', 'Level 2 grid C-4');
    api.createIssue('Missing fire damper', 'Shaft S-3');
    api.createIssue('Door swing hits partition', 'Level 1');
  });
  const ids = await page.evaluate(() => window.__OBS_CTX__.features.issues.getIssues().map((i) => i.id));
  await page.evaluate((ids) => {
    const api = window.__OBS_CTX__.features.issues;
    const past = new Date(2026, 11, 1, 23, 59, 59).getTime();
    const future = new Date(2026, 11, 20, 23, 59, 59).getTime();
    api.setAssignee(ids[2], 'Sara Fathy'); api.setDueDate(ids[2], future);
    api.setDueDate(ids[0], past);          // unassigned + late
    api.setDueDate(ids[1], future);        // unassigned, not late
  }, ids);
  await openTeam();
  await page.waitForTimeout(600);
  out.note = await page.evaluate(() => (document.querySelector('#obs-team-load-note')?.textContent || '').trim());
  out.toggle = await page.evaluate(() => (document.querySelector('[data-unassigned-toggle]')?.textContent || '').trim());
  await page.screenshot({ path: '/downloads/live-555-unassigned-closed.png' });
  await page.click('[data-unassigned-toggle]');
  await page.waitForTimeout(400);
  out.list = await page.evaluate(() => (document.querySelector('[data-unassigned-list]')?.textContent || '').trim());
  await page.screenshot({ path: '/downloads/live-555-unassigned-open.png' });
  await page.click('[data-unassigned-toggle]');
  await page.waitForTimeout(300);
  out.collapsed = await page.evaluate(() => document.querySelector('[data-unassigned-list]')?.style.display);
  console.log(JSON.stringify(out, null, 1));
} catch (e) { out.error = String(e).slice(0, 400); console.log(JSON.stringify(out, null, 1)); } finally { await b.close(); }
