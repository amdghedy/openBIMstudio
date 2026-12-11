import { chromium } from '@playwright/test';
import fs from 'node:fs';
const URL = process.env.PROBE_URL || 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const ctx = await b.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
const out = {};
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('[data-open3d]', { timeout: 120000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 90000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await page.waitForTimeout(1500);
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'Project brief');
  await page.waitForTimeout(900);
  try {
    await page.locator('#obs-command-palette >> text=AI — Project brief').first().click({ timeout: 4000 });
  } catch { await page.keyboard.press('Enter'); }
  await page.waitForSelector('#obs-project-brief-modal', { state: 'visible', timeout: 30000 });
  await page.waitForFunction(() => {
    const t = document.querySelector('#obs-brief-text')?.textContent || '';
    return t.length > 0 && !t.includes('Reading the project');
  }, null, { timeout: 20000 });
  out.textHead = await page.evaluate(() => (document.querySelector('#obs-brief-text')?.textContent || '').split('\n').slice(0, 3));
  out.hasSaveButton = await page.evaluate(() => !!document.querySelector('#obs-brief-save'));
  await page.screenshot({ path: '/downloads/live-brief-save-before.png' });
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 20000 }),
    page.evaluate(() => document.querySelector('#obs-brief-save').click()),
  ]);
  out.suggestedFilename = download.suggestedFilename();
  const p = '/downloads/' + out.suggestedFilename;
  await download.saveAs(p);
  out.bytes = fs.statSync(p).size;
  const body = fs.readFileSync(p, 'utf8');
  out.lines = body.split('\n').length;
  out.firstLines = body.split('\n').slice(0, 3);
  out.note = await page.evaluate(() => (document.querySelector('#obs-brief-note')?.textContent || '').trim());
  await page.screenshot({ path: '/downloads/live-brief-save-after.png' });
  console.log(JSON.stringify(out, null, 1));
} catch (e) { out.error = String(e).slice(0, 400); console.log(JSON.stringify(out, null, 1)); } finally { await b.close(); }
