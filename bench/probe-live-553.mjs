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
  for (const [name, role] of [['Sara Fathy', 'MEP engineer']]) {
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
    api.createIssue('Door swing hits partition', 'Level 1');
  });
  const ids = await page.evaluate(() => window.__OBS_CTX__.features.issues.getIssues().map((i) => i.id));
  await page.evaluate((ids) => {
    const api = window.__OBS_CTX__.features.issues;
    const past = new Date(2026, 11, 1, 23, 59, 59).getTime();
    api.setAssignee(ids[0], 'Khaled Mostafa'); api.setDueDate(ids[0], past);
    api.setAssignee(ids[1], 'Sara Fathy'); api.setDueDate(ids[1], past);
  }, ids);
  await openTeam();
  await page.waitForTimeout(600);
  out.note = await page.evaluate(() => (document.querySelector('#obs-team-load-note')?.textContent || '').trim());
  out.offers = await page.evaluate(() => [...document.querySelectorAll('[data-offroster-add]')].map((e) => (e.textContent || '').trim()));
  await page.screenshot({ path: '/downloads/live-553-offroster-offer.png' });
  await page.click('[data-offroster-add]');
  await page.waitForTimeout(300);
  out.filledName = await page.evaluate(() => document.querySelector('#obs-team-name').value);
  out.hint = await page.evaluate(() => (document.querySelector('#obs-team-hint')?.textContent || '').trim());
  out.focusedRole = await page.evaluate(() => document.activeElement?.id ?? '');
  await page.screenshot({ path: '/downloads/live-553-offroster-filled.png' });
  // finish the add and confirm the offer disappears and the person is on the roster
  await page.selectOption('#obs-team-role', 'Structural');
  await page.click('#obs-team-add');
  await page.waitForTimeout(400);
  out.namesAfter = await page.evaluate(() => [...document.querySelectorAll('[data-team-name]')].map((e) => (e.textContent || '').trim()));
  out.offersAfter = await page.evaluate(() => [...document.querySelectorAll('[data-offroster-add]')].length);
  out.noteAfter = await page.evaluate(() => (document.querySelector('#obs-team-load-note')?.textContent || '').trim());
  await page.screenshot({ path: '/downloads/live-553-offroster-added.png' });
  console.log(JSON.stringify(out, null, 1));
} catch (e) { out.error = String(e).slice(0, 400); console.log(JSON.stringify(out, null, 1)); } finally { await b.close(); }
