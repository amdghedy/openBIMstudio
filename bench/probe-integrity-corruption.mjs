// Corruption detector check: corrupt one stored field, confirm the app still
// catches it and refuses to open the damaged copy.
//   node bench/probe-integrity-corruption.mjs
import { chromium } from '@playwright/test';
const URL = process.env.OBS_URL || 'https://openbimstudio.amdghedy.workers.dev/';
const log = (o) => console.log(JSON.stringify(o));
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const c = await b.newContext({ viewport: { width: 1440, height: 900 } });
const p = await c.newPage();
p.on('dialog', (d) => d.accept().catch(() => {}));
const texts = () => p.evaluate(() => {
  const lines = (document.body.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean);
  return lines.filter((s) => /checksum|integrity|corrupt|damaged|refus|recover|failed|mismatch/i.test(s)).slice(0, 12);
});
try {
  await p.goto(URL, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await p.locator('#obs-hero-3d').click({ timeout: 110000, noWaitAfter: true });
  await p.waitForFunction(() => !document.querySelector('.obs-home.is-open'), null, { timeout: 40000 });
  await p.waitForSelector('.obs-ribbon', { timeout: 30000 });
  await p.waitForFunction(() => !!window.__OBS_CTX__?.features?.authoring, null, { timeout: 60000 });
  await p.keyboard.press('Control+p');
  const pal = p.locator('#obs-command-palette');
  await pal.waitFor({ state: 'visible', timeout: 15000 });
  await pal.locator('input').first().fill('New project');
  await p.getByText('New project', { exact: false }).first().click();
  const ni = p.locator('.obs-form-modal input').first();
  await ni.waitFor({ timeout: 15000 });
  await ni.fill(`Corruption check ${Date.now()}`);
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => localStorage.getItem('obs.projects.lastId'), null, { timeout: 30000 });

  const seeded = await p.evaluate(async () => {
    const a = window.__OBS_CTX__.features.authoring;
    const proj = window.__OBS_CTX__.features.projects;
    await a.createElementByType('wall', { start: [0, 0], end: [5, 0] });
    await a.createElementByType('wall', { start: [0, 3], end: [5, 3] });
    await proj.saveProject(true);
    return { id: proj.getCurrentProject()?.id, elements: a.getElementCount(), integrity: !!proj.getCurrentProject()?.integrity };
  });
  log({ stage: 'seeded', seeded });

  // Corrupt exactly one stored field, leaving the stamped checksum alone.
  const corrupted = await p.evaluate(async (id) => {
    const dbs = await indexedDB.databases();
    const name = (dbs.find((d) => d.name && d.name.startsWith('open-bim-studio')) || {}).name;
    const db = await new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const doc = await new Promise((res, rej) => {
      const tx = db.transaction('projects', 'readonly');
      const req = tx.objectStore('projects').get(id);
      req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error);
    });
    if (!doc?.elements?.length) return { error: 'no stored elements' };
    const before = JSON.stringify(doc.elements[0].params);
    doc.elements[0].params.height = (doc.elements[0].params.height ?? 3) + 0.7;
    await new Promise((res, rej) => {
      const tx = db.transaction('projects', 'readwrite');
      tx.objectStore('projects').put(doc);
      tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
    });
    db.close();
    return { before, after: JSON.stringify(doc.elements[0].params), keptChecksum: doc.integrity?.docSha256?.slice(0, 12) ?? null };
  }, seeded.id);
  log({ stage: 'corrupted', corrupted });

  // Reopen the damaged project and see what the app does.
  await p.reload({ waitUntil: 'domcontentloaded', timeout: 90000 });
  await p.waitForSelector('.obs-ribbon', { timeout: 60000 });
  await p.waitForFunction(() => !!window.__OBS_CTX__?.features?.authoring, null, { timeout: 60000 });
  const opened = await p.evaluate(async (id) => {
    const proj = window.__OBS_CTX__.features.projects;
    try { await proj.openProject(id); return { ok: true, elements: window.__OBS_CTX__.features.authoring.getElementCount() }; }
    catch (e) { return { ok: false, error: String(e).slice(0, 240) }; }
  }, seeded.id);
  await p.waitForTimeout(2500);
  log({ stage: 'reopen', opened, warnings: await texts() });
  await p.screenshot({ path: '/downloads/integrity-corruption.png' });
} catch (e) {
  log({ stage: 'error', message: String(e).slice(0, 300) });
}
await b.close();
