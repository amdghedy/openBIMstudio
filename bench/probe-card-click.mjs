// Does a real pointer click at the visible centre of a landing entry actually enter the workspace?
//   node bench/probe-card-click.mjs <selector> [reps] [rate]
// Fresh context per rep. Before the click it samples the target's box, what the browser hit-tests at
// the centre, the inert flag and running animations, so "never stable" has an answer.
import { chromium } from '@playwright/test';

const SEL = process.argv[2] || '[data-open3d]';
const REPS = Number(process.argv[3] || 10);
const RATE = Number(process.argv[4] || 1);
const URL = process.env.OBS_URL || 'https://openbimstudio.amdghedy.workers.dev/';
const SHOTS = '/tmp/shots';

const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const rows = [];
for (let i = 0; i < REPS; i++) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  p.on('dialog', (d) => d.accept());
  if (RATE !== 1) {
    const cdp = await ctx.newCDPSession(p);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: RATE });
  }
  const row = { rep: i + 1, sel: SEL, rate: RATE };
  try {
    await p.goto(URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await p.waitForSelector(SEL, { state: 'visible', timeout: 60000 });
    row.visibleMs = await p.evaluate(() => Math.round(performance.now()));

    // Sample the target as a person's eye would find it: its visible box, and what is on top at the centre.
    const samples = [];
    for (let k = 0; k < 15; k++) {
      const s = await p.evaluate((sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        const cx = Math.round(r.left + r.width / 2), cy = Math.round(r.top + r.height / 2);
        const hit = document.elementFromPoint(cx, cy);
        const anims = document.getAnimations().filter((a) => a.playState === 'running').map((a) => (a.animationName || a.transitionProperty || 'anim') + ':' + Math.round(a.effect?.getTiming?.().duration || 0));
        return {
          x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), cx, cy,
          hit: hit ? (hit.tagName.toLowerCase() + (hit.id ? '#' + hit.id : '') + (hit.className && typeof hit.className === 'string' ? '.' + hit.className.split(/\s+/)[0] : '')) : 'none',
          hitIsTarget: !!(hit && (hit === el || el.contains(hit))),
          inert: el.hasAttribute('inert') || !!el.closest('[inert]'),
          disabled: el.disabled === true,
          anims: anims.slice(0, 4),
        };
      }, SEL);
      if (s) samples.push(s);
      await p.waitForTimeout(100);
    }
    const boxes = new Set(samples.map((s) => `${s.x},${s.y},${s.w},${s.h}`));
    const last = samples[samples.length - 1];
    row.boxVariants = boxes.size;
    row.movedPx = samples.length ? Math.max(...samples.map((s) => Math.abs(s.y - samples[0].y) + Math.abs(s.x - samples[0].x))) : null;
    row.hitTargetRatio = samples.filter((s) => s.hitIsTarget).length + '/' + samples.length;
    row.hitFirst = samples[0]?.hit;
    row.hitLast = last?.hit;
    row.inertFirst = samples[0]?.inert;
    row.inertLast = last?.inert;
    row.disabledLast = last?.disabled;
    row.anims = last?.anims;
    row.animVariants = new Set(samples.flatMap((s) => s.anims)).size;

    if (!last) throw new Error('target disappeared');
    // A person's click: pointer at the visible centre, one press, no retry.
    await p.mouse.move(last.cx, last.cy);
    await p.mouse.click(last.cx, last.cy);
    const t1 = Date.now();
    let entered = false;
    try {
      await p.waitForFunction(() => {
        const h = document.querySelector('#home-screen');
        const hidden = !h || h.hasAttribute('hidden') || getComputedStyle(h).display === 'none' || !h.offsetParent;
        const ribbon = document.querySelector('.obs-ribbon');
        return hidden || !!ribbon;
      }, null, { timeout: 15000, polling: 100 });
      entered = true;
    } catch { entered = false; }
    row.entered = entered;
    row.enterMs = entered ? Date.now() - t1 : null;
    await p.screenshot({ path: `${SHOTS}/card-${SEL.replace(/[^a-z0-9]/gi, '')}-${i + 1}.png` });
  } catch (e) {
    row.error = String(e && e.message ? e.message : e).slice(0, 160);
  }
  rows.push(row);
  console.log(JSON.stringify(row));
  try { await ctx.close(); } catch { /* */ }
}
const ok = rows.filter((r) => r.entered).length;
console.log(JSON.stringify({ summary: true, sel: SEL, rate: RATE, reps: rows.length, entered: ok + '/' + rows.length, failures: rows.filter((r) => !r.entered).map((r) => ({ rep: r.rep, hitLast: r.hitLast, inertLast: r.inertLast, anims: r.anims, movedPx: r.movedPx })) }));
await b.close();
