import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const out = {};
try {
  await page.goto('http://localhost:3000/', { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('[data-open3d]', { timeout: 120000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 90000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await page.waitForTimeout(2000);
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [6, 0], height: 3, thickness: 0.2 }); });
  await page.waitForFunction(() => !!document.querySelector('.obs-ribbon__project-save'), null, { timeout: 30000 });
  await page.evaluate(() => document.querySelector('.obs-ribbon__project-save').click());
  await page.waitForFunction(() => window.__OBS_CTX__?.features?.projects?.getSaveState?.()?.state === 'saved', null, { timeout: 60000 });
  await page.waitForTimeout(1200);
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'Project — Team');
  await page.waitForTimeout(600);
  await page.keyboard.press('Enter');
  await page.waitForSelector('#obs-team-modal', { timeout: 20000 });
  await page.fill('#obs-team-name', 'Amr Hassan');
  await page.click('#obs-team-add');
  await page.waitForTimeout(300);
  await page.evaluate(() => document.querySelector('#obs-team-close').click());
  await page.waitForTimeout(300);
  await page.evaluate(() => window.__OBS_CTX__.features.projects.saveProject());
  await page.waitForTimeout(4000);
  out.saveState = await page.evaluate(() => window.__OBS_CTX__?.features?.projects?.getSaveState?.());
  out.docTeam = await page.evaluate(() => {
    const p = window.__OBS_CTX__?.features?.projects;
    const doc = p?.getCurrentProject?.();
    return {
      hasGetter: typeof p?.getCurrentProject === 'function',
      keys: doc ? Object.keys(doc).filter((k) => /team|transmittal/.test(k)) : null,
      team: doc?.team ?? null,
    };
  });
  out.storage = await page.evaluate(() => {
    const hits = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      const v = localStorage.getItem(k) || '';
      if (v.includes('Amr Hassan')) hits.push({ key: k, len: v.length, hasTeamField: /"team":/.test(v) });
    }
    return hits;
  });
  console.log(JSON.stringify(out, null, 1));
} catch (e) { out.error = String(e).slice(0, 300); console.log(JSON.stringify(out, null, 1)); } finally { await b.close(); }
