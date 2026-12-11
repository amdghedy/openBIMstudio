// Where is the landing card over time, and does a person's click on it enter the workspace?
//   node bench/probe-card-entry.mjs [reps] [rate]
// Rep 1 samples the authoring card's position every 200 ms for 8 s from a fresh load.
// Every rep then scrolls the card into view if it is below the fold (as a person would), clicks its
// visible centre once with a real pointer, and records whether the workspace opened.
import { chromium } from '@playwright/test';

const REPS = Number(process.argv[2] || 10);
const RATE = Number(process.argv[3] || 1);
const SEL = process.env.SEL || '.obs-workspace-card[data-workspace="authoring"]';
const URL = process.env.OBS_URL || 'https://openbimstudio.amdghedy.workers.dev/';

const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const rows = [];
for (let i = 0; i < REPS; i++) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  p.on('dialog', (d) => d.accept());
  if (RATE !== 1) { const cdp = await ctx.newCDPSession(p); await cdp.send('Emulation.setCPUThrottlingRate', { rate: RATE }); }
  const row = { rep: i + 1, rate: RATE };
  try {
    const t0 = Date.now();
    await p.goto(URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await p.waitForSelector(SEL, { state: 'visible', timeout: 60000 });
    row.selectorVisibleMs = Date.now() - t0;
    if (process.env.WAIT_READY) {
      await p.waitForSelector('html[data-obs-home="ready"]', { timeout: 90000 });
      row.readyMs = Date.now() - t0;
    }

    if (i === 0) {
      const timeline = [];
      for (let k = 0; k < 40; k++) {
        const s = await p.evaluate((sel) => {
          const el = document.querySelector(sel);
          const r = el.getBoundingClientRect();
          const cy = Math.round(r.top + r.height / 2), cx = Math.round(r.left + r.width / 2);
          const hit = cy >= 0 && cy < window.innerHeight ? document.elementFromPoint(cx, cy) : null;
          return { y: Math.round(r.y), h: Math.round(r.height), scrollY: Math.round(window.scrollY), vh: window.innerHeight, hit: hit ? (hit.tagName.toLowerCase() + (typeof hit.className === 'string' && hit.className ? '.' + hit.className.split(/\s+/)[0] : '')) : 'offscreen', hitIsCard: !!(hit && (hit === el || el.contains(hit))) };
        }, SEL);
        timeline.push({ t: Date.now() - t0, ...s });
        await p.waitForTimeout(200);
      }
      row.timeline = timeline;
      await p.screenshot({ path: '/tmp/shots/entry-4s.png' });
      const ys = timeline.map((s) => s.y);
      row.yFirst = ys[0]; row.yLast = ys[ys.length - 1]; row.yMin = Math.min(...ys); row.yMax = Math.max(...ys);
      row.settledAboveFold = timeline.slice(-5).every((s) => s.y < s.vh);
      row.hitIsCardLast5 = timeline.slice(-5).every((s) => s.hitIsCard);
    }

    // A person: if the card is below the fold, scroll to it, then click once at its centre.
    const before = await p.evaluate((sel) => {
      const r = document.querySelector(sel).getBoundingClientRect();
      return { y: Math.round(r.y), h: Math.round(r.height), vh: window.innerHeight };
    }, SEL);
    row.belowFold = before.y + before.h > before.vh;
    if (row.belowFold) await p.evaluate((sel) => document.querySelector(sel).scrollIntoView({ block: 'center' }), SEL);
    await p.waitForTimeout(250);
    const box = await p.evaluate((sel) => {
      const el = document.querySelector(sel);
      const r = el.getBoundingClientRect();
      const cx = Math.round(r.left + r.width / 2), cy = Math.round(r.top + r.height / 2);
      const hit = document.elementFromPoint(cx, cy);
      return { cx, cy, hit: hit ? (hit.tagName.toLowerCase() + (typeof hit.className === 'string' && hit.className ? '.' + hit.className.split(/\s+/)[0] : '')) : 'none', hitIsCard: !!(hit && (hit === el || el.contains(hit))) };
    }, SEL);
    row.clickPoint = { cx: box.cx, cy: box.cy };
    row.hitAtClick = box.hit;
    row.hitIsCard = box.hitIsCard;
    row.bootingAtClick = await p.evaluate(() => !!document.querySelector('.obs-home[data-booting]'));
    await p.mouse.move(box.cx, box.cy);
    await p.mouse.click(box.cx, box.cy);
    const t1 = Date.now();
    let entered = false;
    try {
      // Success is the landing screen closing or a real, laid-out ribbon appearing.
      await p.waitForFunction(() => {
        const home = document.querySelector('.obs-home');
        return !home || !home.classList.contains('is-open') || getComputedStyle(home).display === 'none';
      }, null, { timeout: 15000, polling: 100 });
      entered = true;
    } catch { entered = false; }
    row.homeOpenAfter = await p.evaluate(() => { const h = document.querySelector('.obs-home'); return !!h && h.classList.contains('is-open') && getComputedStyle(h).display !== 'none'; });
    row.ribbonVisibleAfter = await p.evaluate(() => { const r = document.querySelector('.obs-ribbon'); return !!r && r.offsetParent !== null; });
    row.entered = entered;
    row.enterMs = entered ? Date.now() - t1 : null;
  } catch (e) {
    row.error = String(e && e.message ? e.message : e).slice(0, 140);
  }
  rows.push(row);
  const { timeline, ...brief } = row;
  console.log(JSON.stringify(brief));
  if (timeline) console.log('TIMELINE ' + JSON.stringify(timeline.filter((_, k) => k % 4 === 0)));
  try { await ctx.close(); } catch { /* */ }
}
const ok = rows.filter((r) => r.entered).length;
console.log(JSON.stringify({ summary: true, reps: rows.length, entered: ok + '/' + rows.length, hitIsCard: rows.filter((r) => r.hitIsCard).length + '/' + rows.length, belowFold: rows.filter((r) => r.belowFold).length + '/' + rows.length, fails: rows.filter((r) => !r.entered).map((r) => ({ rep: r.rep, hit: r.hitAtClick, belowFold: r.belowFold, error: r.error })) }));
await b.close();
