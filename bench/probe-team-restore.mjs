import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const out = {};
const teamRows = () => page.evaluate(() => [...document.querySelectorAll('[data-team-row]')].map((e) => (e.textContent || '').replace(/\s+/g, ' ').replace(/ArchitectStructural.*?Client/, '').trim()));
try {
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'load', timeout: 90000 });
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

  // roster: two people, one role changed
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'Project — Team');
  await page.waitForTimeout(600);
  await page.keyboard.press('Enter');
  await page.waitForSelector('#obs-team-modal', { timeout: 20000 });
  await page.fill('#obs-team-name', 'Amr Hassan');
  await page.selectOption('#obs-team-role', 'Architect');
  await page.click('#obs-team-add');
  await page.waitForTimeout(250);
  await page.fill('#obs-team-name', 'Sara Fathy');
  await page.selectOption('#obs-team-role', 'MEP engineer');
  await page.click('#obs-team-add');
  await page.waitForTimeout(250);
  await page.evaluate(() => document.querySelector('#obs-team-close').click());
  await page.waitForTimeout(250);
  await page.evaluate(() => window.__OBS_CTX__.features.projects.saveProject());
  await page.waitForTimeout(4000);
  const projectId = await page.evaluate(() => window.__OBS_CTX__.features.projects.getCurrentProject()?.id);
  out.projectId = projectId;

  // wipe the session mirror so the roster can only come back from the project file
  await page.evaluate(() => localStorage.removeItem('obs.projects.team.v1'));
  out.mirrorCleared = await page.evaluate(() => localStorage.getItem('obs.projects.team.v1'));

  // reopen the project
  await page.evaluate(async (id) => { await window.__OBS_CTX__.features.projects.openProject(id); }, projectId);
  await page.waitForTimeout(3000);
  out.reopened = await page.evaluate(() => {
    const doc = window.__OBS_CTX__.features.projects.getCurrentProject();
    return { id: doc?.id, team: doc?.team ?? null };
  });
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'Project — Team');
  await page.waitForTimeout(600);
  await page.keyboard.press('Enter');
  await page.waitForSelector('#obs-team-modal', { timeout: 20000 });
  await page.waitForTimeout(500);
  out.rowsAfterReopen = await teamRows();
  await page.screenshot({ path: '/downloads/live-542-team-restored.png' });
  console.log(JSON.stringify(out, null, 1));
} catch (e) { out.error = String(e).slice(0, 300); console.log(JSON.stringify(out, null, 1)); } finally { await b.close(); }
