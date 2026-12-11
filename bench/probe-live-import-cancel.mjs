// Live probe for the cancellable IFC import overlay (PR #479).
// Drives the DEPLOYED app's real UI: home -> 3D platform, real multi-file drop,
// records every appLoader.begin() call (message + cancellable flag), samples the
// overlay from inside the page, then clicks Cancel and checks the app recovers.
//   BASE=https://... COPIES=6 node bench/probe-live-import-cancel.mjs
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';

const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const IFC = process.env.IFC ?? 'bench/fixtures/large.ifc';
const OUT = process.env.OUT ?? '/downloads';
const COPIES = Number(process.env.COPIES ?? 6);
const DETECT_MS = Number(process.env.DETECT_MS ?? 60000);
const base = IFC.split('/').pop().replace(/\.ifc$/i, '');
const result = { base: BASE, file: IFC, copies: COPIES, errors: [], steps: [] };

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on('pageerror', (e) => result.errors.push(String(e).slice(0, 300)));

try {
  const t0 = Date.now();
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('#obs-hero-3d', { timeout: 60000 });
  await page.click('#obs-hero-3d');
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.fragments, null, { timeout: 90000 });

  // Instrument inside the page: loader calls + overlay transitions.
  await page.evaluate(() => {
    const ctx = (window).__OBS_CTX__;
    const loader = ctx.features.appLoader;
    const w = { begins: [], transitions: [], intervalFired: 0 };
    (window).__probe = w;
    const origBegin = loader.begin.bind(loader);
    loader.begin = (msg, opts) => {
      w.begins.push({ t: Math.round(performance.now()), msg, cancellable: !!(opts && opts.cancellable), hasOnCancel: !!(opts && opts.onCancel) });
      return origBegin(msg, opts);
    };
    const snap = () => {
      const ov = document.getElementById('obs-app-loader');
      const btn = ov ? ov.querySelector('button') : null;
      const visible = !!ov && getComputedStyle(ov).display !== 'none';
      const cancelVisible = !!btn && getComputedStyle(btn).display !== 'none' && (btn.getBoundingClientRect().width > 0);
      const state = `${visible ? 'overlay' : 'none'}/${cancelVisible ? 'cancel' : 'nocancel'}`;
      const last = w.transitions[w.transitions.length - 1];
      if (!last || last.state !== state) w.transitions.push({ t: Math.round(performance.now()), state, text: (ov?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 120) });
    };
    snap();
    setInterval(() => { w.intervalFired++; snap(); }, 50);
  });
  result.steps.push({ step: 'platform entered + instrumented', ms: Date.now() - t0 });

  const b64 = readFileSync(IFC).toString('base64');
  await page.evaluate(({ base, b64, copies }) => {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const host = (window).__OBS_CTX__.rightHost;
    const dt = new DataTransfer();
    for (let i = 0; i < copies; i++) dt.items.add(new File([arr], i === 0 ? `${base}.ifc` : `${base}-${i + 1}.ifc`, { type: 'application/octet-stream' }));
    host.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, { base, b64, copies: COPIES });
  const dropAt = Date.now();
  result.steps.push({ step: 'dropped', ms: dropAt - t0 });

  // Wait for the overlay to show with a visible Cancel, sampled from page state.
  let sawCancel = false;
  while (Date.now() - dropAt < DETECT_MS) {
    const st = await page.evaluate(() => {
      const w = (window).__probe;
      const ov = document.getElementById('obs-app-loader');
      const btn = ov ? ov.querySelector('button') : null;
      return {
        transitions: w.transitions.slice(-12),
        begins: w.begins.slice(-6),
        intervalFired: w.intervalFired,
        now: { display: ov ? getComputedStyle(ov).display : 'absent', cancel: btn ? { text: btn.textContent.trim(), display: getComputedStyle(btn).display, w: Math.round(btn.getBoundingClientRect().width) } : null, text: (ov?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 120) },
        rows: [...document.querySelectorAll('[data-uid]')].map((r) => (r.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 90)).slice(0, 3),
      };
    });
    result.lastSample = st;
    if (st.now.display !== 'none' && st.now.display !== 'absent' && st.now.cancel && st.now.cancel.w > 0) { sawCancel = true; break; }
    if (st.begins.length && !st.now.cancel) { /* overlay may have finished; keep waiting for next begin */ }
    await page.waitForTimeout(150);
  }
  result.sawCancelWhileLive = sawCancel;
  await page.screenshot({ path: `${OUT}/import-cancel-1-overlay.png` });

  if (sawCancel) {
    const c0 = Date.now();
    await page.click('#obs-app-loader button', { timeout: 30000 });
    result.steps.push({ step: 'clicked Cancel', ms: Date.now() - c0 });
    try {
      await page.waitForFunction(() => {
        const ov = document.getElementById('obs-app-loader');
        return !ov || getComputedStyle(ov).display === 'none';
      }, null, { timeout: 60000 });
      result.overlayHiddenAfterMs = Date.now() - c0;
    } catch { result.overlayHiddenAfterMs = -1; }
  }
  await page.waitForTimeout(3000);
  await page.screenshot({ path: `${OUT}/import-cancel-2-after.png` });

  result.final = await page.evaluate(() => {
    const w = (window).__probe;
    const ov = document.getElementById('obs-app-loader');
    return {
      begins: w.begins, transitions: w.transitions, intervalFired: w.intervalFired,
      overlay: ov ? getComputedStyle(ov).display : 'absent',
      bodyPointerEvents: document.body.style.pointerEvents || '(unset)',
      ribbonPointerEvents: document.querySelector('.obs-ribbon')?.style.pointerEvents || '(unset)',
      cursor: document.documentElement.style.cursor || '(unset)',
      fragments: (window).__OBS_CTX__?.fragments?.list?.size ?? null,
      phases: ((window).__OBS_CTX__?.features?.importer?.lastImportPhases?.() ?? []).map((p) => ({ file: p.file, convertMs: Math.round(p.convertMs ?? 0) })),
      rows: [...document.querySelectorAll('[data-uid]')].map((r) => (r.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 130)).slice(0, 8),
    };
  });
  try {
    await page.click('.obs-ribbon', { position: { x: 10, y: 10 }, timeout: 10000 });
    result.shellClickable = true;
  } catch (e) { result.shellClickable = String(e).slice(0, 160); }
} catch (e) {
  result.fatal = String(e).slice(0, 400);
  try { await page.screenshot({ path: `${OUT}/import-cancel-error.png` }); } catch { /* */ }
} finally {
  console.log(JSON.stringify(result, null, 2));
  await browser.close();
}
