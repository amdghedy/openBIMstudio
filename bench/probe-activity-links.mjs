import { chromium } from '@playwright/test';
const URL = process.env.PROBE_URL || 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const ctx = await b.newContext({ viewport: { width: 1400, height: 900 } });
// Seed the activity log the way the app stores it, so the panel has one entry
// of each kind to filter and follow.
await ctx.addInitScript(() => {
  const now = Date.now();
  const entries = [
    { id: 'a1', at: new Date(now - 3600e3).toISOString(), kind: 'revision-recorded', summary: 'Revision B recorded on A-101', actor: 'Amr Hassan' },
    { id: 'a2', at: new Date(now - 7200e3).toISOString(), kind: 'sheet-issued', summary: 'Transmittal TX-004 issued with 3 sheets', actor: 'Amr Hassan' },
    { id: 'a3', at: new Date(now - 9000e3).toISOString(), kind: 'project-open', summary: 'Project opened', actor: 'This session' },
  ];
  try { localStorage.setItem('obs.activity.v1', JSON.stringify(entries)); } catch { /* ignore */ }
});
const page = await ctx.newPage();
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

  step('open-activity');
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'Project — Activity');
  await page.waitForTimeout(900);
  try { await page.locator('#obs-command-palette >> text=Project — Activity log').first().click({ timeout: 4000 }); }
  catch { await page.keyboard.press('Enter'); }
  await page.waitForSelector('#obs-activity-modal', { timeout: 30000 });
  await page.waitForTimeout(700);

  out.filters = await page.evaluate(() => [...document.querySelectorAll('[data-act-filter]')].map((b) => b.textContent.trim()));
  out.rowCount = await page.evaluate(() => document.querySelectorAll('#obs-act-rows [data-act-open], #obs-act-rows div').length);
  out.openableKinds = await page.evaluate(() => [...document.querySelectorAll('#obs-act-rows [data-act-open]')].map((b) => b.getAttribute('data-act-open')));
  await page.screenshot({ path: '/downloads/live-568-panel.png' });

  step('filter-revisions');
  await page.locator('[data-act-filter="revision-recorded"]').click({ timeout: 10000 });
  await page.waitForTimeout(400);
  out.rowsAfterFilter = await page.evaluate(() => [...document.querySelectorAll('#obs-act-rows [data-act-open]')].map((b) => b.textContent.trim()));

  step('open-revision-history');
  await page.locator('#obs-act-rows [data-act-open="revision-recorded"]').first().click({ timeout: 10000 });
  await page.waitForSelector('#obs-revision-history-modal', { state: 'visible', timeout: 15000 });
  out.activityClosed = await page.evaluate(() => !document.querySelector('#obs-activity-modal'));
  out.revisionPanel = await page.evaluate(() => {
    const el = document.querySelector('#obs-revision-history-modal');
    return { visible: !!el && getComputedStyle(el).display !== 'none', text: (el?.querySelector('#obs-rev-history-text')?.textContent || '').slice(0, 120) };
  });
  await page.screenshot({ path: '/downloads/live-568-revisions.png' });
  step('done');
  console.log(JSON.stringify(out, null, 1));
} catch (e) { out.error = String(e).slice(0, 400); console.log(JSON.stringify(out, null, 1)); } finally { await b.close(); }
