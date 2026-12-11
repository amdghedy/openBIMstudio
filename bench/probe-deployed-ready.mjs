// Deployed landing + ready times, cold browser context each rep, fixed CPU throttle.
//   node bench/probe-deployed-ready.mjs [reps] [cpuThrottleRate] [--palette]
// "landing" = the cards are visible; "ready" = html[data-obs-home="ready"] (boot chain done).
import { chromium } from '@playwright/test';

const URL = process.env.OBS_URL || 'https://openbimstudio.amdghedy.workers.dev/';
const REPS = Number(process.argv[2] || 3);
const RATE = Number(process.argv[3] || 4);
const PALETTE = process.argv.includes('--palette');
const SHOTS = '/tmp/shots';

const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const rows = [];
for (let i = 0; i < REPS; i++) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); // cold: no profile carried over
  const p = await ctx.newPage();
  const cdp = await ctx.newCDPSession(p);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: RATE });
  const row = { rep: i + 1, url: URL, rate: RATE };
  try {
    const t0 = Date.now();
    await p.goto(URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await p.waitForSelector('.obs-home.is-open', { state: 'visible', timeout: 120000 });
    row.landingMs = Date.now() - t0;
    await p.screenshot({ path: `${SHOTS}/dep-landing-${i + 1}.png` });
    try {
      await p.waitForSelector('html[data-obs-home="ready"]', { timeout: 120000 });
      row.readyMs = Date.now() - t0;
    } catch { row.readyMs = null; }
    row.homeAttr = await p.evaluate(() => document.documentElement.getAttribute('data-obs-home'));

    if (PALETTE && i === REPS - 1) {
      // Right after ready the deferred command packs are still loading: the palette says so.
      await p.evaluate(() => document.querySelector('[data-open3d]').click());
      await p.waitForSelector('.obs-ribbon', { timeout: 90000 });
      await p.keyboard.press('Control+p');
      await p.waitForSelector('#obs-command-palette input', { timeout: 20000 });
      row.paletteNote = await p.evaluate(() => {
        const el = document.querySelector('[data-palette-loading]');
        return el ? el.textContent.replace(/\s+/g, ' ').trim() : null;
      });
      await p.screenshot({ path: `${SHOTS}/dep-palette-loading.png` });
      // and once the packs finish, the note must be gone
      await p.waitForTimeout(12000);
      row.paletteNoteAfterWait = await p.evaluate(() => {
        const el = document.querySelector('[data-palette-loading]');
        return el ? el.textContent.replace(/\s+/g, ' ').trim() : null;
      });
      await p.screenshot({ path: `${SHOTS}/dep-palette-after.png` });
    }
  } catch (e) {
    row.error = String(e && e.message ? e.message : e);
    try { await p.screenshot({ path: `${SHOTS}/dep-error-${i + 1}.png` }); } catch { /* */ }
  }
  rows.push(row);
  console.log(JSON.stringify(row));
  await ctx.close();
}
const med = (xs) => { const s = [...xs].sort((a, b2) => a - b2); return s.length ? s[Math.floor(s.length / 2)] : null; };
const landing = rows.map((r) => r.landingMs).filter((x) => typeof x === 'number');
const ready = rows.map((r) => r.readyMs).filter((x) => typeof x === 'number');
console.log(JSON.stringify({ summary: true, rate: RATE, reps: rows.length, landing, ready, landingMedian: med(landing), readyMedian: med(ready) }));
await b.close();
