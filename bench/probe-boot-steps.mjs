import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { chromium } from '@playwright/test';
const dir = process.argv[2];
const types = { '.js':'text/javascript', '.css':'text/css', '.html':'text/html', '.json':'application/json', '.wasm':'application/wasm', '.svg':'image/svg+xml' };
const srv = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.join(dir, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res); });
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] }); const c = await b.newContext({ serviceWorkers: 'block' }); const p = await c.newPage();
const steps = []; p.on('console', m => { const t = m.text(); const x = /\[TOC boot\] ✓ (.*) \((\d+)ms/.exec(t); if (x) steps.push([x[1], +x[2]]); });
const t0 = Date.now(); await p.goto(`http://127.0.0.1:${srv.address().port}/`, { waitUntil: 'commit' });
await p.waitForSelector('html[data-obs-home="ready"]', { state: 'attached', timeout: 100000 });
console.log('ready ms', Date.now() - t0, 'steps', steps.length, 'sum', steps.reduce((a, s) => a + s[1], 0));
steps.sort((a, b) => b[1] - a[1]); for (const s of steps.slice(0, 200)) console.log(s[1], s[0]);
await b.close(); srv.close();
