import { chromium } from '@playwright/test';
const URL = process.env.PROBE_URL || 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const out = { samples: [] };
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

  for (let i = 0; i < 24; i++) {
    const t = await page.evaluate(() => (document.querySelector('#obs-brief-text')?.textContent || ''));
    const s = t.slice(0, 70).replace(/\n/g, ' | ');
    if (!out.samples.length || out.samples[out.samples.length - 1].t !== s) out.samples.push({ ms: i * 500, t: s, len: t.length });
    await page.waitForTimeout(500);
  }
  out.finalLen = await page.evaluate(() => (document.querySelector('#obs-brief-text')?.textContent || '').length);
  await page.screenshot({ path: '/downloads/live-570-brief-text.png' });
  step('done');
  console.log(JSON.stringify(out, null, 1));
} catch (e) { out.error = String(e).slice(0, 400); console.log(JSON.stringify(out, null, 1)); } finally { await b.close(); }
