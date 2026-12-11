// Live probe: can a user actually press Cancel during a running IFC import?
// Inline-style polling (the loader sets style.display flex/none) + a real mouse
// click on the button's coordinates, then the queue state decides.
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';

const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const IFC = process.env.IFC ?? 'bench/fixtures/large.ifc';
const OUT = process.env.OUT ?? '/downloads';
const COPIES = Number(process.env.COPIES ?? 10);
const base = IFC.split('/').pop().replace(/\.ifc$/i, '');
const r = { base: BASE, file: IFC, copies: COPIES, errors: [] };

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on('pageerror', (e) => r.errors.push(String(e).slice(0, 300)));

try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('#obs-hero-3d', { timeout: 60000 });
  await page.click('#obs-hero-3d');
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.fragments, null, { timeout: 90000 });
  await page.evaluate(() => {
    const loader = (window).__OBS_CTX__.features.appLoader;
    const ob = loader.begin.bind(loader);
    window.__probe = { begins: [] };
    loader.begin = (msg, opts) => { window.__probe.begins.push({ msg, cancellable: !!(opts && opts.cancellable) }); return ob(msg, opts); };
  });

  const b64 = readFileSync(IFC).toString('base64');
  const dropAt = Date.now();
  await page.evaluate(({ base, b64, copies }) => {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const dt = new DataTransfer();
    for (let i = 0; i < copies; i++) dt.items.add(new File([arr], i === 0 ? `${base}.ifc` : `${base}-${i + 1}.ifc`, { type: 'application/octet-stream' }));
    (window).__OBS_CTX__.rightHost.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, { base, b64, copies: COPIES });
  r.droppedAtMs = Date.now() - dropAt;

  // Catch the overlay while its inline display is flex.
  let caught = null;
  while (Date.now() - dropAt < 80000) {
    const s = await page.evaluate(() => {
      const ov = document.getElementById('obs-app-loader');
      const btn = ov?.querySelector('button');
      if (!ov || ov.style.display !== 'flex') return { flex: false, inline: ov ? ov.style.display : 'absent' };
      const rect = btn?.getBoundingClientRect();
      return {
        flex: true,
        text: (ov.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 140),
        btn: btn ? { text: (btn.textContent ?? '').trim(), display: btn.style.display, w: Math.round(rect?.width ?? 0), x: (rect?.x ?? 0) + (rect?.width ?? 0) / 2, y: (rect?.y ?? 0) + (rect?.height ?? 0) / 2 } : null,
      };
    });
    if (s.flex) { caught = s; break; }
    await page.waitForTimeout(50);
  }
  r.caughtAtMs = Date.now() - dropAt;
  r.caught = caught;
  if (caught) {
    try { await page.screenshot({ path: `${OUT}/import-cancel-live-overlay.png`, timeout: 20000 }); r.screenshot = true; } catch (e) { r.screenshot = String(e).slice(0, 120); }
    const c0 = Date.now();
    try {
      if (caught.btn) await page.mouse.click(caught.btn.x, caught.btn.y);
      r.clickedAtMs = Date.now() - dropAt;
      await page.waitForFunction(() => {
        const ov = document.getElementById('obs-app-loader');
        return !ov || ov.style.display !== 'flex';
      }, null, { timeout: 60000 });
      r.overlayClosedAfterClickMs = Date.now() - c0;
    } catch (e) { r.clickError = String(e).slice(0, 200); }
  }
  await page.waitForTimeout(3000);
  try { await page.screenshot({ path: `${OUT}/import-cancel-live-after.png`, timeout: 20000 }); } catch { /* */ }
  r.final = await page.evaluate(() => ({
    begins: (window).__probe?.begins ?? [],
    overlay: (() => { const ov = document.getElementById('obs-app-loader'); return ov ? ov.style.display : 'absent'; })(),
    bodyPointerEvents: document.body.style.pointerEvents || '(unset)',
    fragments: (window).__OBS_CTX__?.fragments?.list?.size ?? null,
    phases: ((window).__OBS_CTX__?.features?.importer?.lastImportPhases?.() ?? []).map((p) => ({ file: p.file, convertMs: Math.round(p.convertMs ?? 0) })),
    rows: [...document.querySelectorAll('[data-uid]')].map((x) => (x.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)).slice(0, 12),
  }));
  try { await page.click('.obs-ribbon', { position: { x: 10, y: 10 }, timeout: 15000 }); r.shellClickable = true; } catch (e) { r.shellClickable = String(e).slice(0, 120); }
} catch (e) { r.fatal = String(e).slice(0, 300); }
finally { console.log(JSON.stringify(r, null, 2)); await browser.close(); }
