import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const c = await b.newContext({ viewport: { width: 1440, height: 900 } });
const p = await c.newPage();
const errs = []; p.on('pageerror', e => errs.push(String(e).slice(0,200)));
p.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0,200)); });
await p.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'domcontentloaded', timeout: 90000 });
await p.waitForTimeout(40000);
console.log(JSON.stringify({
  hero: await p.evaluate(() => !!document.querySelector('#obs-hero-3d')),
  heroIds: await p.evaluate(() => [...document.querySelectorAll('[id^="obs-hero"]')].map(e => e.id)),
  homeOpen: await p.evaluate(() => !!document.querySelector('.obs-home.is-open')),
  bodyClass: await p.evaluate(() => document.body.className),
  text: (await p.evaluate(() => document.body.innerText)).replace(/\s+/g,' ').slice(0, 400),
  errs: errs.slice(0, 6),
}, null, 1));
await p.screenshot({ path: '/downloads/home-diag.png' });
await b.close();
