import { chromium } from '@playwright/test';
const URL = 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const ctx = await b.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
const out = { url: URL };
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('[data-open3d]', { timeout: 120000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 90000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await page.waitForTimeout(2500);

  // ---- #537: an untouched session must NOT offer "Save as project"
  out.empty = await page.evaluate(() => ({
    saveBtn: !!document.querySelector('.obs-ribbon__project-save'),
    pill: [...document.querySelectorAll('.obs-ribbon__project-status')].map(e => (e.textContent || '').trim()),
    name: [...document.querySelectorAll('.obs-ribbon__project-name')].map(e => (e.textContent || '').trim()),
  }));
  await page.screenshot({ path: '/downloads/live-537-empty.png' });

  // authored work -> the offer appears
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [6, 0], height: 3, thickness: 0.2 }); });
  await page.waitForFunction(() => !!document.querySelector('.obs-ribbon__project-save'), null, { timeout: 30000 }).catch(() => {});
  out.withWork = await page.evaluate(() => ({
    saveBtn: !!document.querySelector('.obs-ribbon__project-save'),
    saveLabel: (document.querySelector('.obs-ribbon__project-save')?.textContent || '').trim(),
    pill: [...document.querySelectorAll('.obs-ribbon__project-status')].map(e => (e.textContent || '').trim()),
  }));
  await page.screenshot({ path: '/downloads/live-537-with-work.png' });

  // ---- #534: Sheets panel -> Title block fields -> edit -> Export SVG
  await page.getByRole('button', { name: 'Sheet', exact: true }).first().click();
  await page.waitForSelector('.obs-sheets', { timeout: 30000 });
  await page.click('.obs-sheets [data-act="new"]');
  await page.waitForSelector('.obs-sheets [data-tb-id]', { timeout: 30000 });
  out.panel = await page.evaluate(() => ({
    panelTitle: (document.querySelector('.obs-panel-header')?.textContent || '').trim(),
    hasTitleblockSection: !!document.querySelector('.obs-sheets__tb-head'),
    summary: (document.querySelector('.obs-sheets__tb-head')?.textContent || '').trim(),
  }));
  await page.evaluate(() => { const d = document.querySelector('details.obs-sheets__tb'); if (d) d.open = true; });
  // edit the "Project" field value
  const edited = 'LIVE-PROBE-534';
  const fieldInfo = await page.evaluate((val) => {
    const inputs = [...document.querySelectorAll('input.obs-sheets__tb-value')];
    const target = inputs.find((i) => (i.getAttribute('aria-label') || '').toLowerCase().startsWith('project')) || inputs[0];
    if (!target) return null;
    target.focus();
    target.value = val;
    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.dispatchEvent(new Event('change', { bubbles: true }));
    target.blur();
    return { ariaLabel: target.getAttribute('aria-label'), value: target.value, count: inputs.length };
  }, edited);
  out.field = fieldInfo;
  await page.screenshot({ path: '/downloads/live-534-edited.png' });

  const [dl] = await Promise.all([
    page.waitForEvent('download', { timeout: 30000 }),
    page.click('.obs-sheets [data-act="export"]'),
  ]);
  const p = '/downloads/live-534-sheet.svg';
  await dl.saveAs(p);
  const fs = await import('node:fs');
  const svg = fs.readFileSync(p, 'utf8');
  out.export = {
    filename: dl.suggestedFilename(),
    bytes: svg.length,
    carriesEditedValue: svg.includes(edited),
    projectMatches: (svg.match(/LIVE-PROBE-534/g) || []).length,
  };
  console.log(JSON.stringify(out, null, 1));
} catch (e) {
  out.error = String(e).slice(0, 400);
  console.log(JSON.stringify(out, null, 1));
} finally { await b.close(); }
