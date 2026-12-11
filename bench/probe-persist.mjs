import { chromium } from '@playwright/test';

const URL = 'https://openbimstudio.amdghedy.workers.dev/';
const CASE = process.argv[2] || '1';
const WAIT_MS = Number(process.argv[3] || 0);

const log = (o) => console.log(JSON.stringify(o));

async function boot(page) {
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !document.querySelector('.obs-home.is-open'), null, { timeout: 30000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 30000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.authoring, null, { timeout: 60000 });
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
  await page.waitForFunction(() => !(window).__OBS_CTX__?.features?.projects?.isTransitioning?.(), null, { timeout: 30000 });
  return page.evaluate(() => localStorage.getItem('obs.projects.lastId'));
}

async function openPlan(page) {
  if (await page.locator('#obs-plan-cmdline input').isVisible().catch(() => false)) {
    await page.waitForFunction(() => !!document.querySelector('.obs-plan-overlay svg'), null, { timeout: 30000 });
    return;
  }
  const ribbon = page.locator('.obs-ribbon');
  await ribbon.getByRole('button', { name: 'View', exact: true }).click();
  await ribbon.getByRole('button', { name: 'Plan', exact: true }).click();
  await page.locator('#obs-plan-cmdline input').waitFor({ timeout: 30000 });
  await page.waitForFunction(() => !!document.querySelector('.obs-plan-overlay svg'), null, { timeout: 30000 });
}

async function drawWall(page) {
  const before = await page.evaluate(() => window.__OBS_CTX__.features.authoring.getElementCount());
  const cl = page.locator('#obs-plan-cmdline input');
  await cl.click();
  await cl.fill('WA');
  await cl.press('Enter');
  await page.waitForTimeout(600);
  const tool = await page.evaluate(() => window.__OBS_CTX__.features.authoring.getActiveTool?.() ?? null);
  const pts = await page.evaluate(() => {
    const svg = document.querySelector('.obs-plan-overlay svg');
    const to = (x, y) => {
      const p = svg.createSVGPoint();
      p.x = x; p.y = y;
      const s = p.matrixTransform(svg.getScreenCTM());
      return { x: s.x, y: s.y };
    };
    return { a: to(-2, 1.5), b: to(2, 1.5) };
  });
  await page.mouse.click(pts.a.x, pts.a.y);
  await page.waitForTimeout(400);
  await page.mouse.click(pts.b.x, pts.b.y);
  await page.waitForTimeout(1000);
  await page.keyboard.press('Escape');
  const after = await page.evaluate(() => window.__OBS_CTX__.features.authoring.getElementCount());
  return { before, after, tool };
}

async function state(page) {
  return page.evaluate(() => {
    const ctx = window.__OBS_CTX__;
    const body = document.body.innerText || '';
    const lines = body.split('\n').map((s) => s.trim()).filter(Boolean);
    const hits = lines.filter((s) => /Journal replay|Recovered|unsaved|Project:|authored/i.test(s)).slice(0, 12);
    return {
      count: ctx.features.authoring?.getElementCount?.() ?? null,
      dirty: ctx.features.projects?.isDirty?.() ?? null,
      save: ctx.features.projects?.getSaveState?.() ?? null,
      currentId: ctx.features.projects?.getCurrentProject?.()?.id ?? null,
      currentName: ctx.features.projects?.getCurrentProject?.()?.name ?? null,
      textHits: hits,
    };
  });
}

async function shot(page, name) {
  await page.screenshot({ path: `/downloads/persist-${name}.png` });
  return `/downloads/persist-${name}.png`;
}

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 200)));
  try {
    await boot(page);
    const name = `Persist Case ${CASE} ${Date.now()}`;
    const projectId = await newProject(page, name);
    await openPlan(page);
    const draw = await drawWall(page);
    const drawn = await state(page);
    log({ case: CASE, stage: 'drawn', projectId, name, draw, drawn, shot: await shot(page, `c${CASE}-1-drawn`) });

    if (CASE === '1') {
      await page.keyboard.press('Control+s');
      await page.waitForFunction(() => window.__OBS_CTX__?.features?.projects?.getSaveState?.()?.state === 'saved', null, { timeout: 40000 }).catch(() => {});
      log({ case: CASE, stage: 'saved', state: await state(page) });
    }
    if (CASE === '3' && WAIT_MS) {
      const t0 = Date.now();
      let flippedAt = null;
      while (Date.now() - t0 < WAIT_MS) {
        const s = await state(page);
        if (s.dirty === false && flippedAt === null) flippedAt = Date.now() - t0;
        await page.waitForTimeout(1000);
      }
      log({ case: CASE, stage: 'waited', ms: WAIT_MS, flippedAt, state: await state(page) });
    }

    await page.reload({ waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.waitForSelector('.obs-ribbon', { timeout: 60000 });
    await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.authoring, null, { timeout: 60000 });
    await page.waitForTimeout(2500);
    const afterReload = await state(page);
    log({ case: CASE, stage: 'after-reload', afterReload, shot: await shot(page, `c${CASE}-2-reloaded`) });

    // Open the plan again so the reloaded geometry is visible, not just counted.
    await openPlan(page);
    await page.waitForTimeout(1500);
    const planAfter = await state(page);
    log({ case: CASE, stage: 'after-reload-plan', planAfter, shot: await shot(page, `c${CASE}-3-reloaded-plan`) });
    log({ case: CASE, stage: 'errors', errors });
  } catch (e) {
    log({ case: CASE, stage: 'error', message: String(e).slice(0, 400), errors, shot: await shot(page, `c${CASE}-x-error`).catch(() => null) });
  }
  await browser.close();
})();
