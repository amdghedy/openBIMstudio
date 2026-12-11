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

  step('seed-issues');
  out.ids = await page.evaluate(() => {
    const api = window.__OBS_CTX__.features.issues;
    const past = new Date(2026, 11, 1, 23, 59, 59).getTime();
    const titles = ['Slab edge detail missing', 'Duct clashes with beam'];
    for (const t of titles) api.createIssue(t, 'Level 1');
    const ids = api.getIssues().filter((i) => titles.includes(i.title)).map((i) => i.id);
    for (const id of ids) { api.setAssignee(id, 'Amr Hassan'); api.setDueDate(id, past); }
    return ids;
  });

  step('open-team');
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'Project — Team');
  await page.waitForTimeout(900);
  try { await page.locator('#obs-command-palette >> text=Project — Team & roles').first().click({ timeout: 4000 }); }
  catch { await page.keyboard.press('Enter'); }
  await page.waitForSelector('#obs-team-modal', { timeout: 30000 });
  await page.waitForTimeout(700);

  step('ensure-roster');
  out.rosterHasAmr = await page.evaluate(() => [...document.querySelectorAll('[data-team-name]')].some((s) => s.textContent.trim() === 'Amr Hassan'));
  if (!out.rosterHasAmr) {
    await page.fill('#obs-team-name', 'Amr Hassan');
    await page.selectOption('#obs-team-role', 'Architect');
    await page.click('#obs-team-add');
    await page.waitForTimeout(500);
  }

  step('expand-load');
  const loadBtn = page.locator('[data-team-toggle]').first();
  await loadBtn.click({ timeout: 15000 });
  await page.waitForFunction(() => document.querySelectorAll('[data-team-issue-open]').length > 0, null, { timeout: 15000 });
  out.rows = await page.evaluate(() => [...document.querySelectorAll('[data-team-issue-open]')].map((b) => ({ id: b.getAttribute('data-team-issue-open'), text: b.textContent.trim() })));
  await page.screenshot({ path: '/downloads/live-567-rows.png' });

  step('click-row');
  await page.locator('[data-team-issue-open]').first().click({ timeout: 15000 });
  await page.waitForSelector('#obs-team-modal', { state: 'detached', timeout: 15000 });
  await page.waitForTimeout(900);
  const firstId = out.rows[0]?.id;
  out.issuesPanelOpened = await page.evaluate((id) => {
    const heads = [...document.querySelectorAll('[data-issue-head]')];
    const hit = heads.find((h) => h.getAttribute('data-issue-head') === id);
    if (!hit) return { found: false, heads: heads.length };
    const card = hit.parentElement;
    return {
      found: true,
      heads: heads.length,
      title: (hit.textContent || '').trim(),
      expanded: !!card.querySelector('input[aria-label="Issue due date"]') && !!card.querySelector('textarea'),
      due: card.querySelector('input[aria-label="Issue due date"]')?.value ?? null,
      assignee: card.querySelector('input[aria-label="Issue assignee"]')?.value ?? null,
    };
  }, firstId);
  await page.screenshot({ path: '/downloads/live-567-after.png' });
  step('done');
  console.log(JSON.stringify(out, null, 1));
} catch (e) { out.error = String(e).slice(0, 400); console.log(JSON.stringify(out, null, 1)); } finally { await b.close(); }
