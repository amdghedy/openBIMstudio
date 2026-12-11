// Webkit: does a landing-card click during boot get acknowledged, and when?
//   node bench/probe-webkit-ack.mjs <distDir>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { webkit } from '@playwright/test';
const [dir] = process.argv.slice(2);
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
const b = await webkit.launch();
const out = [];
for (let rep = 1; rep <= 2; rep++) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  const p = await ctx.newPage();
  const row = { rep };
  await p.goto(url, { waitUntil: 'commit' });
  const card = p.locator('.obs-workspace-card[data-workspace="authoring"]');
  await card.waitFor({ state: 'visible', timeout: 90000 });
  row.wasReady = await p.evaluate(() => document.documentElement.dataset.obsHome === 'ready');
  const t0 = Date.now();
  await card.click();
  row.clickMs = Date.now() - t0;
  // Sample every 100 ms for 8 s: note text, queued attribute, home open, ready state.
  const samples = [];
  for (let i = 0; i < 80; i++) {
    const s = await p.evaluate(() => {
      const ov = document.querySelector('.obs-home');
      const note = document.querySelector('.obs-home [data-home-booting-note]');
      return {
        open: !!ov && ov.classList.contains('is-open'),
        queued: ov ? ov.dataset.entryQueued ?? null : null,
        note: note ? (note.textContent || '').trim().slice(0, 40) : null,
        noteVisible: note ? !!(note.offsetParent || note.getClientRects().length) : false,
        ready: document.documentElement.dataset.obsHome ?? null,
      };
    });
    samples.push({ ms: (i + 1) * 100, ...s });
    if (s.ready === 'ready' && !s.open) break;
    await p.waitForTimeout(100);
  }
  row.firstOpenSample = samples.find(s => !s.open)?.ms ?? null;
  row.firstQueuedSample = samples.find(s => s.queued)?.ms ?? null;
  row.firstNoteSample = samples.find(s => s.note)?.ms ?? null;
  row.firstReadySample = samples.find(s => s.ready === 'ready')?.ms ?? null;
  row.last = samples[samples.length - 1];
  row.tail = samples.slice(0, 6);
  out.push(row);
  await ctx.close();
}
console.log(JSON.stringify(out, null, 1));
await b.close(); srv.close();
