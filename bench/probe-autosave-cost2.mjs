// Autosave cost vs authored element count, measured on the live save path.
// Injects N-1 clones into the live authored array (no re-render), marks the
// project dirty, and times saveProject() plus the long tasks it causes.
// Run: node bench/probe-autosave-cost2.mjs 2000
import { chromium } from '@playwright/test';
const N = Number(process.argv[2] || 200);
const REPS = Number(process.argv[3] || 1);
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
  const palette = p.locator('#obs-command-palette');
  await palette.waitFor({ state: 'visible', timeout: 15000 });
  await palette.locator('input').first().fill('New project');
  await p.getByText('New project', { exact: false }).first().click();
  const ni = p.locator('.obs-form-modal input').first();
  await ni.waitFor({ timeout: 15000 });
  await ni.fill(`Autosave ${N} ${Date.now()}`);
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => localStorage.getItem('obs.projects.lastId'), null, { timeout: 30000 });

  const result = await p.evaluate(async ({ n, reps }) => {
    const a = window.__OBS_CTX__.features.authoring;
    const proj = window.__OBS_CTX__.features.projects;
    const arr = a.getElements();
    const first = await a.createElementByType('wall', { start: [0, 0], end: [4, 0] });
    if (!first) return { error: 'could not create the seed wall' };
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
    const count = a.getElementCount();
    proj.markDirty();
    await new Promise((r) => setTimeout(r, 100));

    const lts = [];
    const obs = new PerformanceObserver((l) => { for (const e of l.getEntries()) lts.push(e.duration); });
    try { obs.observe({ entryTypes: ['longtask'] }); } catch {}
    const repMs = [];
    let saveMs = 0;
    for (let r = 0; r < reps; r++) {
      proj.markDirty();
      const t0 = performance.now();
      await proj.saveProject(true);
      const ms = performance.now() - t0;
      repMs.push(Math.round(ms));
      saveMs = ms;
    }
    await new Promise((r) => setTimeout(r, 200));
    obs.disconnect();
    const doc = proj.getCurrentProject() ?? {};
    return {
      count,
      saveMs: Math.round(saveMs),
      longTasks: lts.length,
      longestTaskMs: lts.length ? Math.round(Math.max(...lts)) : 0,
      docBytes: JSON.stringify(doc).length,
      repMs,
      medianMs: repMs.length ? [...repMs].sort((a, b) => a - b)[Math.floor(repMs.length / 2)] : null,
      elementsInDoc: Array.isArray(doc.elements) ? doc.elements.length : null,
    };
  }, { n: N, reps: REPS });
  log({ n: N, result });
} catch (e) {
  log({ n: N, stage: 'error', message: String(e).slice(0, 300) });
}
await b.close();
