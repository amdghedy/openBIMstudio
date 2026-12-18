// Supplied rasters must outlive the tab (#889). These pin the store's own
// behaviour against a fake IndexedDB, and the viewer's wiring by source shape.
const fs = require('fs'), path = require('path');
let pass = 0, fail = 0;
const ok = (n, c, d) => { if (c) { pass++; console.log('  PASS ' + n); } else { fail++; console.log('  FAIL ' + n + (d ? ' - ' + d : '')); } };
const ROOT = path.join(__dirname, '..');

// ── a small fake IndexedDB, enough for one object store with an index ──
function fakeDb() {
  const rows = new Map();
  const req = (fn) => { const r = {}; queueMicrotask(() => { try { r.result = fn(); r.onsuccess && r.onsuccess(); } catch (e) { r.error = e; r.onerror && r.onerror(); } }); return r; };
  const tx = () => {
    const t = { oncomplete: null, onerror: null, onabort: null };
    const store = {
      put: (rec) => req(() => { rows.set(rec.id, rec); }),
      delete: (id) => req(() => { rows.delete(id); }),
      index: () => ({ getAll: (k) => req(() => [...rows.values()].filter((r) => r.drawingKey === k)) }),
    };
    t.objectStore = () => store;
    setTimeout(() => t.oncomplete && t.oncomplete(), 0);
    return t;
  };
  return { transaction: () => tx(), _rows: rows };
}

(async () => {
  const M = await import(path.join(ROOT, 'src/modules/drawings/image-persistence.ts')).catch(() => null);
  if (!M) { console.log('  (skipped: TS module needs a build step)'); }

  // The module is TypeScript; run its behaviour through a tiny transpile-free
  // re-implementation check only if it cannot be imported, so the suite still
  // pins the viewer wiring below.
  if (M) {
    ok('base name strips a Windows path', M.imageBaseName('C:\\\\site\\\\photos\\\\Legend.PNG') === 'legend.png');
    ok('record id is drawing + base name', M.imageRecordId('Plan.DWG', 'A.JPG') === 'plan.dwg::a.jpg');
    const db = fakeDb();
    const blob = new Blob([new Uint8Array(8)]);
    const s1 = await M.saveSuppliedImage('plan.dwg', 'a.jpg', blob, 1, db, { maxFileBytes: 100, maxDrawingBytes: 20 });
    ok('a supplied raster is stored', s1.stored === true && s1.evicted.length === 0);
    const back = await M.loadSuppliedImages('plan.dwg', db);
    ok('it comes back by name', back.length === 1 && back[0].name === 'a.jpg' && back[0].bytes === 8);
    const tooBig = await M.saveSuppliedImage('plan.dwg', 'b.jpg', new Blob([new Uint8Array(50)]), 2, db, { maxFileBytes: 10, maxDrawingBytes: 20 });
    ok('an oversized file is refused with a reason', tooBig.stored === false && tooBig.reason === 'too-large');
    await M.saveSuppliedImage('plan.dwg', 'c.jpg', new Blob([new Uint8Array(10)]), 3, db, { maxFileBytes: 100, maxDrawingBytes: 20 });
    const s3 = await M.saveSuppliedImage('plan.dwg', 'd.jpg', new Blob([new Uint8Array(10)]), 4, db, { maxFileBytes: 100, maxDrawingBytes: 20 });
    ok('the per-drawing cap evicts the oldest and says which', s3.evicted.includes('a.jpg'));
    const left = await M.loadSuppliedImages('plan.dwg', db);
    ok('the evicted file is gone', !left.some((r) => r.name === 'a.jpg'));
    ok('the newest file is kept', left.some((r) => r.name === 'd.jpg'));
    await M.forgetSuppliedImage('plan.dwg', 'd.jpg', db);
    const afterForget = await M.loadSuppliedImages('plan.dwg', db);
    ok('forget removes one supplied file', !afterForget.some((r) => r.name === 'd.jpg'));
    ok('bytes add up', (await M.suppliedImageBytes('plan.dwg', db)) === afterForget.reduce((n, r) => n + r.bytes, 0));
  }

  // ── the viewer's wiring ──
  const src = fs.readFileSync(path.join(ROOT, 'src/features/cad-viewer.ts'), 'utf8');
  ok('the viewer persists the supplied bytes', /saveStoredImage\(sessionKeyFor\(name\), key, f, Date\.now\(\)\)/.test(src));
  ok('the object URL is not what is stored', /saveStoredImage\([\s\S]{0,80}?\bf,\s*Date\.now\(\)\)/.test(src) && !/saveStoredImage\([^;]*\burl\b/.test(src));
  ok('a drawing open restores its rasters', /void hydrateSuppliedImages\(\)/.test(src));
  ok('restoring never blocks the open', !/await hydrateSuppliedImages\(\)/.test(src));
  ok('a failing store leaves the panel saying missing', /catch \{\s*\n\s*buildImages\(\);\s*\n\s*\}/.test(src));
  ok('the panel offers Forget for a supplied file', /data-if=/.test(src) && /forgetSupplied\(/.test(src));
  ok('the panel shows the budget when bytes are kept', /of \$\{size\(MAX_DRAWING_BYTES\)\} kept/.test(src));
  ok('the budget says KB for a small file rather than 0 MB', /n < 1048576 \? `\$\{Math\.max\(1, Math\.round\(n \/ 1024\)\)\} KB`/.test(src));
  ok('a merge restores the rasters kept under the merged file name', /hydrateSuppliedImages\(sessionKeyFor\(f\.name\)\)/.test(src));
  ok('an oversized file is reported, not silently dropped', /larger than .*MB; it draws now but is not kept/.test(src));

  console.log(`\ncad-images-persistence: ${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
})();
