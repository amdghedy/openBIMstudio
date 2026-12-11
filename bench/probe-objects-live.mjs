import { chromium } from '@playwright/test';
import fs from 'node:fs';
const log = (o) => console.log(JSON.stringify(o));
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const c = await b.newContext({ viewport: { width: 1440, height: 900 } });
const p = await c.newPage();
const bar = () => p.evaluate(() => {
  const label = [...document.querySelectorAll('span')].find((s) => s.textContent?.trim() === 'Objects');
  const host = label?.parentElement;
  return host ? host.innerText.replace(/\s+/g, ' ').slice(0, 160) : null;
});
try {
  await p.goto(process.env.OBS_URL, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await p.locator('#obs-hero-3d').click({ timeout: 110000, noWaitAfter: true });
  await p.waitForFunction(() => !document.querySelector('.obs-home.is-open'), null, { timeout: 40000 });
  await p.waitForSelector('.obs-ribbon', { timeout: 30000 });
  log({ stage: 'boot', bar: await bar() });
  const bytes = [...fs.readFileSync('tests/fixtures/ifc-corpus/generated-small.ifc')];
  await p.evaluate(async ({ bytes }) => { const host = window.__OBS_CTX__.rightHost; const dt = new DataTransfer(); dt.items.add(new File([new Uint8Array(bytes).buffer], 'small.ifc', { type: 'application/octet-stream' })); host.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); }, { bytes });
  await p.waitForTimeout(12000);
  log({ stage: 'after-ifc', bar: await bar(), authored: await p.evaluate(() => window.__OBS_CTX__.features.authoring.getElementCount()),
    frag: await p.evaluate(() => { const e = [...window.__OBS_CTX__.fragments.list.entries()][0]; if (!e) return null; const [k, v] = e; const nums = {}; for (const key of Object.keys(v || {})) { const val = v[key]; if (typeof val === 'number') nums[key] = val; else if (val && typeof val === 'object' && typeof val.size === 'number') nums[key] = val.size; } return { nums }; }) });
  await p.screenshot({ path: '/downloads/objects-582-full.png' });
  const sb = p.locator('.obs-statusbar, .obs-status-bar, footer').first();
  await sb.screenshot({ path: '/downloads/objects-582-bar.png' }).catch((e) => log({ stage: 'bar-shot-fail', m: String(e).slice(0,120) }));
} catch (e) { log({ stage: 'error', message: String(e).slice(0, 300) }); }
await b.close();
