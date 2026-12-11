// What do the late inline stylesheets add, and what do they match on the landing screen?
//   node bench/probe-home-late-css.mjs <distDir> [rate]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { chromium } from '@playwright/test';
const [dir, rate = '1'] = process.argv.slice(2);
const types = { '.js':'text/javascript', '.mjs':'text/javascript', '.css':'text/css', '.html':'text/html', '.json':'application/json', '.wasm':'application/wasm', '.svg':'image/svg+xml', '.webmanifest':'application/manifest+json' };
const srv = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  const f = path.join(dir, p);
  if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream', 'cache-control': 'public, max-age=0, must-revalidate' });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${srv.address().port}/`;
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
const p = await ctx.newPage();
const cdp = await ctx.newCDPSession(p);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(rate) });
await p.goto(url, { waitUntil: 'commit' });
await p.waitForSelector('.obs-home.is-open', { timeout: 180000 });
const dump = (label) => p.evaluate((label) => {
  const home = document.querySelector('.obs-home');
  const notes = [...document.querySelectorAll('[data-home-booting-note]')];
  const targets = ['.obs-zone--2d', '.obs-zone--2d .obs-zone__head', '.obs-zone__options', '.obs-zone__eyebrow'];
  const matched = {};
  for (const sel of targets) {
    const el = document.querySelector(sel); if (!el) continue;
    const hits = [];
    for (const sheet of document.styleSheets) {
      let rules; try { rules = sheet.cssRules; } catch { continue; }
      for (const r of rules || []) {
        if (!r.selectorText) continue;
        for (const one of r.selectorText.split(',')) {
          const s = one.trim();
          if (!s || /:hover|:focus|::|@/.test(s)) continue;
          try { if (el.matches(s)) hits.push(s + ' {' + (r.style?.cssText || '').slice(0, 90) + '}'); } catch {}
        }
      }
    }
    matched[sel] = { h: Math.round(el.getBoundingClientRect().height), hits };
  }
  return { label, booting: home.hasAttribute('data-booting'), failed: home.hasAttribute('data-boot-failed'), noteCount: notes.length,
    notes: notes.map((n) => ({ pos: getComputedStyle(n).position, h: Math.round(n.getBoundingClientRect().height), cls: n.className, fs: getComputedStyle(n).fontSize })),
    sheets: [...document.styleSheets].map((s) => (s.href || 'inline').split('/').pop().slice(0, 22)), matched };
}, label);
const wait = async (ms) => { const end = Date.now() + ms; while (Date.now() < end) await p.waitForTimeout(100); };
await wait(6000);
const a = await dump('6s');
await wait(2000);
const c = await dump('8s');
console.log(JSON.stringify({ a: { booting: a.booting, failed: a.failed, noteCount: a.noteCount, notes: a.notes, sheets: a.sheets.length },
  c: { booting: c.booting, failed: c.failed, noteCount: c.noteCount, notes: c.notes, sheets: c.sheets.length } }, null, 1));
for (const sel of Object.keys(a.matched)) {
  const before = new Set(a.matched[sel].hits), after = c.matched[sel].hits;
  const added = after.filter((h) => !before.has(h));
  console.log(sel, a.matched[sel].h, '->', c.matched[sel].h, 'newRules:', JSON.stringify(added));
}
await b.close(); srv.close();
