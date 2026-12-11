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

  step('open-brief');
  await palette('Project brief', 'AI — Project brief');
  await page.waitForSelector('#obs-project-brief-modal', { state: 'visible', timeout: 30000 });
  await page.waitForTimeout(900);
  out.buttons = await page.evaluate(() => [...document.querySelectorAll('[data-brief-open]')].map((b) => b.getAttribute('data-brief-open')));
  out.briefText = await page.evaluate(() => (document.querySelector('#obs-brief-text')?.textContent || '').slice(0, 60));
  await page.screenshot({ path: '/downloads/live-570-brief.png' });

  step('open-late');
  await page.locator('[data-brief-open="late"]').click({ timeout: 10000 });
  await page.waitForSelector('#obs-late-issues-modal', { state: 'visible', timeout: 15000 });
  out.briefHiddenAfterLate = await page.evaluate(() => {
    const el = document.querySelector('#obs-project-brief-modal');
    return !el || getComputedStyle(el).display === 'none';
  });

  step('open-revisions');
  await page.evaluate(() => document.querySelector('#obs-late-close')?.click());
  await page.waitForTimeout(400);
  await palette('Project brief', 'AI — Project brief');
  await page.waitForSelector('#obs-project-brief-modal', { state: 'visible', timeout: 20000 });
  await page.waitForTimeout(600);
  await page.locator('[data-brief-open="revisions"]').click({ timeout: 10000 });
  await page.waitForSelector('#obs-revision-history-modal', { state: 'visible', timeout: 15000 });
  out.revisionOpened = await page.evaluate(() => {
    const el = document.querySelector('#obs-revision-history-modal');
    const brief = document.querySelector('#obs-project-brief-modal');
    return { revisions: !!el && getComputedStyle(el).display !== 'none', briefHidden: !brief || getComputedStyle(brief).display === 'none' };
  });
  await page.screenshot({ path: '/downloads/live-570-revisions.png' });
  step('done');
  console.log(JSON.stringify(out, null, 1));
} catch (e) { out.error = String(e).slice(0, 400); console.log(JSON.stringify(out, null, 1)); } finally { await b.close(); }
