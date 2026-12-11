import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
const URL = process.env.PROBE_URL || 'http://127.0.0.1:3000/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const out = {};
const logs = [];
page.on('console', (m) => logs.push(`[${m.type()}] ${(m.text()||'').slice(0,160)}`));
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
  await page.waitForTimeout(1200);
  await drop('tests/fixtures/ifc-corpus/generated-small.ifc', 'small-a.ifc');
  await page.waitForFunction(() => window.__OBS_CTX__.fragments.list.size >= 1, null, { timeout: 40000 });
  await drop('tests/fixtures/ifc-corpus/generated-small.ifc', 'small-b.ifc');
  await page.waitForFunction(() => window.__OBS_CTX__.fragments.list.size >= 2, null, { timeout: 40000 });
  out.models = await page.evaluate(() => [...window.__OBS_CTX__.fragments.list.keys()]);
  out.loaderIdle = await page.evaluate(async () => {
    const t0 = Date.now();
    const idle = () => !(window.__OBS_CTX__.features.appLoader?.isActive?.() ?? false);
    while (!idle() && Date.now() - t0 < 20000) await new Promise((r) => setTimeout(r, 250));
    return { idle: idle(), waitedMs: Date.now() - t0, method: window.__OBS_CTX__.features.clash.getMethod?.() ?? null };
  });
  await page.waitForTimeout(1500);
  out.run = await page.evaluate(async () => {
    const c = window.__OBS_CTX__.features.clash;
    const ids = [...window.__OBS_CTX__.fragments.list.keys()];
    c.setSelections([ids[0]], [ids[1]]);
    try { await c.run(); } catch (e) { return { err: String(e).slice(0, 200) }; }
    await new Promise((r) => setTimeout(r, 5000));
    const list = c.listClashes?.() ?? [];
    return { count: list.length, sample: list.slice(0, 2).map((x) => ({ a: x.aId ?? x.a, b: x.bId ?? x.b })) };
  });
} catch (e) { out.error = String(e && e.message || e).slice(0, 200); }
out.logs = logs.filter((l) => /clash|scope|selection|method/i.test(l)).slice(-10);
console.log(JSON.stringify(out, null, 1).slice(0, 1200));
await b.close();
