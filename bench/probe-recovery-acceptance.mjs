// #579 acceptance: two walls, then reload inside the autosave window (case A)
// or after it fires (case B). Captures banner text and footer count together.
import { chromium } from '@playwright/test';

const URL = process.env.OBS_URL || 'https://openbimstudio.amdghedy.workers.dev/';
const CASE = process.argv[2] || 'A';
const NO_PROJECT = process.argv[3] === 'noproject';
const log = (o) => console.log(JSON.stringify(o));

async function boot(page) {
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.locator('#obs-hero-3d').click({ timeout: 110000, noWaitAfter: true });
  await page.waitForFunction(() => !document.querySelector('.obs-home.is-open'), null, { timeout: 40000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 30000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.authoring, null, { timeout: 60000 });
}


async function newProject(page, name) {
  await page.keyboard.press('Control+p');
  const palette = page.locator('#obs-command-palette');
  await palette.waitFor({ state: 'visible', timeout: 15000 });
  await palette.locator('input').first().fill('New project');
  await page.getByText('New project', { exact: false }).first().click();
  const nameInput = page.locator('.obs-form-modal input').first();
  await nameInput.waitFor({ timeout: 15000 });
  await nameInput.fill(name);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => localStorage.getItem('obs.projects.lastId'), null, { timeout: 30000 });
  await page.waitForFunction(() => !window.__OBS_CTX__?.features?.projects?.isTransitioning?.(), null, { timeout: 30000 });
  return page.evaluate(() => localStorage.getItem('obs.projects.lastId'));
}

async function openPlan(page) {
  const ribbon = page.locator('.obs-ribbon');
  if (!(await page.locator('#obs-plan-cmdline input').isVisible().catch(() => false))) {
    await ribbon.getByRole('button', { name: 'View', exact: true }).click();
    await ribbon.getByRole('button', { name: 'Plan', exact: true }).click();
    await page.locator('#obs-plan-cmdline input').waitFor({ timeout: 30000 });
  }
  await page.waitForFunction(() => !!document.querySelector('.obs-plan-overlay svg'), null, { timeout: 30000 });
}

async function drawWall(page, y) {
  const cl = page.locator('#obs-plan-cmdline input');
  await cl.click();
  await cl.fill('WA');
  await cl.press('Enter');
  await page.waitForTimeout(600);
  const pts = await page.evaluate((yy) => {
    const svg = document.querySelector('.obs-plan-overlay svg');
    const to = (x, y2) => { const p = svg.createSVGPoint(); p.x = x; p.y = y2; const s = p.matrixTransform(svg.getScreenCTM()); return { x: s.x, y: s.y }; };
    return { a: to(-2, yy), b: to(2, yy) };
  }, y);
  await page.mouse.click(pts.a.x, pts.a.y);
  await page.waitForTimeout(400);
  await page.mouse.click(pts.b.x, pts.b.y);
  await page.waitForTimeout(900);
  await page.keyboard.press('Escape');
  return page.evaluate(() => window.__OBS_CTX__.features.authoring.getElementCount());
}

const snapshot = (page) => page.evaluate(() => {
  const ctx = window.__OBS_CTX__;
  const lines = (document.body.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean);
  const bannerish = lines.filter((s) => /recover|journal|replay|restor|reload/i.test(s)).slice(0, 8);
  const footerish = lines.filter((s) => /authored|fragments|Models|Objects/i.test(s)).slice(0, 8);
  return {
    authored: ctx.features.authoring?.getElementCount?.() ?? null,
    dirty: ctx.features.projects?.isDirty?.() ?? null,
    bannerish, footerish,
    bodyLen: (document.body.innerText || '').length,
  };
});

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 160)));
  try {
    await boot(page);
    const projectId = NO_PROJECT ? null : await newProject(page, `Recovery ${CASE} ${Date.now()}`);
    log({ case: CASE, stage: 'project', projectId });
    await openPlan(page);
    const c1 = await drawWall(page, 1.5);
    const c2 = await drawWall(page, 0.0);
    log({ case: CASE, stage: 'drawn-two', c1, c2, state: await snapshot(page) });

    if (CASE === 'A') {
      // Reload inside the autosave window: nothing was flushed, so no banner
      // may claim the work is back.
      const t0 = Date.now();
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 90000 });
      log({ case: CASE, stage: 'reloaded-at-ms', ms: Date.now() - t0 });
    } else {
      // Let the autosave fire, then reload: the wall must survive, no banner.
      await page.waitForFunction(() => window.__OBS_CTX__?.features?.projects?.isDirty?.() === false, null, { timeout: 60000 }).catch(() => {});
      log({ case: CASE, stage: 'autosaved', state: await snapshot(page) });
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 90000 });
    }

    await page.waitForSelector('.obs-ribbon', { timeout: 60000 });
    await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.authoring, null, { timeout: 60000 });
    await page.waitForTimeout(3500);
    log({ case: CASE, stage: 'after-reload', state: await snapshot(page), errors });
    await page.screenshot({ path: `/downloads/recovery-579-case${CASE}${NO_PROJECT ? '-noproject' : '-project'}.png` });
    await openPlan(page);
    await page.waitForTimeout(1500);
    log({ case: CASE, stage: 'after-reload-plan', state: await snapshot(page) });
    await page.screenshot({ path: `/downloads/recovery-579-case${CASE}${NO_PROJECT ? '-noproject' : '-project'}-plan.png` });
  } catch (e) {
    log({ case: CASE, stage: 'error', message: String(e).slice(0, 300), errors });
  }
  await browser.close();
})();
