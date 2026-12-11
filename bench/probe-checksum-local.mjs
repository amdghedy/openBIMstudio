import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1280, height: 900 } });
const r = {};
try {
  await page.goto('http://127.0.0.1:3000/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.projects, null, { timeout: 60000 });
  // deliberately early: the window where the mismatch was seen
  r.create = await page.evaluate(async () => {
    try { const d = await window.__OBS_CTX__.features.projects.createProject({ name: 'Checksum local' }); return 'ok ' + d.id; }
    catch (e) { return 'ERR ' + String(e && e.message || e).slice(0, 200); }
  });
  await page.waitForTimeout(500);
  r.diag = await page.evaluate(async () => {
    const out = { docs: [] };
    const canon = (v) => {
      if (v === undefined || typeof v === 'function' || typeof v === 'symbol') return undefined;
      if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
      if (Array.isArray(v)) return '[' + v.map((x) => canon(x) ?? 'null').join(',') + ']';
      const keys = Object.keys(v).filter((k) => v[k] !== undefined).sort();
      return '{' + keys.map((k) => JSON.stringify(k) + ':' + (canon(v[k]) ?? 'null')).join(',') + '}';
    };
    const strip = (d) => { const { integrity, ...rest } = d; return rest; };
    const hex = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((x) => x.toString(16).padStart(2, '0')).join('');
    const cur = window.__OBS_CTX__.features.projects.getCurrentProject();
    const dbs = await indexedDB.databases();
    let db = null;
    for (const info of dbs) {
      const cand = await new Promise((res, rej) => { const q = indexedDB.open(info.name); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      if (cand.objectStoreNames.contains('projects')) { db = cand; out.dbName = info.name; break; }
      cand.close();
    }
    if (!db) return { error: 'no projects store', dbs: dbs.map((d) => d.name) };
    const stored = await new Promise((res) => { const tx = db.transaction('projects', 'readonly'); const g = tx.objectStore('projects').getAll(); g.onsuccess = () => res(g.result); });
    out.storedCount = stored.length;
    for (const s of stored) {
      const sc = canon(strip(s));
      const curSame = cur && s.id === cur.id;
      const cc = curSame ? canon(strip(cur)) : null;
      const rec = { id: s.id, storedHash: await hex(sc), storedIntegrity: s.integrity?.docSha256 ?? null, sameLen: cc ? sc.length === cc.length : null };
      if (cc) {
        rec.currentHash = await hex(cc);
        rec.match = rec.storedHash === rec.currentHash;
        if (!rec.match) {
          let i = 0; while (i < Math.min(sc.length, cc.length) && sc[i] === cc[i]) i++;
          rec.firstDiffAt = i;
          rec.storedSnippet = sc.slice(Math.max(0, i - 120), i + 160);
          rec.currentSnippet = cc.slice(Math.max(0, i - 120), i + 160);
        }
      }
      out.docs.push(rec);
    }
    return out;
  });
} catch (e) { r.error = String(e).slice(0, 300); } finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
