import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 950 } });
const r = {};
const dump = () => page.evaluate(() => {
  const home = document.querySelector('.obs-home');
  const shell = document.querySelector('#shell') || document.querySelector('.obs-shell');
  return {
    homeClass: home ? home.className : null,
    shell: shell ? { id: shell.id, display: getComputedStyle(shell).display } : null,
    ribbon: (() => { const rb = document.querySelector('.obs-ribbon'); return rb ? { kids: rb.children.length, h: rb.getBoundingClientRect().height, disp: getComputedStyle(rb).display } : null; })(),
    rvBtns: document.querySelectorAll('.obs-rv-btn').length,
    tabs: [...document.querySelectorAll('[data-tab]')].map((e) => e.getAttribute('data-tab')).slice(0, 12),
    bodyText: (document.body.innerText || '').slice(0, 200).replace(/\n/g, ' | '),
  };
});
try {
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features, null, { timeout: 90000 });
  await page.waitForTimeout(5000);
  r.before = await dump();
  await page.evaluate(() => { document.querySelector('[data-open3d]')?.click(); });
  await page.waitForTimeout(15000);
  r.after = await dump();
  await page.screenshot({ path: '/downloads/shell-state.png' });
} catch (e) { r.error = String(e).slice(0, 300); } finally { console.log(JSON.stringify(r, null, 1)); await b.close(); }
