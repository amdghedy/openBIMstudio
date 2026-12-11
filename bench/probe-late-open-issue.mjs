import { chromium } from '@playwright/test';
const URL = process.env.PROBE_URL || 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const out = {};
const step = (m) => console.error('[step] ' + m + ' ' + new Date().toISOString().slice(11, 19));
const palette = async (query, entry) => {
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', query);
  await page.waitForTimeout(900);
  try { await page.locator('#obs-command-palette >> text=' + entry).first().click({ timeout: 4000 }); }
  catch { await page.keyboard.press('Enter'); }
};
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
    const titles = ['Beam clash at grid C', 'Missing fire stopping'];
    for (const t of titles) api.createIssue(t, 'Level 1');
    const ids = api.getIssues().filter((i) => titles.includes(i.title)).map((i) => i.id);
    for (const id of ids) { api.setDueDate(id, past); api.setAssignee(id, 'Amr Hassan'); }
    return ids;
  });

  step('roster');
  await palette('Project — Team', 'Project — Team & roles');
  await page.waitForSelector('#obs-team-modal', { timeout: 30000 });
  await page.waitForTimeout(600);
  const hasAmr = await page.evaluate(() => [...document.querySelectorAll('[data-team-name]')].some((s) => s.textContent.trim() === 'Amr Hassan'));
  if (!hasAmr) {
    await page.fill('#obs-team-name', 'Amr Hassan');
    await page.click('#obs-team-add');
    await page.waitForTimeout(400);
  }
  await page.evaluate(() => document.querySelector('#obs-team-close').click());
  await page.waitForSelector('#obs-team-modal', { state: 'detached', timeout: 10000 });

  step('open-late');
  await palette('past due', 'Issues — Late (past due)');
  await page.waitForSelector('#obs-late-issues-modal', { timeout: 30000 });
  await page.waitForTimeout(700);
  out.rowIds = await page.evaluate(() => [...document.querySelectorAll('[data-late-open]')].map((b) => b.getAttribute('data-late-open')));
  await page.screenshot({ path: '/downloads/live-569-list.png' });

  step('click-row');
  await page.locator('[data-late-open]').first().click({ timeout: 15000 });
  await page.waitForSelector('#obs-late-issues-modal', { state: 'hidden', timeout: 15000 });
  await page.waitForTimeout(800);
  const firstId = out.rowIds[0];
  out.issuesPanelOpened = await page.evaluate((id) => {
    const hit = [...document.querySelectorAll('[data-issue-head]')].find((h) => h.getAttribute('data-issue-head') === id);
    if (!hit) return { found: false };
    const card = hit.parentElement;
    return {
      found: true,
      title: (hit.textContent || '').trim(),
      expanded: !!card.querySelector('input[aria-label="Issue due date"]') && !!card.querySelector('textarea'),
      due: card.querySelector('input[aria-label="Issue due date"]')?.value ?? null,
      assignee: card.querySelector('input[aria-label="Issue assignee"]')?.value ?? null,
    };
  }, firstId);
  await page.screenshot({ path: '/downloads/live-569-after.png' });
  step('done');
  console.log(JSON.stringify(out, null, 1));
} catch (e) { out.error = String(e).slice(0, 400); console.log(JSON.stringify(out, null, 1)); } finally { await b.close(); }
