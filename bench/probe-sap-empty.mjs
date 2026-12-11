import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1400, height: 900 } });
try {
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('[data-open3d]', { timeout: 90000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 60000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 60000 });
  await page.waitForTimeout(2500);
  const out = await page.evaluate(() => {
    const btn = document.querySelector('.obs-ribbon__project-save');
    return {
      buttonExists: !!btn,
      buttonVisible: btn ? !!(btn.offsetParent) : false,
      display: btn ? getComputedStyle(btn).display : null,
      status: [...document.querySelectorAll('.obs-ribbon__project-status')].map((e) => (e.textContent || '').trim()),
      elements: window.__OBS_CTX__?.features?.authoring?.getElements?.()?.length ?? null,
    };
  });
  console.log(JSON.stringify(out, null, 1));
} catch (e) { console.log(JSON.stringify({ error: String(e).slice(0, 200) })); } finally { await b.close(); }
