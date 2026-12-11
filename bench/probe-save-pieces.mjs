// Where the save time goes, measured on the deployed build without touching code.
import { chromium } from '@playwright/test';
const N = Number(process.argv[2] || 10000);
const URL = process.env.OBS_URL || 'https://openbimstudio.amdghedy.workers.dev/';
const log = (o) => console.log(JSON.stringify(o));
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const c = await b.newContext({ viewport: { width: 1440, height: 900 } });
const p = await c.newPage();
p.on('dialog', (d) => d.accept().catch(() => {}));
try {
  await p.goto(URL, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await p.locator('#obs-hero-3d').click({ timeout: 110000, noWaitAfter: true });
  await p.waitForFunction(() => !document.querySelector('.obs-home.is-open'), null, { timeout: 40000 });
  await p.waitForSelector('.obs-ribbon', { timeout: 30000 });
  await p.waitForFunction(() => !!window.__OBS_CTX__?.features?.authoring, null, { timeout: 60000 });
  await p.keyboard.press('Control+p');
  const pal = p.locator('#obs-command-palette');
  await pal.waitFor({ state: 'visible', timeout: 15000 });
  await pal.locator('input').first().fill('New project');
  await p.getByText('New project', { exact: false }).first().click();
  const ni = p.locator('.obs-form-modal input').first();
  await ni.waitFor({ timeout: 15000 });
  await ni.fill(`Pieces ${N} ${Date.now()}`);
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => localStorage.getItem('obs.projects.lastId'), null, { timeout: 30000 });

  const out = await p.evaluate(async (n) => {
    const a = window.__OBS_CTX__.features.authoring;
    const proj = window.__OBS_CTX__.features.projects;
    const arr = a.getElements();
    const first = await a.createElementByType('wall', { start: [0, 0], end: [4, 0] });
    const base = arr[arr.length - 1];
    for (let i = 1; i < n; i++) {
      const clone = structuredClone(base);
      clone.id = `${base.id}-c${i}`;
      if (clone.params && Array.isArray(clone.params.start)) {
        clone.params.start = [clone.params.start[0], clone.params.start[1] + i * 0.3];
        clone.params.end = [clone.params.end[0], clone.params.end[1] + i * 0.3];
      }
      arr.push(clone);
    }
    proj.markDirty();
    await new Promise((r) => setTimeout(r, 100));
    const time = (fn) => { const t = performance.now(); const v = fn(); return { ms: performance.now() - t, v }; };
    const elementsJson = time(() => JSON.stringify(a.getElements()));
    const doc = proj.getCurrentProject();
    const docJson = time(() => JSON.stringify(doc));
    const cloneDoc = time(() => structuredClone(doc));
    const t0 = performance.now();
    await proj.saveProject(true);
    const total = performance.now() - t0;
    return {
      authored: a.getElementCount(),
      totalMs: Math.round(total),
      elementsJsonMs: Math.round(elementsJson.ms),
      elementsBytes: elementsJson.v.length,
      docJsonMs: Math.round(docJson.ms),
      docBytes: docJson.v.length,
      structuredCloneMs: Math.round(cloneDoc.ms),
    };
  }, N);
  log({ n: N, out });
} catch (e) {
  log({ n: N, stage: 'error', message: String(e).slice(0, 300) });
}
await b.close();
