import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1200, height: 800 } });
const r = {};
const state = () => page.evaluate(() => {
  const f = window.__OBS_CTX__?.features || {};
  const p = f.projects;
  let cur = null;
  try { const c = p?.getCurrentProject?.(); cur = c ? { id: c.id, name: c.name, elements: (c.elements || []).length, levels: (c.levels || []).length } : null; } catch (e) { cur = 'err'; }
  return {
    current: cur,
    levelNames: (f.levels?.list?.() || []).map((l) => l.name),
    gridCount: (f.grids?.list?.() || []).length,
    authoredCount: f.authoring?.getElementCount?.(),
    uiName: document.querySelector('[class*="project-name"], #obs-project-name')?.textContent?.trim() || null,
    lastId: localStorage.getItem('obs.projects.lastId'),
  };
});
try {
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 90000 });
  await page.waitForTimeout(2500);
  r.create = await page.evaluate(async () => {
    try { await window.__OBS_CTX__.features.projects.createProject('Audit scratch test'); return 'ok'; } catch (e) { return 'err ' + String(e).slice(0, 200); }
  });
  await page.waitForTimeout(3500);
  r.afterCreate = await state();
  r.addLevel = await page.evaluate(() => {
    try { const l = window.__OBS_CTX__.features.levels.add({ name: 'Roof 2026', elevation: 12.5 }); return l?.name || 'null'; } catch (e) { return 'err ' + String(e).slice(0, 120); }
  });
  await page.waitForTimeout(600);
  r.afterLevel = await state();
  r.save = await page.evaluate(async () => {
    try { await window.__OBS_CTX__.features.projects.saveProject(); return 'ok'; } catch (e) { return 'err ' + String(e).slice(0, 200); }
  });
  await page.waitForTimeout(4000);
  r.toasts = await page.evaluate(() => [...document.querySelectorAll('[class*="toast"]')].map((e) => e.textContent.trim()).filter(Boolean).slice(0, 4));
  r.afterSave = await state();
  r.idb = await page.evaluate(async () => {
    const out = {};
    for (const name of ['open-bim-studio']) {
      const db = await new Promise((res) => { const q = indexedDB.open(name); q.onsuccess = () => res(q.result); q.onerror = () => res(null); });
      if (!db) { out[name] = 'unopenable'; continue; }
      for (const st of Array.from(db.objectStoreNames)) {
        out[st] = await new Promise((res) => { try { const c = db.transaction(st).objectStore(st).count(); c.onsuccess = () => res(c.result); c.onerror = () => res('err'); } catch { res('err'); } });
      }
      db.close();
    }
    return out;
  });
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 90000 });
  await page.waitForTimeout(6000);
  r.afterReload = await state();
} catch (e) { r.error = String(e).slice(0, 250); } finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
