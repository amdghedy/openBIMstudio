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
// Scale cell text is "<scale> <check>"; the check chip is the last word.
const rows = () => page.evaluate(() =>
  [...document.querySelectorAll('#obs-drawing-register-modal tbody tr')].map((tr) => {
    const scaleCell = tr.children[3];
    const chip = scaleCell?.querySelector('span[title]');
    return {
      no: tr.children[0]?.textContent?.trim(),
      scale: scaleCell?.textContent?.replace(/\s+/g, ' ').trim(),
      check: chip?.textContent?.trim(),
      hasHoldScale: !!tr.querySelector("[data-act='hold-scale']"),
    };
  }));
const warning = () => page.evaluate(() => document.querySelector('#obs-reg-scale-warning')?.textContent?.trim() ?? null);
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 90000 });
  await page.waitForTimeout(3000);

  r.steps.push({ pack: await runCmd('rg-sheet-pack') });
  await page.waitForTimeout(1000);

  // Place a viewport on A-101: the default fit is "content", so the sheet is not at its stated scale.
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
  r.steps.push({ addVp: await page.evaluate(() => { const btn = document.querySelector('.obs-sheets-panel .obs-sheets__add-vp'); if (!btn) return 'no btn'; btn.click(); return 'clicked'; }) });
  await page.waitForTimeout(900);
  await runCmd('panel.sheetsPanel.toggle');
  await page.waitForTimeout(400);

  r.steps.push({ reg: await runCmd('drawings.register') });
  await page.waitForSelector('#obs-drawing-register-modal tbody tr', { timeout: 20000 });
  await page.waitForTimeout(600);
  r.before = { rows: await rows(), warning: await warning() };
  await page.screenshot({ path: '/downloads/sheet-scale-check.png' });

  // Pin the sheet to its paper scale from the row.
  const held = await page.evaluate(() => {
    const btn = document.querySelector("#obs-drawing-register-modal tbody tr [data-act='hold-scale']");
    if (!btn) return 'no button';
    btn.click();
    return 'clicked';
  });
  await page.waitForTimeout(1400);
  r.after = { held, rows: await rows(), warning: await warning() };
  await page.screenshot({ path: '/downloads/sheet-scale-held.png' });

  r.checks = {
    fittedRowFlagged: r.before.rows.some((x) => x.no === 'A-101' && x.check === 'fitted'),
    holdButtonShown: r.before.rows.some((x) => x.no === 'A-101' && x.hasHoldScale),
    headerWarned: /1 not at their stated scale/.test(r.before.warning ?? ''),
    holdMadeItExact: r.after.rows.some((x) => x.no === 'A-101' && x.check === 'exact'),
    warningCleared: r.after.warning === null,
    holdButtonGone: !r.after.rows.some((x) => x.no === 'A-101' && x.hasHoldScale),
  };
} catch (e) { r.error = String(e).slice(0, 350); } finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
