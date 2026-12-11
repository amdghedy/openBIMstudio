import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 950 } });
const r = {};
try {
  await page.goto('http://127.0.0.1:3000/', { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('[data-open3d]', { timeout: 90000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 60000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 60000 });

  // Sheets must exist for the register to list anything.
  r.pack = await page.evaluate(() => {
    const cp = window.__OBS_CTX__.features.commandPalette;
    const c = cp.list().find((x) => x.id === 'rg-sheet-pack') || cp.list().find((x) => /standard pack/i.test(x.label || ''));
    if (!c) return 'no pack command';
    try { c.run(); return 'ran ' + c.id; } catch (e) { return 'threw ' + String(e).slice(0, 120); }
  });
  await page.waitForTimeout(2500);

  r.register = await page.evaluate(() => {
    const cp = window.__OBS_CTX__.features.commandPalette;
    const c = cp.list().find((x) => x.id === 'drawings.register');
    if (!c) return 'no command';
    c.run();
    return 'ran';
  });
  await page.waitForSelector('#obs-drawing-register-modal', { timeout: 15000 });
  r.before = await page.evaluate(() => ({
    rows: document.querySelectorAll('#obs-drawing-register-modal tbody tr').length,
    history: (document.querySelector('#obs-reg-history')?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120),
    hasIssue: !!document.querySelector('#obs-reg-issue-btn'),
  }));

  await page.evaluate(() => document.querySelector('#obs-reg-issue-btn').click());
  await page.waitForTimeout(900);
  r.modal = await page.evaluate(() => {
    const ov = [...document.querySelectorAll('div')].find((d) => d.textContent?.includes('Issued to') && d.querySelector('input'));
    if (!ov) return 'no modal';
    const input = ov.querySelector('input');
    input.focus(); input.value = 'Cairo Municipality';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    const btn = [...ov.querySelectorAll('button')].find((b) => /ok|save|apply|confirm|submit/i.test((b.textContent || '').trim()));
    if (!btn) return 'no submit: ' + [...ov.querySelectorAll('button')].map((b) => b.textContent).join('|');
    btn.click();
    return 'submitted';
  });
  await page.waitForTimeout(2500);
  r.after = await page.evaluate(() => ({
    history: (document.querySelector('#obs-reg-history')?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 300),
    stored: (() => { try { return JSON.parse(localStorage.getItem('obs.sheets.transmittals.v1') || '[]').map((x) => ({ to: x.issuedTo, n: x.sheetCount, out: x.outstanding, revs: [...new Set(x.sheets.map((s) => s.revision))] })); } catch (e) { return 'parse-error'; } })(),
  }));
  await page.screenshot({ path: '/downloads/transmittal-log.png' });
} catch (e) { r.error = String(e).slice(0, 300); } finally { console.log(JSON.stringify(r, null, 1)); await b.close(); }
