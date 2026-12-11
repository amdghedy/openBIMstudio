import { chromium } from '@playwright/test';
const URL = process.env.PROBE_URL || 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const out = {};
const step = (m) => console.error('[step] ' + m + ' ' + new Date().toISOString().slice(11, 19));
try {
  step('goto');
  await page.goto(URL, { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('[data-open3d]', { timeout: 120000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 90000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await page.waitForTimeout(1500);
  await page.evaluate(() => {
    const api = window.__OBS_CTX__.features.issues;
    const past = new Date(2026, 11, 1, 23, 59, 59).getTime();
    api.createIssue('Door swing hits partition', 'Level 1');
    api.createIssue('Missing fire damper', 'Shaft S-3');
    const ids = api.getIssues()
      .filter((i) => ['Door swing hits partition', 'Missing fire damper'].includes(i.title))
      .map((i) => i.id);
    for (const id of ids) { api.setDueDate(id, past); }
  });
  step('open-late');
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'past due');
  await page.waitForTimeout(900);
  try { await page.locator('#obs-command-palette >> text=Issues — Late (past due)').first().click({ timeout: 4000 }); }
  catch { await page.keyboard.press('Enter'); }
  await page.waitForSelector('#obs-late-issues-modal', { timeout: 30000 });
  await page.waitForTimeout(900);
  out.emptyState = await page.evaluate(() => (document.querySelector('#obs-late-actions')?.textContent || '').trim());
  out.hasOpenTeam = await page.evaluate(() => !!document.querySelector('#obs-late-open-team'));
  await page.screenshot({ path: '/downloads/live-565-empty.png' });
  step('click-open-team');
  await page.click('#obs-late-open-team');
  await page.waitForSelector('#obs-team-modal', { timeout: 20000 });
  await page.waitForTimeout(500);
  out.teamPanelOpened = true;
  await page.fill('#obs-team-name', 'Amr Hassan');
  await page.selectOption('#obs-team-role', 'Architect');
  await page.click('#obs-team-add');
  await page.waitForTimeout(400);
  step('close-team');
  await page.evaluate(() => document.querySelector('#obs-team-close').click());
  await page.waitForSelector('#obs-team-modal', { state: 'detached', timeout: 10000 });
  await page.waitForFunction(() => document.querySelectorAll('[data-late-assign]').length > 0, null, { timeout: 15000 });
  out.pickersAfter = await page.evaluate(() => [...document.querySelectorAll('[data-late-assign]')].map((s) => ({ value: s.value, options: [...s.options].map((o) => o.value) })));
  out.actionsAfter = await page.evaluate(() => (document.querySelector('#obs-late-actions')?.textContent || '').trim());
  await page.screenshot({ path: '/downloads/live-565-after.png' });
  step('done');
  console.log(JSON.stringify(out, null, 1));
} catch (e) { out.error = String(e).slice(0, 300); console.log(JSON.stringify(out, null, 1)); } finally { await b.close(); }
