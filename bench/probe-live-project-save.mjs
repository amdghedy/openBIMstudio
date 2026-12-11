import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1200, height: 800 } });
const r = {};
const state = () => page.evaluate(() => {
  const f = window.__OBS_CTX__?.features || {};
  const p = f.projects;
  let cur = null;
  try { const c = p?.getCurrentProject?.(); cur = c ? { id: c.id, name: c.name, elements: (c.elements || []).length, levels: (c.levels || []).length, kb: c.kbCsdProfile ? { name: c.kbCsdProfile.name, rev: c.kbCsdProfile.revision } : null } : null; } catch (e) { cur = 'err ' + e; }
  return { current: cur, uiName: document.querySelector('[class*="project-name"], #obs-project-name')?.textContent?.trim() || null, lastId: localStorage.getItem('obs.projects.lastId'), dirty: (() => { try { return p?.isDirty?.(); } catch { return null; } })() };
});
const idbCounts = () => page.evaluate(async () => {
  const out = {};
  const names = (await indexedDB.databases()).map((d) => d.name).filter((n) => n && n.startsWith('open-bim-studio'));
  for (const name of names) {
    const db = await new Promise((res) => { const q = indexedDB.open(name); q.onsuccess = () => res(q.result); q.onerror = () => res(null); });
    if (!db) { out[name] = 'unopenable'; continue; }
    const counts = {};
    for (const st of Array.from(db.objectStoreNames)) {
      counts[st] = await new Promise((res) => { try { const c = db.transaction(st).objectStore(st).count(); c.onsuccess = () => res(c.result); c.onerror = () => res('err'); } catch { res('err'); } });
    }
    out[name] = counts;
    db.close();
  }
  return out;
});
const toasts = () => page.evaluate(() => [...document.querySelectorAll('[class*="toast"]')].map((e) => e.textContent.trim()).filter(Boolean).slice(0, 4));
try {
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 90000 });
  await page.waitForTimeout(2500);
  r.beforeCreate = await state();
  r.create = await page.evaluate(async () => {
    try { await window.__OBS_CTX__.features.projects.createProject('Save verification'); return 'ok'; } catch (e) { return 'err ' + String(e).slice(0, 160); }
  });
  await page.waitForTimeout(3500);
  r.afterCreate = await state();
  // give the project a distinctive CSD profile header too, so the #518 mirror is exercised through a real save
  r.kb = await page.evaluate(() => {
    try {
      const kb = window.__OBS_CTX__.features.kbCsdRulesPanel;
      if (!kb) return 'no handle';
      const p = kb.getProfile();
      kb.setProfile({ ...p, name: 'Save check CSD', jurisdiction: 'Cairo', revision: 'C3' });
      return kb.getProfile().name;
    } catch (e) { return 'err ' + String(e).slice(0, 120); }
  });
  r.save = await page.evaluate(async () => {
    try { await window.__OBS_CTX__.features.projects.saveProject(); return 'ok'; } catch (e) { return 'err ' + String(e).slice(0, 200); }
  });
  await page.waitForTimeout(4000);
  r.saveToasts = await toasts();
  r.afterSave = await state();
  r.idbAfterSave = await idbCounts();
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 90000 });
  await page.waitForTimeout(6000);
  r.afterReload = await state();
  r.idbAfterReload = await idbCounts();
} catch (e) { r.error = String(e).slice(0, 250); } finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
