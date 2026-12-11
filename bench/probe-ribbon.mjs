import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 950 } });
const r = {};
try {
  await page.goto('http://127.0.0.1:3000/', { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('[data-open3d]', { timeout: 90000 });
  await page.evaluate(() => { document.querySelector('[data-open3d]').click(); });
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 60000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 60000 });
  await page.waitForTimeout(1500);
  r.tabs = await page.evaluate(() => [...document.querySelectorAll('.obs-ribbon__tabs *')].map((e) => ({ t: e.tagName, txt: (e.textContent || '').trim().slice(0, 20), cls: (e.className || '').slice(0, 40) })).slice(0, 20));
  r.btns = await page.evaluate(() => [...document.querySelectorAll('.obs-ribbon button')].map((e) => ({ title: e.getAttribute('title'), txt: (e.textContent || '').trim().slice(0, 20) })).slice(0, 40));
  r.clicked = await page.evaluate(() => {
    const c = [...document.querySelectorAll('.obs-ribbon button')].filter((e) => /^sheet$/i.test((e.getAttribute('title') || e.textContent || '').trim()));
    if (!c.length) return 'none';
    c[0].click(); return 'clicked ' + (c[0].getAttribute('title') || c[0].textContent);
  });
  await page.waitForTimeout(1200);
  r.panel = await page.evaluate(() => { const p = document.querySelector('.obs-sheets-panel'); return p ? { d: getComputedStyle(p).display, rows: p.querySelectorAll('.obs-sheets__tb').length } : null; });
} catch (e) { r.error = String(e).slice(0, 300); } finally { console.log(JSON.stringify(r, null, 1)); await b.close(); }
