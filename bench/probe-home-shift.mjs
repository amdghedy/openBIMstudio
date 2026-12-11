// What moves on the landing screen in the first seconds? Read-only.
//   node bench/probe-home-shift.mjs [ms] [rate]
// Samples every 100 ms and prints each top-level block whose height or top changes, plus the
// authoring card's y, so the layout fix targets the block that actually grows.
import { chromium } from '@playwright/test';

const MS = Number(process.argv[2] || 5000);
const RATE = Number(process.argv[3] || 1);
const URL = process.env.OBS_URL || 'https://openbimstudio.amdghedy.workers.dev/';

const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
const p = await ctx.newPage();
if (RATE !== 1) { const cdp = await ctx.newCDPSession(p); await cdp.send('Emulation.setCPUThrottlingRate', { rate: RATE }); }
await p.goto(URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
await p.waitForSelector('.obs-home.is-open', { state: 'visible', timeout: 60000 });
const t0 = Date.now();
const frames = [];
while (Date.now() - t0 < MS) {
  const f = await p.evaluate(() => {
    const desc = (n) => {
      const cls = typeof n.className === 'string' ? n.className.split(/\s+/).filter(Boolean).slice(0, 2).join('.') : '';
      return n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') + (cls ? '.' + cls : '');
    };
    const blocks = [];
    for (const parent of ['.obs-zone--3d', '.obs-zone--3d .obs-zone__block', '.obs-home__inner']) {
      const el = document.querySelector(parent);
      if (!el) continue;
      for (const child of el.children) {
        const r = child.getBoundingClientRect();
        blocks.push({ p: parent, el: desc(child), top: Math.round(r.top), h: Math.round(r.height) });
      }
    }
    const card = document.querySelector('.obs-workspace-card[data-workspace="authoring"]');
    const cr = card?.getBoundingClientRect();
    return { cardY: cr ? Math.round(cr.top) : null, docH: Math.round(document.documentElement.scrollHeight), blocks };
  });
  frames.push({ t: Date.now() - t0, ...f });
  await p.waitForTimeout(100);
}
// Which blocks changed height or top during the run?
const keys = new Set();
for (const f of frames) for (const bl of f.blocks) keys.add(bl.p + ' ' + bl.el);
const report = [];
for (const k of keys) {
  const series = frames.map((f) => f.blocks.find((bl) => bl.p + ' ' + bl.el === k)).filter(Boolean);
  if (!series.length) continue;
  const tops = series.map((s) => s.top), hs = series.map((s) => s.h);
  const dTop = Math.max(...tops) - Math.min(...tops);
  const dH = Math.max(...hs) - Math.min(...hs);
  if (dTop > 2 || dH > 2) report.push({ block: k, topFirst: tops[0], topLast: tops[tops.length - 1], dTop, hFirst: hs[0], hLast: hs[hs.length - 1], dH });
}
const cardYs = frames.map((f) => f.cardY).filter((v) => v !== null);
console.log(JSON.stringify({ ms: MS, rate: RATE, frames: frames.length, cardYFirst: cardYs[0], cardYLast: cardYs[cardYs.length - 1], cardYmin: Math.min(...cardYs), cardYmax: Math.max(...cardYs), docHFirst: frames[0].docH, docHLast: frames[frames.length - 1].docH, movers: report }, null, 1));
await b.close();
