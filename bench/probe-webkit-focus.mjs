// Does a WebKit page lose keyboard focus when a modal closes, swallowing
// Ctrl+Z? Instrument the real app: open the New-project modal, submit it,
// then press Ctrl+Z and record whether the keydown reached the window.
import { webkit, chromium } from '@playwright/test';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const which = process.env.BROWSER ?? 'webkit';
const engine = which === 'webkit' ? webkit : chromium;
const b = await engine.launch(); const page = await b.newPage({ viewport: { width: 1400, height: 900 } });
const r = { base: BASE, browser: which };
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.authoring, null, { timeout: 90000 });
  await page.evaluate(() => {
    window.__keys = [];
    window.addEventListener('keydown', (e) => window.__keys.push(e.key), true);
  });
  // Real user path: New project through the palette command.
  await page.evaluate(() => {
    const c = (window).__OBS_CTX__?.features?.commandPalette?.list?.()?.find((x) => /new project/i.test(x.label));
    c?.run();
  });
  await page.waitForTimeout(1200);
  const inp = page.locator('.obs-form-modal input').first();
  await inp.waitFor({ state: 'visible', timeout: 10000 });
  await inp.fill('focus probe');
  r.beforeEnter = await page.evaluate(() => ({ tag: document.activeElement?.tagName, connected: !!document.activeElement?.isConnected }));
  await page.keyboard.press('Enter');
  await page.waitForTimeout(2000);
  r.afterClose = await page.evaluate(() => ({
    tag: document.activeElement?.tagName ?? null,
    id: document.activeElement?.id ?? null,
    connected: !!document.activeElement?.isConnected,
    modalGone: !document.querySelector('.obs-form-modal'),
  }));
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(600);
  r.keys = await page.evaluate(() => window.__keys);
} catch (e) { r.error = String(e).slice(0, 200); } finally { await b.close(); }
console.log(JSON.stringify(r, null, 2));
