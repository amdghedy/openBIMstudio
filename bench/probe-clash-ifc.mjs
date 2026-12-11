import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
const URL = process.env.PROBE_URL || 'http://127.0.0.1:3000/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const out = {};
const drop = async (path, name) => {
  const bytes = [...readFileSync(path)];
  await page.evaluate(async ({ bytes, name }) => {
    const host = window.__OBS_CTX__.rightHost;
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(bytes).buffer], name, { type: 'application/octet-stream' }));
    host.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, { bytes, name });
};
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('[data-open3d]', { timeout: 120000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 90000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await page.waitForTimeout(1500);
  await drop('tests/fixtures/ifc-corpus/third-party/duplex-a.ifc', 'duplex-a.ifc');
  await page.waitForTimeout(12000);
  await drop('tests/fixtures/ifc-corpus/third-party/duplex-mep.ifc', 'duplex-mep.ifc');
  await page.waitForTimeout(16000);
  out.models = await page.evaluate(() => [...window.__OBS_CTX__.fragments.list.keys()]);
  out.run = await page.evaluate(async () => {
    const c = window.__OBS_CTX__.features.clash;
    const ids = [...window.__OBS_CTX__.fragments.list.keys()];
    if (ids.length < 2) return { err: 'fewer than 2 models', ids };
    c.setSelections([ids[0]], [ids[1]]);
    try { await c.run(); } catch (e) { return { err: String(e).slice(0, 200) }; }
    await new Promise((r) => setTimeout(r, 6000));
    const list = c.listClashes?.() ?? [];
    return { count: list.length, sample: list.slice(0, 3).map((x) => ({ a: x.aId ?? x.a, b: x.bId ?? x.b })) };
  });
} catch (e) { out.error = String(e && e.message || e).slice(0, 200); }
console.log(JSON.stringify(out, null, 1).slice(0, 1500));
await b.close();
