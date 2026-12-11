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
  await p.goto(process.env.OBS_URL || 'http://127.0.0.1:3000/', { waitUntil: 'domcontentloaded', timeout: 90000 });
  await p.locator('#obs-hero-3d').click({ timeout: 60000 });
  await p.waitForFunction(() => !document.querySelector('.obs-home.is-open'), null, { timeout: 30000 });
  await p.waitForSelector('.obs-ribbon', { timeout: 30000 });
  log({ stage: 'boot', bar: await bar() });
  const ribbon = p.locator('.obs-ribbon');
  await ribbon.getByRole('button', { name: 'View', exact: true }).click();
  await ribbon.getByRole('button', { name: 'Plan', exact: true }).click();
  await p.locator('#obs-plan-cmdline input').waitFor({ timeout: 30000 });
  const cl = p.locator('#obs-plan-cmdline input');
  await cl.click(); await cl.fill('WA'); await cl.press('Enter');
  await p.waitForTimeout(600);
  const pts = await p.evaluate(() => { const svg = document.querySelector('.obs-plan-overlay svg'); const to=(x,y)=>{const q=svg.createSVGPoint();q.x=x;q.y=y;const s=q.matrixTransform(svg.getScreenCTM());return{x:s.x,y:s.y}}; return {a:to(-2,1.5),b:to(2,1.5)}; });
  await p.mouse.click(pts.a.x, pts.a.y); await p.waitForTimeout(400); await p.mouse.click(pts.b.x, pts.b.y); await p.waitForTimeout(900);
  await p.keyboard.press('Escape');
  log({ stage: 'after-wall', bar: await bar(), authored: await p.evaluate(() => window.__OBS_CTX__.features.authoring.getElementCount()) });
  const bytes = [...fs.readFileSync('tests/fixtures/ifc-corpus/generated-small.ifc')];
  await p.evaluate(async ({ bytes }) => { const host = window.__OBS_CTX__.rightHost; const dt = new DataTransfer(); dt.items.add(new File([new Uint8Array(bytes).buffer], 'small.ifc', { type: 'application/octet-stream' })); host.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); }, { bytes });
  await p.waitForTimeout(10000);
  await p.screenshot({ path: '/downloads/objects-582-full.png' }); await p.locator('.obs-statusbar, .obs-status-bar').first().screenshot({ path: '/downloads/objects-582-bar.png' }).catch(()=>{}); log({ stage: 'after-ifc', bar: await bar(), authored: await p.evaluate(() => window.__OBS_CTX__.features.authoring.getElementCount()),
    frag: await p.evaluate(() => {
      const e = [...window.__OBS_CTX__.fragments.list.entries()][0];
      if (!e) return null;
      const [k, v] = e;
      const nums = {};
      for (const key of Object.keys(v || {})) { const val = v[key]; if (typeof val === 'number') nums[key] = val; else if (val && typeof val === 'object' && typeof val.size === 'number') nums[key] = val.size; }
      return { key: k, keys: Object.keys(v || {}).slice(0, 20), nums };
    }) });
} catch (e) { log({ stage: 'error', message: String(e).slice(0, 300) }); }
await b.close();
