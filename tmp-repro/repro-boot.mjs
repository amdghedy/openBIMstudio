import { chromium } from 'playwright';

const BASE = process.env.BASE || 'https://openbimstudio.amdghedy.workers.dev/';
const N = Number(process.env.N || 4);
const SLOW = process.env.SLOW !== '0';

const browser = await chromium.launch();

async function one(i) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const bootFails = [];
  const consoleErrs = [];
  page.on('console', (m) => {
    const t = m.text();
    if (t.includes('✗')) bootFails.push(t.slice(0, 160));
    if (m.type() === 'error') consoleErrs.push(t.slice(0, 200));
  });
  page.on('pageerror', (e) => consoleErrs.push('pageerror: ' + String(e.message).slice(0, 200)));
  const badResponses = [];
  page.on('response', (r) => { if (r.status() >= 400) badResponses.push(r.status() + ' ' + r.url().slice(0, 140)); });
  page.on('requestfailed', (r) => badResponses.push('FAILED ' + (r.failure()?.errorText || '') + ' ' + r.url().slice(0, 140)));
  if (SLOW) {
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false, latency: 150, downloadThroughput: 1600 * 1024, uploadThroughput: 800 * 1024,
    });
  }
  const url = BASE + '?cold=' + Date.now() + '-' + i;
  const t0 = Date.now();
  let gotoErr = null;
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 90000 });
  } catch (e) { gotoErr = String(e.message).slice(0, 120); }
  let health = null;
  for (let k = 0; k < 100; k++) {
    try {
      health = await page.evaluate(() => {
        try { return JSON.parse(localStorage.getItem('obs.boot.health.v1') || 'null'); } catch { return null; }
      });
    } catch { /* navigation in flight */ }
    if (health) break;
    await page.waitForTimeout(1000);
  }
  const seconds = Math.round((Date.now() - t0) / 1000);
  await ctx.close();
  return { i, seconds, gotoErr, health, bootFails, consoleErrs: consoleErrs.slice(0, 4), badResponses: badResponses.slice(0, 12) };
}

const res = await Promise.all([...Array(N)].map((_, i) => one(i)));
for (const r of res) {
  console.log(JSON.stringify({
    i: r.i, seconds: r.seconds,
    failed: r.health ? r.health.failed : 'NO BOOT HEALTH RECORDED',
    ok: r.health ? r.health.ok : null,
    totalMs: r.health ? r.health.totalMs : null,
    gotoErr: r.gotoErr, bootFails: r.bootFails, consoleErrs: r.consoleErrs, bad: r.badResponses,
  }));
}
await browser.close();
