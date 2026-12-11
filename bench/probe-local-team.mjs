import { chromium } from '@playwright/test';
const URL = process.env.PROBE_URL || 'http://localhost:3000/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const ctx = await b.newContext({ viewport: { width: 1400, height: 900 } });
const page = await ctx.newPage();
const out = {};
const rows = () => page.evaluate(() => [...document.querySelectorAll('[data-team-row]')].map((e) => (e.textContent || '').replace(/\s+/g, ' ').trim()));
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 90000 });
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
  await page.waitForTimeout(400);
  out.emptyState = await page.evaluate(() => !!document.querySelector('#obs-team-empty'));

  // add two members
  await page.fill('#obs-team-name', 'Amr Hassan');
  await page.selectOption('#obs-team-role', 'Architect');
  await page.click('#obs-team-add');
  await page.waitForTimeout(300);
  await page.fill('#obs-team-name', 'Sara Fathy');
  await page.selectOption('#obs-team-role', 'MEP engineer');
  await page.click('#obs-team-add');
  await page.waitForTimeout(300);
  out.afterAdd = await rows();

  // duplicate refused with a note
  await page.fill('#obs-team-name', 'amr hassan');
  await page.click('#obs-team-add');
  await page.waitForTimeout(300);
  out.duplicateNote = await page.evaluate(() => (document.querySelector('#obs-team-note')?.textContent || '').trim());
  out.afterDuplicate = await rows();

  // change a role
  const firstId = await page.evaluate(() => document.querySelector('[data-team-role]')?.getAttribute('data-team-role'));
  await page.selectOption(`[data-team-role="${firstId}"]`, 'Reviewer');
  await page.waitForTimeout(300);
  out.afterRoleChange = await rows();

  // remove the second member
  const ids = await page.evaluate(() => [...document.querySelectorAll('[data-team-remove]')].map((e) => e.getAttribute('data-team-remove')));
  if (ids[1]) await page.click(`[data-team-remove="${ids[1]}"]`);
  await page.waitForTimeout(300);
  out.afterRemove = await rows();
  await page.screenshot({ path: '/downloads/local-team-panel.png' });

  // roster must survive a save + reload of the page
  await page.evaluate(() => document.querySelector('#obs-team-close').click());
  await page.waitForTimeout(300);
  await page.evaluate(() => document.querySelector('.obs-ribbon__project-save')?.click());
  await page.waitForTimeout(1500);
  out.savedDocTeam = await page.evaluate(() => {
    const p = window.__OBS_CTX__?.features?.projects;
    const doc = p?.getCurrentProject?.();
    return doc?.team ?? null;
  });
  console.log(JSON.stringify(out, null, 1));
} catch (e) { out.error = String(e).slice(0, 400); console.log(JSON.stringify(out, null, 1)); } finally { await b.close(); }
