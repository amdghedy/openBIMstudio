import { chromium } from '@playwright/test';
const URL = process.env.PROBE_URL || 'http://localhost:4173/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const out = {};
const step = (m) => console.error('[step] ' + m + ' ' + new Date().toISOString().slice(11, 19));
try {
  step('goto');
  await page.goto(URL, { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('[data-open3d]', { timeout: 120000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 90000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await page.waitForTimeout(1500);

  step('api');
  out.api = await page.evaluate(() => {
    const f = window.__OBS_CTX__.features || {};
    const keys = Object.keys(f).filter((k) => /author|wall|element|plan|model/i.test(k));
    const a = f.authoring || {};
    return { features: keys.slice(0, 30), authoring: Object.keys(a).slice(0, 60) };
  });

  step('build');
  out.result = await page.evaluate(async () => {
    const f = window.__OBS_CTX__.features || {};
    const A = f.authoring || {};
    const pick = (...names) => names.map((n) => A[n]).find((x) => typeof x === 'function');
    const create = pick('createWall', 'addWall', 'placeWall', 'createElement');
    const all = pick('getElements', 'elements', 'listElements');
    const fillet = pick('filletWalls');
    const res = { create: !!create, all: !!all, fillet: !!fillet };
    try {
      if (create && fillet) {
        // Two perpendicular walls meeting near the origin.
        const w1 = await create('wall', { start: [-4, 0], end: [0, 0], thickness: 0.2, height: 3 }, { locationLine: 'centerline', joinStatus: 'disallow' });
        const w2 = await create('wall', { start: [0, 0], end: [0, 4], thickness: 0.2, height: 3 }, { locationLine: 'centerline', joinStatus: 'disallow' });
        res.created = [w1 && w1.id, w2 && w2.id];
        if (w1 && w2) {
          res.fillet = await fillet(w1.id, w2.id, { x: -2, z: 0 }, { x: 0, z: 2 }, 1.2);
        }
      }
    } catch (e) { res.error = String(e).slice(0, 200); }
    try {
      const els = all ? await all() : null;
      const list = Array.isArray(els) ? els : (els && els.elements) || [];
      res.walls = list.filter((e) => e.type === 'wall').map((e) => ({
        id: e.id,
        start: e.params && e.params.start,
        end: e.params && e.params.end,
        arcHeight: e.params && e.params.arcHeight,
        keys: e.params ? Object.keys(e.params).slice(0, 20) : null,
      }));
    } catch (e) { res.listError = String(e).slice(0, 200); }
    return res;
  });
  await page.screenshot({ path: '/downloads/arc-probe.png' });
  step('done');
  console.log(JSON.stringify(out, null, 1));
} catch (e) { out.error = String(e).slice(0, 300); console.log(JSON.stringify(out, null, 1)); } finally { await b.close(); }
