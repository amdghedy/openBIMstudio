// Continuous-draw autosave behaviour at a large authored count.
// Seeds N authored walls, then keeps editing for DURATION_MS and counts saves
// and the worst main-thread block. Run: node bench/probe-autosave-draw.mjs 10000 45000
import { chromium } from '@playwright/test';
const N = Number(process.argv[2] || 10000);
const DUR = Number(process.argv[3] || 45000);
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
  await ni.fill(`Draw ${N} ${Date.now()}`);
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => localStorage.getItem('obs.projects.lastId'), null, { timeout: 30000 });

  const out = await p.evaluate(async ({ n, dur }) => {
    const a = window.__OBS_CTX__.features.authoring;
    const proj = window.__OBS_CTX__.features.projects;
    const arr = a.getElements();
    const first = await a.createElementByType('wall', { start: [0, 0], end: [4, 0] });
    if (!first) return { error: 'seed wall failed' };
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
    await new Promise((r) => setTimeout(r, 50));
    let saves = 0, last = null;
    const lts = [];
    try { new PerformanceObserver((l) => { for (const e of l.getEntries()) lts.push(e.duration); }).observe({ entryTypes: ['longtask'] }); } catch {}
    const poll = setInterval(() => {
      const s = proj.getSaveState?.()?.state ?? null;
      if (s === 'saving' && last !== 'saving') saves++;
      last = s;
    }, 40);
    const t0 = performance.now();
    let drawn = 0;
    while (performance.now() - t0 < dur) {
      const id = await a.createElementByType('wall', { start: [10, 10 + (drawn % 50)], end: [14, 10 + (drawn % 50)] });
      if (id) drawn++;
      await new Promise((r) => setTimeout(r, 150));
    }
    clearInterval(poll);
    const elapsed = performance.now() - t0;
    return {
      authored: a.getElementCount(),
      drawnDuringWindow: drawn,
      windowMs: Math.round(elapsed),
      saves,
      savesPerMinute: Math.round((saves / elapsed) * 60000),
      longTasks: lts.length,
      longestTaskMs: lts.length ? Math.round(Math.max(...lts)) : 0,
      blockTotalMs: Math.round(lts.reduce((s, v) => s + v, 0)),
      finalDirty: proj.isDirty?.(),
    };
  }, { n: N, dur: DUR });
  log({ n: N, out });
} catch (e) {
  log({ n: N, stage: 'error', message: String(e).slice(0, 300) });
}
await b.close();
