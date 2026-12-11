import { chromium } from '@playwright/test';
const URL = process.env.PROBE_URL || 'http://localhost:3000/';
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
  for (const [name, role] of [['Sara Fathy', 'MEP engineer'], ['Amr Hassan', 'Architect'], ['Nadia Salem', 'Reviewer']]) {
    await page.fill('#obs-team-name', name);
    await page.selectOption('#obs-team-role', role);
    await page.click('#obs-team-add');
    await page.waitForTimeout(250);
  }
  await page.evaluate(() => document.querySelector('#obs-team-close').click());
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    const api = window.__OBS_CTX__.features.issues;
    api.createIssue('Column clashes with duct', 'Level 2 grid C-4');
    api.createIssue('Missing fire damper', 'Shaft S-3');
    api.createIssue('Door swing hits partition', 'Level 1');
    api.createIssue('Handrail height short', 'Stair S-1');
  });
  const ids = await page.evaluate(() => window.__OBS_CTX__.features.issues.getIssues().map((i) => i.id));
  await page.evaluate((ids) => {
    const api = window.__OBS_CTX__.features.issues;
    const past = new Date(2026, 11, 1, 23, 59, 59).getTime();
    const future = new Date(2026, 11, 20, 23, 59, 59).getTime();
    api.setAssignee(ids[0], 'Sara Fathy'); api.setDueDate(ids[0], past);
    api.setAssignee(ids[1], 'sara fathy'); api.setDueDate(ids[1], future);
    api.setAssignee(ids[2], 'Khaled Mostafa'); api.setDueDate(ids[2], past);
    api.setDueDate(ids[3], past);
  }, ids);
  await openTeam();
  await page.waitForTimeout(600);
  out.loads = await page.evaluate(() => [...document.querySelectorAll('[data-team-load]')].map((e) => (e.textContent || '').trim()));
  // open the first row's detail
  await page.click('[data-team-toggle]');
  await page.waitForTimeout(400);
  out.sara = await page.evaluate(() => (document.querySelector('[data-team-issues]')?.textContent || '').trim());
  await page.screenshot({ path: '/downloads/local-551-sara-issues.png' });
  // collapse, then open the idle member
  await page.click('[data-team-toggle]');
  await page.waitForTimeout(250);
  out.collapsed = await page.evaluate(() => document.querySelector('[data-team-issues]')?.style.display);
  const btns = await page.$$('[data-team-toggle]');
  await btns[btns.length - 1].click();
  await page.waitForTimeout(350);
  out.idle = await page.evaluate(() => [...document.querySelectorAll('[data-team-issues]')].map((e) => (e.textContent || '').trim()).filter(Boolean));
  out.names = await page.evaluate(() => [...document.querySelectorAll('[data-team-name]')].map((e) => (e.textContent || '').trim()));
  out.note = await page.evaluate(() => (document.querySelector('#obs-team-load-note')?.textContent || '').trim());
  await page.screenshot({ path: '/downloads/local-551-idle.png' });
  console.log(JSON.stringify(out, null, 1));
} catch (e) { out.error = String(e).slice(0, 400); console.log(JSON.stringify(out, null, 1)); } finally { await b.close(); }
