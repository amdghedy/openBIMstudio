import { chromium } from '@playwright/test';

const URL = 'https://openbimstudio.amdghedy.workers.dev/';
const log = (o) => console.log(JSON.stringify(o));

async function boot(page) {
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !document.querySelector('.obs-home.is-open'), null, { timeout: 30000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 30000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.authoring, null, { timeout: 60000 });
}

const dbDump = (page, projectId) => page.evaluate(async (pid) => {
  const open = () => new Promise((res, rej) => {
    const r = indexedDB.open('open-bim-studio');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const db = await open();
  const tx = db.transaction(['projects', 'projectOps'], 'readonly');
  const proj = await new Promise((res) => { const q = tx.objectStore('projects').get(pid); q.onsuccess = () => res(q.result); q.onerror = () => res(null); });
  const ops = await new Promise((res) => { const q = tx.objectStore('projectOps').index('projectId').getAll(pid); q.onsuccess = () => res(q.result || []); q.onerror = () => res([]); });
  return {
    projectRecord: proj ? { id: proj.id, name: proj.name, updatedAt: proj.updatedAt, elements: (proj.elements || []).length } : null,
    ops: ops.map((o) => ({ seq: o.seq, kind: o.kind, keys: Object.keys(o.payload || {}).slice(0, 6) })),
  };
}, projectId);

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const lines = [];
  page.on('console', (m) => { const t = m.text(); if (/journal|recovery|projects\]/i.test(t)) lines.push(t.slice(0, 220)); });
  try {
    await boot(page);
    await page.keyboard.press('Control+p');
    const palette = page.locator('#obs-command-palette');
    await palette.waitFor({ state: 'visible', timeout: 15000 });
    await palette.locator('input').first().fill('New project');
    await page.getByText('New project', { exact: false }).first().click();
    const nameInput = page.locator('.obs-form-modal input').first();
    await nameInput.waitFor({ timeout: 15000 });
    await nameInput.fill(`Recovery Probe ${Date.now()}`);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => localStorage.getItem('obs.projects.lastId'), null, { timeout: 30000 });
    const projectId = await page.evaluate(() => localStorage.getItem('obs.projects.lastId'));

    const ribbon = page.locator('.obs-ribbon');
    await ribbon.getByRole('button', { name: 'View', exact: true }).click();
    await ribbon.getByRole('button', { name: 'Plan', exact: true }).click();
    await page.locator('#obs-plan-cmdline input').waitFor({ timeout: 30000 });
    await page.waitForFunction(() => !!document.querySelector('.obs-plan-overlay svg'), null, { timeout: 30000 });
    const cl = page.locator('#obs-plan-cmdline input');
    await cl.click();
    await cl.fill('WA');
    await cl.press('Enter');
    await page.waitForTimeout(600);
    const pts = await page.evaluate(() => {
      const svg = document.querySelector('.obs-plan-overlay svg');
      const to = (x, y) => { const p = svg.createSVGPoint(); p.x = x; p.y = y; const s = p.matrixTransform(svg.getScreenCTM()); return { x: s.x, y: s.y }; };
      return { a: to(-2, 1.5), b: to(2, 1.5) };
    });
    await page.mouse.click(pts.a.x, pts.a.y);
    await page.waitForTimeout(400);
    await page.mouse.click(pts.b.x, pts.b.y);
    await page.waitForTimeout(1200);
    await page.keyboard.press('Escape');
    log({ stage: 'drawn', projectId, count: await page.evaluate(() => window.__OBS_CTX__.features.authoring.getElementCount()) });
    log({ stage: 'db-before-reload', ...(await dbDump(page, projectId)) });

    await page.reload({ waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.waitForSelector('.obs-ribbon', { timeout: 60000 });
    await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.authoring, null, { timeout: 60000 });
    await page.waitForTimeout(3000);
    log({
      stage: 'after-reload',
      count: await page.evaluate(() => window.__OBS_CTX__.features.authoring.getElementCount()),
      recovery: await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('obs.recovery.last') || 'null'); } catch { return null; } }),
      banner: await page.evaluate(() => document.getElementById('obs-recovery-banner')?.innerText ?? null),
    });
    log({ stage: 'db-after-reload', ...(await dbDump(page, projectId)) });
    log({ stage: 'console', lines });
  } catch (e) {
    log({ stage: 'error', message: String(e).slice(0, 400), lines });
  }
  await browser.close();
})();
