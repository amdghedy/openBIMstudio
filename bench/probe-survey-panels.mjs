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
  // seed a little project state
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
  const openCmd = async (q, sel, shot) => {
    await page.keyboard.press('Control+p');
    await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
    await page.fill('#obs-command-palette input', q);
    await page.waitForTimeout(600);
    await page.keyboard.press('Enter');
    await page.waitForSelector(sel, { timeout: 20000 });
    await page.waitForTimeout(700);
    if (shot) await page.screenshot({ path: shot });
    const txt = await page.evaluate((s) => (document.querySelector(s)?.innerText || '').slice(0, 1200), sel);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    return txt;
  };
  out.brief = await openCmd('project brief', '#obs-project-brief-modal', '/downloads/survey-brief.png');
  out.late = await openCmd('Late issues', '#obs-late-issues-modal', '/downloads/survey-late.png');
  console.log(JSON.stringify(out, null, 1));
} catch (e) { out.error = String(e).slice(0, 400); console.log(JSON.stringify(out, null, 1)); } finally { await b.close(); }
