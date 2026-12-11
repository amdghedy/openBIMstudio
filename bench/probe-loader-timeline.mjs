import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const IFC = process.env.IFC ?? 'bench/fixtures/large.ifc';
const COPIES = Number(process.env.COPIES ?? 6);
const base = IFC.split('/').pop().replace(/\.ifc$/i, '');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const r = {};
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('#obs-hero-3d', { timeout: 60000 });
  await page.click('#obs-hero-3d');
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.fragments, null, { timeout: 90000 });
  r.hooked = await page.evaluate(() => {
    const l = (window).__OBS_CTX__.features.appLoader;
    const ob = l.begin.bind(l), of = l.finish.bind(l);
    window.__tl = [];
    l.begin = (m, o) => { window.__tl.push({ t: Math.round(performance.now()), ev: 'begin', msg: m, cancellable: !!(o && o.cancellable) }); return ob(m, o); };
    l.finish = () => { const ov = document.getElementById('obs-app-loader'); const d = ov ? ov.style.display : 'absent'; window.__tl.push({ t: Math.round(performance.now()), ev: 'finish', displayBefore: d }); const x = of(); return x; };
    window.__nodes = document.querySelectorAll('[id="obs-app-loader"]').length;
    return { loaderIsFeature: l === (window).__OBS_CTX__.features.appLoader, nodes: window.__nodes };
  });
  const b64 = readFileSync(IFC).toString('base64');
  await page.evaluate(({ base, b64, copies }) => {
    const bin = atob(b64); const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const dt = new DataTransfer();
    for (let i = 0; i < copies; i++) dt.items.add(new File([arr], i === 0 ? `${base}.ifc` : `${base}-${i + 1}.ifc`, { type: 'application/octet-stream' }));
    (window).__OBS_CTX__.rightHost.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, { base, b64, copies: COPIES });
  await page.waitForTimeout(25000);
  r.timeline = await page.evaluate(() => window.__tl);
  r.nodesAfter = await page.evaluate(() => document.querySelectorAll('[id="obs-app-loader"]').length);
  r.final = await page.evaluate(() => ({
    overlay: (() => { const ov = document.getElementById('obs-app-loader'); return ov ? ov.style.display : 'absent'; })(),
    phases: ((window).__OBS_CTX__?.features?.importer?.lastImportPhases?.() ?? []).length,
  }));
} catch (e) { r.fatal = String(e).slice(0, 300); }
finally { console.log(JSON.stringify(r, null, 2)); await browser.close(); }
