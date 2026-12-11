import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1200, height: 800 } });
const r = {};
const runCmd = (id) => page.evaluate((cid) => {
  const c = window.__OBS_CTX__?.features?.commandPalette?.list?.()?.find((x) => x.id === cid);
  if (!c) return 'missing';
  try { c.run(); } catch (e) { return 'err ' + String(e).slice(0, 90); }
  return 'ran';
}, id);
const readStored = () => page.evaluate(async () => {
  const names = await new Promise((res) => { const q = indexedDB.databases ? indexedDB.databases() : Promise.resolve([]); q.then((d) => res((d || []).map((x) => x.name).filter(Boolean))); });
  const out = [];
  for (const name of names) {
    const db = await new Promise((res) => { const q = indexedDB.open(name); q.onsuccess = () => res(q.result); q.onerror = () => res(null); });
    if (!db || !db.objectStoreNames.contains('projects')) { if (db) db.close(); continue; }
    const tx = db.transaction('projects', 'readonly');
    const all = await new Promise((res) => { const q = tx.objectStore('projects').getAll(); q.onsuccess = () => res(q.result || []); q.onerror = () => res([]); });
    for (const doc of all) {
      out.push({ db: name, id: doc && doc.id, hasKb: !!(doc && doc.kbCsdProfile), kbName: (doc && doc.kbCsdProfile && doc.kbCsdProfile.name) || null, elements: (doc && doc.elements && doc.elements.length) || null });
    }
    db.close();
  }
  return out;
});
try {
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 90000 });
  await page.waitForTimeout(3500);
  r.beforeEdit = await readStored();
  await runCmd('mep.csdRuleProfile');
  await page.waitForSelector('#obs-kb-name', { timeout: 20000 });
  const stamp = 'QA-' + Date.now().toString().slice(-6);
  await page.fill('#obs-kb-name', stamp);
  await page.click('#obs-kb-save-meta');
  await page.waitForTimeout(800);
  r.stamp = stamp;
  r.moduleName = await page.evaluate(() => { const p = window.__OBS_CTX__.features.kbCsdRulesPanel; return p && p.getProfile ? p.getProfile().name : null; });
  await page.click('#obs-kb-close');
  await runCmd('project.save');
  await page.waitForTimeout(3000);
  r.afterSave = await readStored();
} catch (e) { r.error = String(e).slice(0, 250); } finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
