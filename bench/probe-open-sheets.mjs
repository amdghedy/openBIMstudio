import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 950 }, acceptDownloads: true });
const r = {};
const panelState = () => page.evaluate(() => {
  const p = document.querySelector('.obs-sheets-panel');
  return p ? { display: getComputedStyle(p).display, rows: document.querySelectorAll('.obs-sheets__tb').length, text: (p.textContent || '').slice(0, 120) } : null;
});
try {
  await page.goto('http://127.0.0.1:3000/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features, null, { timeout: 90000 });
  await page.waitForTimeout(5000);
  await page.evaluate(() => { document.querySelector('[data-open3d]')?.click(); });
  await page.waitForTimeout(15000);
  r.visibleButtons = await page.evaluate(() => [...document.querySelectorAll('button')].filter((e) => e.offsetParent)
    .map((e) => (e.getAttribute('title') || e.textContent || '').trim().slice(0, 24)).slice(0, 60));
  r.clicked = await page.evaluate(() => {
    const cands = [...document.querySelectorAll('button,a,[role="button"]')].filter((e) => e.offsetParent && /sheets?(\s*\/\s*documentation)?$/i.test((e.getAttribute('title') || e.textContent || '').trim()));
    if (!cands.length) return 'none';
    cands[0].click();
    return (cands[0].getAttribute('title') || cands[0].textContent || '').trim();
  });
  await page.waitForTimeout(1500);
  r.afterClick = await panelState();
  if (!r.afterClick || r.afterClick.display === 'none') {
    r.cpRetry = await page.evaluate(() => {
      const cp = window.__OBS_CTX__.features.commandPalette;
      const cmd = cp.list().find((c) => c.id === 'panel.sheetsPanel.toggle');
      cmd?.run();
      const p = document.querySelector('.obs-sheets-panel');
      return p ? getComputedStyle(p).display : 'no panel';
    });
    await page.waitForTimeout(800);
    r.afterCp = await panelState();
  }
} catch (e) { r.error = String(e).slice(0, 300); } finally { console.log(JSON.stringify(r, null, 1)); await b.close(); }
