// Autosave cost vs authored element count.
// Seeds the project document with N copies of a real drawn wall, reopens it,
// makes one small edit, and measures the autosave that follows.
// Run: node bench/probe-autosave-cost.mjs 2000
import { chromium } from '@playwright/test';
const N = Number(process.argv[2] || 200);
const URL = process.env.OBS_URL || 'https://openbimstudio.amdghedy.workers.dev/';
const log = (o) => console.log(JSON.stringify(o));

const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const c = await b.newContext({ viewport: { width: 1440, height: 900 } });
const p = await c.newPage();
p.on('dialog', (d) => d.accept().catch(() => {}));

async function boot() {
  await p.goto(URL, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await p.locator('#obs-hero-3d').click({ timeout: 110000, noWaitAfter: true });
  await p.waitForFunction(() => !document.querySelector('.obs-home.is-open'), null, { timeout: 40000 });
  await p.waitForSelector('.obs-ribbon', { timeout: 30000 });
  await p.waitForFunction(() => !!window.__OBS_CTX__?.features?.authoring, null, { timeout: 60000 });
}

async function newProject(name) {
  await p.keyboard.press('Control+p');
  const palette = p.locator('#obs-command-palette');
  await palette.waitFor({ state: 'visible', timeout: 15000 });
  await palette.locator('input').first().fill('New project');
  await p.getByText('New project', { exact: false }).first().click();
  const nameInput = p.locator('.obs-form-modal input').first();
  await nameInput.waitFor({ timeout: 15000 });
  await nameInput.fill(name);
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => localStorage.getItem('obs.projects.lastId'), null, { timeout: 30000 });
  await p.waitForFunction(() => !window.__OBS_CTX__?.features?.projects?.isTransitioning?.(), null, { timeout: 30000 });
  return p.evaluate(() => localStorage.getItem('obs.projects.lastId'));
}

async function drawOneWall() {
  const ribbon = p.locator('.obs-ribbon');
  await ribbon.getByRole('button', { name: 'View', exact: true }).click();
  await ribbon.getByRole('button', { name: 'Plan', exact: true }).click();
  await p.locator('#obs-plan-cmdline input').waitFor({ timeout: 30000 });
  await p.waitForFunction(() => !!document.querySelector('.obs-plan-overlay svg'), null, { timeout: 30000 });
  const cl = p.locator('#obs-plan-cmdline input');
  await cl.click(); await cl.fill('WA'); await cl.press('Enter');
  await p.waitForTimeout(600);
  const pts = await p.evaluate(() => {
    const svg = document.querySelector('.obs-plan-overlay svg');
    const to = (x, y) => { const q = svg.createSVGPoint(); q.x = x; q.y = y; const s = q.matrixTransform(svg.getScreenCTM()); return { x: s.x, y: s.y }; };
    return { a: to(-2, 1.5), b: to(2, 1.5) };
  });
  await p.mouse.click(pts.a.x, pts.a.y); await p.waitForTimeout(400);
  await p.mouse.click(pts.b.x, pts.b.y); await p.waitForTimeout(900);
  await p.keyboard.press('Escape');
  return p.evaluate(() => window.__OBS_CTX__.features.authoring.getElementCount());
}

try {
  await boot();
  const projectId = await newProject(`Autosave cost ${N} ${Date.now()}`);
  log({ n: N, projectId, drawn: await drawOneWall() });
  await p.evaluate(async () => { try { await window.__OBS_CTX__.features.projects.saveProject(true); } catch (e) { console.warn('flush failed', e); } });
  log({ n: N, afterFlush: await p.evaluate(() => ({ dirty: window.__OBS_CTX__.features.projects.isDirty?.(), state: window.__OBS_CTX__.features.projects.getSaveState?.() })) });

  // Seed the stored document with N copies of the drawn wall.
  const seeded = await p.evaluate(async ({ n, projectId }) => {
    const dbs = await indexedDB.databases();
    const name = (dbs.find((d) => d.name && d.name.startsWith('open-bim-studio')) || {}).name;
    const db = await new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const doc = await new Promise((res, rej) => {
      const tx = db.transaction('projects', 'readonly');
      const req = tx.objectStore('projects').get(projectId);
      req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error);
    });
    if (!doc || !doc.elements || !doc.elements.length) return { error: 'no doc/elements', hasDoc: !!doc };
    const base = doc.elements[0];
    const out = [base];
    for (let i = 1; i < n; i++) {
      const clone = JSON.parse(JSON.stringify(base));
      clone.id = `${base.id}-c${i}`;
      const dy = i * 0.3;
      if (clone.params && Array.isArray(clone.params.start) && Array.isArray(clone.params.end)) {
        clone.params.start = [clone.params.start[0], clone.params.start[1] + dy];
        clone.params.end = [clone.params.end[0], clone.params.end[1] + dy];
      }
      out.push(clone);
    }
    doc.elements = out;
    const bytes = JSON.stringify(doc).length;
    await new Promise((res, rej) => {
      const tx = db.transaction('projects', 'readwrite');
      tx.objectStore('projects').put(doc);
      tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
    });
    db.close();
    return { dbName: name, elements: out.length, docBytes: bytes };
  }, { n: N, projectId });
  log({ n: N, seeded });

  // Reopen the seeded project in the same page so the live element store holds
  // all N, then make one small edit. (A full reload would add another ~40 s boot
  // and this has to fit a single run window.)
  await p.evaluate(async (id) => {
    const proj = window.__OBS_CTX__.features.projects;
    try { await proj.openProject(id); } catch (e) { console.warn('openProject failed', e); }
  }, projectId);
  await p.waitForFunction(() => (window.__OBS_CTX__?.features?.authoring?.getElementCount?.() ?? 0) > 1, null, { timeout: 90000 }).catch(() => {});
  const loaded = await p.evaluate(() => window.__OBS_CTX__.features.authoring.getElementCount());
  log({ n: N, loadedElements: loaded });

  await p.evaluate(() => {
    window.__LT__ = [];
    try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__LT__.push(e.duration); }).observe({ entryTypes: ['longtask'] }); } catch {}
  });
  const save = await p.evaluate(async () => {
    const a = window.__OBS_CTX__.features.authoring;
    const proj = window.__OBS_CTX__.features.projects;
    const t0 = performance.now();
    await a.createElementByType('wall', { start: [10, 10], end: [14, 10] });
    const tEdit = performance.now();
    await new Promise((resolve) => {
      const tick = () => {
        if (proj.isDirty?.() === false) resolve();
        else if (performance.now() - tEdit > 120000) resolve();
        else setTimeout(tick, 25);
      };
      tick();
    });
    const ms = performance.now() - tEdit;
    const lt = window.__LT__ || [];
    return {
      editMs: Math.round(tEdit - t0),
      saveMs: Math.round(ms),
      longTasks: lt.length,
      longestTaskMs: lt.length ? Math.round(Math.max(...lt)) : 0,
      docBytes: JSON.stringify(proj.getCurrentProject?.() ?? {}).length,
    };
  });
  log({ n: N, save });
  await p.screenshot({ path: `/downloads/autosave-cost-${N}.png` });
} catch (e) {
  log({ n: N, stage: 'error', message: String(e).slice(0, 300) });
}
await b.close();
