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

  step('open-brief');
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'Project brief');
  await page.waitForTimeout(900);
  try { await page.locator('#obs-command-palette >> text=AI — Project brief').first().click({ timeout: 4000 }); }
  catch { await page.keyboard.press('Enter'); }
  await page.waitForSelector('#obs-project-brief-modal', { state: 'visible', timeout: 30000 });

  // Read the state while the panel still shows the placeholder.
  out.whileLoading = await page.evaluate(() => {
    const c = document.querySelector('#obs-brief-copy');
    const s = document.querySelector('#obs-brief-save');
    return {
      text: (document.querySelector('#obs-brief-text')?.textContent || '').slice(0, 40),
      copyDisabled: !!c?.disabled, saveDisabled: !!s?.disabled,
      copyTitle: c?.getAttribute('title') || '', saveTitle: s?.getAttribute('title') || '',
    };
  });
  await page.screenshot({ path: "/downloads/live-571-brief-loading.png" });
  // Press Save during the loading window: it must refuse, not write a placeholder.
  await page.locator('#obs-brief-save').click({ force: true });
  await page.waitForTimeout(200);
  out.noteWhileLoading = await page.evaluate(() => (document.querySelector('#obs-brief-note')?.textContent || ''));

  await page.waitForFunction(() => {
    const t = document.querySelector('#obs-brief-text')?.textContent || '';
    return t.length > 40 && !t.startsWith('Reading the project');
  }, null, { timeout: 20000 });
  out.afterLoad = await page.evaluate(() => {
    const c = document.querySelector('#obs-brief-copy');
    const s = document.querySelector('#obs-brief-save');
    return {
      text: (document.querySelector('#obs-brief-text')?.textContent || '').slice(0, 40),
      copyDisabled: !!c?.disabled, saveDisabled: !!s?.disabled,
      copyTitle: c?.getAttribute('title') || '',
    };
  });
  await page.screenshot({ path: '/downloads/live-571-brief-guard.png' });
  step('done');
  console.log(JSON.stringify(out, null, 1));
} catch (e) { out.error = String(e).slice(0, 400); console.log(JSON.stringify(out, null, 1)); } finally { await b.close(); }
