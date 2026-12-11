// The number a person feels: click on "3D BIM Platform" -> a wall is on the canvas.
// Cold browser context per rep. Deployed site by default.
//   node bench/probe-click-to-wall.mjs [reps] [cpuThrottleRate]
// Per rep it reports the whole span and its pieces, plus the main-thread long tasks and
// the longest frame gaps inside the window, so "what dominates it" has numbers.
import { chromium } from '@playwright/test';

const URL = process.env.OBS_URL || 'https://openbimstudio.amdghedy.workers.dev/';
const REPS = Number(process.argv[2] || 2);
const RATE = Number(process.argv[3] || 4);
const SHOTS = '/tmp/shots';

const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const rows = [];
for (let i = 0; i < REPS; i++) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  p.on('dialog', (d) => d.accept());
  const cdp = await ctx.newCDPSession(p);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: RATE });
  const row = { rep: i + 1, rate: RATE };
  try {
    await p.goto(URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await p.waitForSelector('.obs-home.is-open', { state: 'visible', timeout: 120000 });
    row.landingMs = await p.evaluate(() => Math.round(performance.now()));

    // Instrument before the click: long tasks and frame gaps, stamped on the same clock as t0.
    await p.evaluate(() => {
      window.__PROBE = { t0: 0, longTasks: [], gaps: [] };
      try {
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) window.__PROBE.longTasks.push({ at: Math.round(e.startTime), ms: Math.round(e.duration) });
        }).observe({ entryTypes: ['longtask'] });
      } catch { /* no longtask support */ }
      let last = 0;
      const tick = (t) => {
        if (last) { const gap = Math.round(t - last); if (gap > 120) window.__PROBE.gaps.push({ at: Math.round(t), ms: gap }); }
        last = t;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });

    // t0: the click itself.
    const t0 = Date.now();
    await p.evaluate(() => { window.__PROBE.t0 = Math.round(performance.now()); document.querySelector('[data-open3d]').click(); });

    let opened = false;
    for (let k = 0; k < 90 && !opened; k++) {
      await p.keyboard.press('Control+p');
      try {
        await p.waitForSelector('#obs-command-palette input', { timeout: 1200 });
        await p.fill('#obs-command-palette input', 'Arc Wall');
        await p.waitForTimeout(250);
        const hit = await p.locator('#obs-command-palette >> text=Curved / Arc Wall Tool').count();
        if (hit > 0) opened = true; else await p.keyboard.press('Escape');
      } catch { await p.keyboard.press('Escape').catch(() => {}); }
    }
    if (!opened) throw new Error('palette never offered the arc wall command');
    row.paletteReadyMs = Date.now() - t0;

    try { await p.locator('#obs-command-palette >> text=Curved / Arc Wall Tool').first().click({ timeout: 4000 }); }
    catch { await p.keyboard.press('Enter'); }
    await p.waitForSelector('#obs-arc-wall-modal', { timeout: 20000 });
    row.dialogOpenMs = Date.now() - t0;
    const set = async (id, v) => p.evaluate(([id, v]) => {
      const el = document.getElementById(id);
      el.value = String(v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, [id, v]);
    await set('obs-arc-radius', 1.2);
    await set('obs-arc-sweep', 90);
    await set('obs-arc-thickness', 0.2);
    await set('obs-arc-height', 3);
    row.fieldsFilledMs = Date.now() - t0;
    await p.click('#obs-arc-place-btn');
    row.placeClickedMs = Date.now() - t0;

    // Wall in the store, then two drawn frames.
    await p.waitForFunction(() => (window.__OBS_CTX__?.features?.authoring?.getElements?.() || []).some((e) => e.type === 'wall'), null, { timeout: 90000, polling: 50 });
    row.wallInStoreMs = Date.now() - t0;
    await p.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => res(true)))));
    row.clickToWallMs = Date.now() - t0;
    row.walls = await p.evaluate(() => (window.__OBS_CTX__.features.authoring.getElements() || []).filter((e) => e.type === 'wall').length);
    await p.screenshot({ path: `${SHOTS}/c2w-${RATE}x-${i + 1}-wall.png` });

    const probe = await p.evaluate(() => {
      const P = window.__PROBE; const off = P.t0;
      const rel = (x) => Math.round(x - off);
      return {
        longTasks: P.longTasks.filter((e) => e.at >= off - 50).map((e) => ({ at: rel(e.at), ms: e.ms })).sort((a, b2) => b2.ms - a.ms).slice(0, 8),
        longTaskTotalMs: P.longTasks.filter((e) => e.at >= off - 50).reduce((s, e) => s + e.ms, 0),
        gaps: P.gaps.filter((e) => e.at >= off - 50).map((e) => ({ at: rel(e.at), ms: e.ms })).sort((a, b2) => b2.ms - a.ms).slice(0, 8),
      };
    });
    row.longTaskTotalMs = probe.longTaskTotalMs;
    row.topLongTasks = probe.longTasks;
    row.topFrameGaps = probe.gaps;
  } catch (e) {
    row.error = String(e && e.message ? e.message : e).slice(0, 200);
    try { await p.screenshot({ path: `${SHOTS}/c2w-${RATE}x-${i + 1}-error.png` }); } catch { /* */ }
  }
  rows.push(row);
  console.log(JSON.stringify(row));
  try { await ctx.close(); } catch { /* */ }
}
const med = (xs) => { const s = [...xs].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
const pick = (k) => rows.map((r) => r[k]).filter((x) => typeof x === 'number');
console.log(JSON.stringify({ summary: true, rate: RATE, reps: rows.length, clickToWall: pick('clickToWallMs'), clickToWallMedian: med(pick('clickToWallMs')), paletteReady: pick('paletteReadyMs'), paletteReadyMedian: med(pick('paletteReadyMs')), wallInStore: pick('wallInStoreMs'), wallInStoreMedian: med(pick('wallInStoreMs')), landingMedian: med(pick('landingMs')) }));
await b.close();
