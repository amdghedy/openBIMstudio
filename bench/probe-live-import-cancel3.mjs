// Live probe: does the Cancel button become clickable during a running IFC import,
// and does clicking it stop the queue? Real mouse click via Playwright actionability.
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const IFC = process.env.IFC ?? 'bench/fixtures/large.ifc';
const OUT = process.env.OUT ?? '/downloads';
const COPIES = Number(process.env.COPIES ?? 12);
const base = IFC.split('/').pop().replace(/\.ifc$/i, '');
const r = { base: BASE, copies: COPIES, errors: [] };
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on('pageerror', (e) => r.errors.push(String(e).slice(0, 200)));
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('#obs-hero-3d', { timeout: 60000 });
  await page.click('#obs-hero-3d');
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.fragments, null, { timeout: 90000 });
  await page.evaluate(() => {
    const l = (window).__OBS_CTX__.features.appLoader; const ob = l.begin.bind(l);
    window.__probe = { begins: [] };
    l.begin = (m, o) => { window.__probe.begins.push({ msg: m, cancellable: !!(o && o.cancellable) }); return ob(m, o); };
  });
  const b64 = readFileSync(IFC).toString('base64');
  await page.evaluate(({ base, b64, copies }) => {
    const bin = atob(b64); const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const dt = new DataTransfer();
    for (let i = 0; i < copies; i++) dt.items.add(new File([arr], i === 0 ? `${base}.ifc` : `${base}-${i + 1}.ifc`, { type: 'application/octet-stream' }));
    (window).__OBS_CTX__.rightHost.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, { base, b64, copies: COPIES });
  const dropAt = Date.now();
  const doneBeforeClick = await page.evaluate(() => ((window).__OBS_CTX__.features.importer.lastImportPhases() ?? []).length);
  r.phasesAtDrop = doneBeforeClick;
  // Does Cancel become actionable while the queue is still running?
  const c0 = Date.now();
  let clicked = false;
  try {
    await page.locator('#obs-app-loader button').click({ timeout: 60000 });
    clicked = true;
  } catch (e) { r.clickError = String(e).slice(0, 200); }
  r.clickWaitMs = Date.now() - c0;
  r.clicked = clicked;
  try { await page.screenshot({ path: `${OUT}/import-cancel-clicked.png`, timeout: 15000 }); } catch { /* */ }
  await page.waitForTimeout(2500);
  try { await page.screenshot({ path: `${OUT}/import-cancel-after.png`, timeout: 15000 }); } catch { /* */ }
  r.final = await page.evaluate(() => ({
    begins: (window).__probe?.begins ?? [],
    overlay: (() => { const ov = document.getElementById('obs-app-loader'); return ov ? ov.style.display : 'absent'; })(),
    fragments: (window).__OBS_CTX__?.fragments?.list?.size ?? null,
    phases: ((window).__OBS_CTX__?.features?.importer?.lastImportPhases?.() ?? []).map((p) => ({ file: p.file, convertMs: Math.round(p.convertMs ?? 0) })),
    rows: [...document.querySelectorAll('[data-uid]')].map((x) => (x.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)).slice(0, 14),
  }));
} catch (e) { r.fatal = String(e).slice(0, 300); }
finally { console.log(JSON.stringify(r, null, 2)); await browser.close(); }
