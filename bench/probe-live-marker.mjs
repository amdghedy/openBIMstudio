import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1280, height: 900 } });
const r = {};
const snap = () => page.evaluate(() => {
  const p = window.__OBS_CTX__?.features?.projects;
  return {
    current: (() => { try { const c = p?.getCurrentProject?.(); return c ? c.name : null; } catch { return 'err'; } })(),
    dirty: (() => { try { return p?.isDirty?.(); } catch { return 'err'; } })(),
    saveState: (() => { try { return p?.getSaveState?.(); } catch { return null; } })(),
    marker: localStorage.getItem('obs.session.unsaved'),
    recoveryOutcome: localStorage.getItem('obs.recovery.last'),
  };
});
try {
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 90000 });
  await page.waitForTimeout(2500);
  r.create = await page.evaluate(async () => { try { await window.__OBS_CTX__.features.projects.createProject('Marker check'); return 'ok'; } catch (e) { return 'err ' + String(e).slice(0, 100); } });
  await page.waitForTimeout(3000);
  r.afterCreate = await snap();
  r.save = await page.evaluate(async () => { try { await window.__OBS_CTX__.features.projects.saveProject(); return 'ok'; } catch (e) { return 'err ' + String(e).slice(0, 120); } });
  await page.waitForTimeout(4000);
  r.afterSave = await snap();
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 90000 });
  await page.waitForTimeout(8000);
  r.afterReload = await snap();
  r.banner = await page.evaluate(() => { const el = document.getElementById('obs-recovery-banner'); return el ? el.innerText.replace(/\s+/g, ' ').slice(0, 200) : null; });
  r.toastTexts = await page.evaluate(() => [...document.querySelectorAll('[class*="toast"]')].map((e) => e.textContent.trim()).slice(0, 4));
} catch (e) { r.error = String(e).slice(0, 200); } finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
