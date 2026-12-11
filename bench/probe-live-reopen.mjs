import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1200, height: 800 } });
const r = {};
const logs = [];
page.on('console', (m) => { const t = m.text(); if (/auto-reopen|project|recovery|normaliz/i.test(t)) logs.push(t.slice(0, 160)); });
const state = () => page.evaluate(() => {
  const f = window.__OBS_CTX__?.features || {};
  let cur = null;
  try { const c = f.projects?.getCurrentProject?.(); cur = c ? { id: c.id, name: c.name, elements: (c.elements || []).length, levels: (c.levels || []).length } : null; } catch { cur = 'err'; }
  return { current: cur, lastId: localStorage.getItem('obs.projects.lastId'), heroVisible: !!document.querySelector('#obs-hero, [id*="hero"]'), bodyText: document.body.innerText.slice(0, 120).replace(/\s+/g, ' ') };
});
try {
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 90000 });
  await page.waitForTimeout(2500);
  r.create = await page.evaluate(async () => { try { await window.__OBS_CTX__.features.projects.createProject('Reopen check'); return 'ok'; } catch (e) { return 'err ' + String(e).slice(0, 120); } });
  await page.waitForTimeout(3000);
  r.save = await page.evaluate(async () => { try { await window.__OBS_CTX__.features.projects.saveProject(); return 'ok'; } catch (e) { return 'err ' + String(e).slice(0, 160); } });
  await page.waitForTimeout(3000);
  r.beforeReload = await state();
  r.stored = await page.evaluate(async () => {
    const db = await new Promise((res) => { const q = indexedDB.open('open-bim-studio'); q.onsuccess = () => res(q.result); q.onerror = () => res(null); });
    if (!db) return 'unopenable';
    const rows = await new Promise((res) => { const t = db.transaction('projects').objectStore('projects').getAll(); t.onsuccess = () => res(t.result); t.onerror = () => res('err'); });
    db.close();
    return Array.isArray(rows) ? rows.map((x) => ({ id: x.id, name: x.name, elements: (x.elements || []).length, levels: (x.levels || []).length })) : rows;
  });
  logs.length = 0;
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 90000 });
  r.poll = [];
  for (let i = 0; i < 8; i++) {
    await page.waitForTimeout(3000);
    const s = await state();
    r.poll.push({ t: (i + 1) * 3, current: s.current ? s.current.name : null, lastId: s.lastId });
    if (s.current) break;
  }
  await page.waitForTimeout(4000);
  r.afterReload = await state();
  r.logs = logs.slice(-12);
  await page.screenshot({ path: '/downloads/project-reopen-done.png' });
} catch (e) { r.error = String(e).slice(0, 250); } finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
