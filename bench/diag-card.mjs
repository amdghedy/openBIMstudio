import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
const p = await ctx.newPage();
await p.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'domcontentloaded', timeout: 120000 });
await p.waitForSelector('.obs-home.is-open', { state: 'visible', timeout: 60000 });
await p.waitForTimeout(1500);
const info = await p.evaluate(() => {
  const desc = (n) => n ? (n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') + (typeof n.className === 'string' && n.className ? '.' + n.className.split(/\s+/)[0] : '')) : 'none';
  const probe = (sel) => [...document.querySelectorAll(sel)].map((el, i) => {
    const r = el.getBoundingClientRect();
    const cx = Math.round(r.left + r.width / 2), cy = Math.round(r.top + r.height / 2);
    const inView = r.top >= 0 && r.bottom <= window.innerHeight && r.width > 0;
    const hit = inView ? document.elementFromPoint(cx, cy) : null;
    return { i, sel, el: desc(el), text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40), y: Math.round(r.y), h: Math.round(r.height), w: Math.round(r.width), inView, cx, cy, hit: desc(hit), hitIsTarget: !!(hit && (hit === el || el.contains(hit))), inert: el.hasAttribute('inert') || !!el.closest('[inert]') };
  });
  return { vh: window.innerHeight, open3d: probe('[data-open3d]'), open2d: probe('[data-open2d]'), cards: probe('.obs-workspace-card') };
});
console.log(JSON.stringify(info, null, 1));
await b.close();
