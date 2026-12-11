import { chromium } from '@playwright/test';
const URL = process.env.PROBE_URL || 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const out = {};
const step = (m) => console.error('[step] ' + m + ' ' + new Date().toISOString().slice(11,19));
try {
  step('goto');
  await page.goto(URL, { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('[data-open3d]', { timeout: 120000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 90000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await page.waitForTimeout(1500);
  const openCmd = async (q, sel, text) => {
    await page.keyboard.press('Control+p');
    await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
    await page.fill('#obs-command-palette input', q);
    await page.waitForTimeout(900);
    try { await page.locator('#obs-command-palette >> text=' + text).first().click({ timeout: 4000 }); }
    catch { await page.keyboard.press('Enter'); }
    await page.waitForSelector(sel, { timeout: 30000 });
    await page.waitForTimeout(600);
  };
  step('team-open-1');
  await openCmd('Project — Team', '#obs-team-modal', 'Project — Team');
  step('team-open-1-done');
  await page.fill('#obs-team-name', 'Amr Hassan');
  await page.selectOption('#obs-team-role', 'Architect');
  await page.click('#obs-team-add');
  await page.waitForTimeout(300);
  await page.evaluate(() => document.querySelector('#obs-team-close').click());
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    const api = window.__OBS_CTX__.features.issues;
    const a = api.createIssue('Door swing hits partition', 'Level 1');
    api.createIssue('Missing fire damper', 'Shaft S-3');
    api.setAssignee(a, 'Amr Hassan');
  });
  step('team-open-2');
  await openCmd('Project — Team', '#obs-team-modal', 'Project — Team');
  step('team-open-2-done');
  await page.waitForTimeout(500);
  out.footer = await page.evaluate(() => (document.querySelector('#obs-team-load-note')?.textContent || '').trim());
  await page.click('[data-unassigned-toggle]');
  await page.waitForTimeout(600);
  out.rowsBefore = await page.evaluate(() => [...document.querySelectorAll('[data-unassigned-assign]')].map((s) => ({ id: s.getAttribute('data-unassigned-assign'), value: s.value, options: [...s.options].map((o) => o.value) })));
  out.listTextBefore = await page.evaluate(() => (document.querySelector('[data-unassigned-list]')?.textContent || '').trim());
  await page.screenshot({ path: '/downloads/live-563-before.png' });
  const sel = (await page.$$('[data-unassigned-assign]'))[0];
  await sel.selectOption('Amr Hassan');
  await page.waitForTimeout(1200);
  out.note = await page.evaluate(() => (document.querySelector('#obs-team-note')?.textContent || '').trim());
  out.footerAfter = await page.evaluate(() => (document.querySelector('#obs-team-load-note')?.textContent || '').trim());
  out.listTextAfter = await page.evaluate(() => (document.querySelector('[data-unassigned-list]')?.textContent || '').trim());
  out.rowsAfter = await page.evaluate(() => document.querySelectorAll('[data-unassigned-assign]').length);
  out.loads = await page.evaluate(() => [...document.querySelectorAll('[data-team-load]')].map((e) => e.textContent.trim()));
  step('after-shot');
  await page.screenshot({ path: '/downloads/live-563-after.png' });
  console.log(JSON.stringify(out, null, 1));
} catch (e) { out.error = String(e).slice(0, 400); console.log(JSON.stringify(out, null, 1)); } finally { await b.close(); }
