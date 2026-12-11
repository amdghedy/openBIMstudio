import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1280, height: 900 } });
const r = {};
const authoredCount = () => page.evaluate(() => {
  const seen = new Set();
  const ctx = window.__OBS_CTX__;
  ctx?.world?.scene?.three?.traverse?.((o) => { if (o?.userData?.elementId) seen.add(String(o.userData.elementId)); });
  return seen.size;
});
const sheetCount = () => page.evaluate(() => (window.__OBS_CTX__?.features?.commandPalette?.list?.() || []).length);
const mirrorKeys = () => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('obs.')).sort());
const runCmd = (id) => page.evaluate((cid) => {
  const c = (window.__OBS_CTX__?.features?.commandPalette?.list?.() || []).find((x) => x.id === cid);
  if (!c) return 'missing';
  try { c.run(); } catch (e) { return 'err ' + String(e).slice(0, 100); }
  return 'ran';
}, id);
try {
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('.obs-workspace-card[data-workspace="authoring"]', { timeout: 60000 });
  r.projectAtEntry = await page.evaluate(() => { try { const c = window.__OBS_CTX__?.features?.projects?.getCurrentProject?.(); return c ? c.name : null; } catch { return 'err'; } });
  await page.locator('.obs-workspace-card[data-workspace="authoring"]').click();
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 90000 });
  await page.waitForTimeout(2500);
  // positive control: a sheet pack, which is mirrored to localStorage
  r.sheetPack = await runCmd('rg-sheet-pack');
  await page.waitForTimeout(1200);
  // author a wall through the real UI
  await page.locator('button.obs-ribbon__tab[data-tab="architecture"]').click();
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: 'Wall', exact: true }).first().click();
  await page.waitForTimeout(700);
  const box = await page.evaluate(() => {
    const cs = [...document.querySelectorAll('canvas')].filter((c) => c.offsetWidth > 200 && c.offsetHeight > 200);
    cs.sort((a, b) => b.offsetWidth * b.offsetHeight - a.offsetWidth * a.offsetHeight);
    if (!cs[0]) return null;
    const q = cs[0].getBoundingClientRect();
    return { x: q.x, y: q.y, width: q.width, height: q.height };
  });
  if (!box) throw new Error('no viewport canvas');
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.click(cx - 120, cy);
  await page.waitForTimeout(400);
  await page.mouse.click(cx + 120, cy);
  await page.waitForTimeout(400);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(800);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);
  r.wallBeforeReload = await authoredCount();
  r.mirrorsBefore = await mirrorKeys();
  await page.screenshot({ path: '/downloads/scratch-wall-before-reload.png' });
  const tReload = Date.now();
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 90000 });
  // Poll: the session mirror hydrates early in boot now, but the boot chain
  // reaches the authoring step ~6s after navigation, so sample until it lands.
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(1000);
    const n = await authoredCount();
    if (n > 0) { r.restoredAtMs = Date.now() - tReload; break; }
  }
  if (r.restoredAtMs === undefined) r.restoredAtMs = null;
  r.wallAfterReload = await authoredCount();
  try { await page.screenshot({ path: '/downloads/scratch-restored-live.png' }); } catch { /* */ }
  r.mirrorsAfter = await mirrorKeys();
  r.sheetsAfterReload = await page.evaluate(() => {
    const p = window.__OBS_CTX__?.features?.sheets;
    if (p?.list) return p.list().length;
    try { const raw = JSON.parse(localStorage.getItem('obs.sheets.v1') || 'null'); return raw?.sheets?.length ?? null; } catch { return null; }
  });
  r.projectAfterReload = await page.evaluate(() => { try { const c = window.__OBS_CTX__?.features?.projects?.getCurrentProject?.(); return c ? c.name : null; } catch { return 'err'; } });
  await page.screenshot({ path: '/downloads/scratch-after-reload.png' });
} catch (e) { r.error = String(e).slice(0, 250); } finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
