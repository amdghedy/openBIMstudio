import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1400, height: 900 } });
const snap = () => page.evaluate(() => {
  const p = window.__OBS_CTX__?.features?.projects;
  const doc = p?.getCurrentProject?.() ?? null;
  return {
    dirty: p?.isDirty?.() ?? null,
    saveState: p?.getSaveState?.() ?? null,
    pill: [...document.querySelectorAll('.obs-ribbon__project-status')].map((e) => (e.textContent || '').trim()),
    name: [...document.querySelectorAll('.obs-ribbon__project-name')].map((e) => (e.textContent || '').trim()),
    docHasBimStores: !!doc?.bimStores,
    docBimStoresKeys: doc?.bimStores?.data ? Object.keys(doc.bimStores.data).length : null,
    docElements: Array.isArray(doc?.elements) ? doc.elements.length : null,
  };
});
const idbDump = () => page.evaluate(async () => {
  const out = [];
  const dbs = await indexedDB.databases();
  for (const info of dbs) {
    const db = await new Promise((res, rej) => { const r = indexedDB.open(info.name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    for (const store of Array.from(db.objectStoreNames)) {
      try {
        const rows = await new Promise((res, rej) => {
          const tx = db.transaction(store, 'readonly');
          const req = tx.objectStore(store).getAll();
          req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error);
        });
        for (const row of rows) {
          if (row && typeof row === 'object' && row.id && (row.elements || row.name)) {
            out.push({ store, id: row.id, name: row.name, updatedAt: row.updatedAt,
              hasBimStores: !!row.bimStores, bimStoresKeys: row.bimStores?.data ? Object.keys(row.bimStores.data).length : null,
              elements: Array.isArray(row.elements) ? row.elements.length : null });
          }
        }
      } catch { /* */ }
    }
    db.close();
  }
  return out;
});
const waitSaved = () => page.waitForFunction(() => {
  const s = window.__OBS_CTX__?.features?.projects?.getSaveState?.();
  return s && s.state !== 'saving' && s.state !== 'idle';
}, null, { timeout: 45000 });
try {
  await page.goto('http://127.0.0.1:3000/', { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('[data-open3d]', { timeout: 90000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 60000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 60000 });
  await page.waitForTimeout(1500);
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [5, 0], height: 3, thickness: 0.2 }); });
  await page.waitForFunction(() => !!document.querySelector('.obs-ribbon__project-save'), null, { timeout: 30000 });
  const before = await snap();
  const t0 = Date.now();
  await page.evaluate(() => document.querySelector('.obs-ribbon__project-save')?.click());
  await waitSaved();
  const atSaved = await snap();
  const storedAtSaved = await idbDump();
  await page.waitForTimeout(2500);
  const settled = await snap();
  await page.screenshot({ path: '/downloads/adopt-saved-pill.png' });
  const storedSettled = await idbDump();
  const second = await page.evaluate(async () => { try { await window.__OBS_CTX__.features.projects.saveProject(); return 'ok'; } catch (e) { return String(e).slice(0, 120); } });
  await page.waitForTimeout(2500);
  const afterSecond = await snap();
  const storedAfterSecond = await idbDump();
  console.log(JSON.stringify({ before, atSaved, storedAtSaved, settled, storedSettled, second, afterSecond, storedAfterSecond, msTotal: Date.now() - t0 }, null, 1));
} catch (e) { console.log(JSON.stringify({ error: String(e).slice(0, 300) })); } finally { await b.close(); }
