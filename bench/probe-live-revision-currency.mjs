import { chromium } from '@playwright/test';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 950 } });
const r = { steps: [] };
const runCmd = (id) =>
  page.evaluate((cid) => {
    const cp = window.__OBS_CTX__?.features?.commandPalette;
    const c = cp?.list?.()?.find((x) => x.id === cid);
    if (!c) return 'missing';
    try { c.run(); } catch (e) { return 'err ' + String(e).slice(0, 120); }
    return 'ran';
  }, id);
const rows = () =>
  page.evaluate(() =>
    [...document.querySelectorAll('#obs-drawing-register-modal tbody tr')].map((tr) => ({
      no: tr.children[0]?.textContent?.trim(),
      rev: tr.children[5]?.textContent?.trim(),
      currency: tr.children[7]?.textContent?.trim(),
      hasBump: !!tr.querySelector("[data-act='bump']"),
    })),
  );
const summary = () =>
  page.evaluate(() => document.querySelector('#obs-reg-outstanding')?.textContent?.trim() ?? null);

try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 90000 });
  await page.waitForTimeout(2500);

  // 1. A sheet pack to register.
  r.steps.push({ pack: await runCmd('rg-sheet-pack') });
  await page.waitForTimeout(1200);

  // 2. Register: every sheet starts unstamped.
  r.steps.push({ openRegister: await runCmd('drawings.register') });
  await page.waitForSelector('#obs-drawing-register-modal tbody tr', { timeout: 20000 });
  r.before = { summary: await summary(), rows: await rows() };
  await page.screenshot({ path: '/downloads/sheet-revision-currency-unstamped.png' });

  // 3. Record one revision for the whole set.
  await page.click('#obs-reg-bump-all');
  await page.waitForTimeout(1200);
  r.afterBumpAll = { summary: await summary(), rows: await rows() };
  await page.screenshot({ path: '/downloads/sheet-revision-currency-current.png' });

  // 4. Change one sheet through its own UI: place a plan viewport on A-101.
  await page.click('#obs-reg-close-btn');
  await page.waitForTimeout(300);
  // The sheets panel exists but starts hidden; toggle until it is actually visible.
  let sheetsVisible = false;
  for (let i = 0; i < 4 && !sheetsVisible; i++) {
    sheetsVisible = await page.evaluate(() => {
      const p = document.querySelector('.obs-sheets-panel');
      // position:fixed makes offsetParent null even when visible, so measure the box.
      return !!p && getComputedStyle(p).display !== 'none' && p.getBoundingClientRect().width > 0;
    });
    if (sheetsVisible) break;
    r.steps.push({ openSheets: await runCmd('panel.sheetsPanel.toggle') });
    await page.waitForTimeout(800);
  }
  r.steps.push({ sheetsVisible });
  await page.waitForSelector('.obs-sheets-panel .obs-sheets__row[data-id]', { state: 'attached', timeout: 20000 });
  const picked = await page.evaluate(() => {
    const row = [...document.querySelectorAll('.obs-sheets-panel .obs-sheets__row[data-id]')].find((el) =>
      el.textContent.includes('A-101'),
    );
    if (!row) return 'no A-101 row';
    row.click();
    return 'clicked';
  });
  await page.waitForTimeout(800);
  const placed = await page.evaluate(() => {
    const btn = document.querySelector('.obs-sheets-panel .obs-sheets__add-vp');
    if (!btn) return 'no add-vp button';
    btn.click();
    return 'clicked';
  });
  r.steps.push({ picked, placed });
  await page.waitForTimeout(900);
  await runCmd('panel.sheetsPanel.toggle');
  await page.waitForTimeout(400);

  // 5. The register must now call A-101 out.
  r.steps.push({ reopenRegister: await runCmd('drawings.register') });
  await page.waitForSelector('#obs-drawing-register-modal tbody tr', { timeout: 20000 });
  await page.waitForTimeout(600);
  r.afterEdit = { summary: await summary(), rows: await rows() };
  await page.screenshot({ path: '/downloads/sheet-revision-currency-stale.png' });

  // 6. Bump that one sheet from its row.
  const bumped = await page.evaluate(() => {
    const btn = document.querySelector('#obs-drawing-register-modal tbody tr [data-act="bump"]');
    if (!btn) return 'no bump button';
    btn.click();
    return 'clicked';
  });
  await page.waitForTimeout(1400);
  r.afterRowBump = { bumped, summary: await summary(), rows: await rows() };
  await page.screenshot({ path: '/downloads/sheet-revision-currency-revised.png' });

  // 7. Assertions.
  const all = (list, label) => list.length > 0 && list.every((x) => x.currency === label);
  r.checks = {
    rowsRendered: r.before.rows.length,
    startsUnstamped: all(r.before.rows, 'Never issued'),
    bumpAllMadeCurrent: all(r.afterBumpAll.rows, 'Current'),
    bumpAllClearedSummary: /all sheets at a recorded revision/.test(r.afterBumpAll.summary ?? ''),
    editMarkedStale: r.afterEdit.rows.some((x) => x.no === 'A-101' && x.currency === 'Revision required' && x.hasBump),
    otherRowsStillCurrent: r.afterEdit.rows.filter((x) => x.no !== 'A-101').every((x) => x.currency === 'Current'),
    rowBumpMadeCurrent: r.afterRowBump.rows.every((x) => x.currency === 'Current'),
    summaryCounted: /1 need a revision/.test(r.afterEdit.summary ?? ''),
  };
} catch (e) {
  r.error = String(e).slice(0, 400);
} finally {
  console.log(JSON.stringify(r, null, 2));
  await b.close();
}
