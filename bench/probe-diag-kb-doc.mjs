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
const readDocs = () => page.evaluate(async () => {
  const names = await new Promise((res) => {
    const q = indexedDB.databases ? indexedDB.databases() : null;
    if (!q) return res([]);
    q.then((d) => res((d || []).map((x) => x.name).filter(Boolean))).catch(() => res([]));
  });
  const out = [];
  for (const name of names) {
    const db = await new Promise((res) => { const q = indexedDB.open(name); q.onsuccess = () => res(q.result); q.onerror = () => res(null); });
    if (!db) continue;
    const stores = [...db.objectStoreNames];
    out.push({ db: name, stores });
    if (!stores.includes('projects')) { db.close(); continue; }
    if (stores.includes('projectJournal')) {
      const jtx = db.transaction('projectJournal', 'readonly');
      const recs = await new Promise((res) => { const q = jtx.objectStore('projectJournal').getAll(); q.onsuccess = () => res(q.result || []); q.onerror = () => res([]); });
      out.push({ db: name, journalRecords: recs.length, lastKeys: recs.length ? Object.keys(recs[recs.length - 1]) : null });
      if (recs.length) {
        const last = recs[recs.length - 1];
        const state = typeof last.state === 'string' ? last.state : null;
        let parsed = null;
        if (state) { try { parsed = JSON.parse(state); } catch (e) { parsed = null; } }
        out.push({ db: name, journalKind: last.kind || last.type || null, stateHasKb: !!(parsed && parsed.kbCsdProfile), stateKbName: (parsed && parsed.kbCsdProfile && parsed.kbCsdProfile.name) || null, stateHasElements: !!(parsed && Array.isArray(parsed.elements)), stateLength: state ? state.length : null });
      }
    }
    for (const st of stores) {
      const stx = db.transaction(st, 'readonly');
      const cnt = await new Promise((res) => { const q = stx.objectStore(st).count(); q.onsuccess = () => res(q.result); q.onerror = () => res(-1); });
      out.push({ db: name, store: st, count: cnt });
    }
    const lsKeys = Object.keys(localStorage).filter((k) => /proj|kb|csd/i.test(k));
    out.push({ localStorageKeys: lsKeys.slice(0, 20) });
    const tx = db.transaction('projects', 'readonly');
    const all = await new Promise((res) => { const q = tx.objectStore('projects').getAll(); q.onsuccess = () => res(q.result || []); q.onerror = () => res([]); });
    for (const doc of all) {
      out.push({
        db: name,
        id: doc && doc.id,
        hasKb: !!(doc && doc.kbCsdProfile),
        kbName: (doc && doc.kbCsdProfile && doc.kbCsdProfile.name) || null,
        elements: (doc && Array.isArray(doc.elements)) ? doc.elements.length : null,
      });
    }
    db.close();
  }
  return { dbs: names, docs: out };
});
try {
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 90000 });
  await page.waitForTimeout(3500);
  await runCmd('mep.csdRuleProfile');
  await page.waitForSelector('#obs-kb-name', { timeout: 20000 });
  const stamp = 'QA-' + Date.now().toString().slice(-6);
  await page.fill('#obs-kb-name', stamp);
  await page.click('#obs-kb-save-meta');
  await page.waitForTimeout(600);
  r.stamp = stamp;
  await page.click('#obs-kb-close');
  await runCmd('project.save');
  await page.waitForTimeout(3500);
  r.storedAfterSave = await readDocs();
} catch (e) { r.error = String(e).slice(0, 250); } finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
