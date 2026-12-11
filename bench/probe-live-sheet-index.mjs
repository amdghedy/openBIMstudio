import { chromium } from '@playwright/test';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 950 } });
const r = { steps: [] };
const runCmd = (id) => page.evaluate((cid) => {
  const c = window.__OBS_CTX__?.features?.commandPalette?.list?.()?.find((x) => x.id === cid);
  if (!c) return 'missing';
  try { c.run(); } catch (e) { return 'err ' + String(e).slice(0, 110); }
  return 'ran';
}, id);
const toastText = () => page.evaluate(() => [...document.querySelectorAll('[class*="toast"]')].map((e) => e.textContent.trim()).filter(Boolean).slice(0, 3));
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 90000 });
  await page.waitForTimeout(3000);

  r.steps.push({ pack: await runCmd('rg-sheet-pack') });
  await page.waitForTimeout(1000);
  // Stamp the set so the index can distinguish current from stale.
  r.steps.push({ reg: await runCmd('drawings.register') });
  await page.waitForSelector('#obs-drawing-register-modal tbody tr', { timeout: 20000 });
  await page.click('#obs-reg-bump-all');
  await page.waitForTimeout(1000);
  await page.click('#obs-reg-close-btn');

  // Make one sheet stale through the Sheets panel.
  let vis = false;
  for (let i = 0; i < 4 && !vis; i++) {
    vis = await page.evaluate(() => {
      const p = document.querySelector('.obs-sheets-panel');
      return !!p && getComputedStyle(p).display !== 'none' && p.getBoundingClientRect().width > 0;
    });
    if (vis) break;
    r.steps.push({ sheetsPanel: await runCmd('panel.sheetsPanel.toggle') });
    await page.waitForTimeout(700);
  }
  await page.waitForSelector('.obs-sheets-panel .obs-sheets__row[data-id]', { state: 'attached', timeout: 15000 });
  await page.evaluate(() => {
    const row = [...document.querySelectorAll('.obs-sheets-panel .obs-sheets__row[data-id]')].find((e) => e.textContent.includes('A-101'));
    row?.click();
  });
  await page.waitForTimeout(700);
  r.steps.push({ addVp: await page.evaluate(() => { const b2 = document.querySelector('.obs-sheets-panel .obs-sheets__add-vp'); if (!b2) return 'no btn'; b2.click(); return 'clicked'; }) });
  await page.waitForTimeout(900);
  await runCmd('panel.sheetsPanel.toggle');
  await page.waitForTimeout(400);

  // Write the index and read what it reported.
  r.steps.push({ writeIndex: await runCmd('sheets.write-index') });
  await page.waitForTimeout(1500);
  r.toast = await toastText();

  // The index lives on the cover sheet; render it and read the sheet text.
  r.steps.push({
    panel: await page.evaluate(() => {
      const p = window.__OBS_CTX__?.features?.sheets2dPanel;
      if (!p) return 'missing';
      try {
        if (typeof p.openSheets2dPanel === 'function') { p.openSheets2dPanel(); return 'opened'; }
        if (typeof p.open === 'function') { p.open(); return 'opened'; }
        if (typeof p.toggleSheets2dPanel === 'function') { p.toggleSheets2dPanel(); return 'toggled'; }
        return 'no entry: ' + Object.keys(p).slice(0, 12).join(',');
      } catch (e) { return 'err ' + String(e).slice(0, 90); }
    }),
  });
  await page.waitForTimeout(2500);
  r.render = await page.evaluate(() => {
    const panel = document.querySelector('#obs-sheets-2d-panel');
    const texts = panel ? [...panel.querySelectorAll('text')].map((t) => t.textContent.trim()).filter(Boolean) : [];
    return {
      panelPresent: !!panel,
      textCount: texts.length,
      indexLines: texts.filter((t) => /^A-\d{3}/.test(t)).slice(0, 8),
      marksA101Stale: texts.some((t) => /A-101/.test(t) && /REVISION REQUIRED/.test(t)),
    };
  });
  await page.screenshot({ path: '/downloads/sheet-index-cover.png' });
  r.checks = {
    toastReported: (r.toast ?? []).some((t) => /Sheet index written to A-001/.test(t)),
    toastCountedStale: (r.toast ?? []).some((t) => /REVISION REQUIRED/.test(t)),
    panelRendered: r.render.panelPresent,
    indexLinesRendered: (r.render.indexLines ?? []).length >= 6,
    staleMarkedOnCover: r.render.marksA101Stale,
  };
} catch (e) { r.error = String(e).slice(0, 350); } finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
