import { chromium } from '@playwright/test';

const URL = 'http://127.0.0.1:3000/';
const log = (o) => console.log(JSON.stringify(o));

async function boot(page) {
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !document.querySelector('.obs-home.is-open'), null, { timeout: 30000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 30000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.authoring, null, { timeout: 60000 });
}

async function createAndDraw(page, name) {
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
  await page.waitForTimeout(600);
  await page.keyboard.press('Escape');
}

const snap = (page) => page.evaluate(() => {
  const ctx = window.__OBS_CTX__;
  const lines = (document.body.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean);
  return {
    count: ctx.features.authoring?.getElementCount?.() ?? null,
    dirty: ctx.features.projects?.isDirty?.() ?? null,
    save: ctx.features.projects?.getSaveState?.() ?? null,
    banner: document.getElementById('obs-recovery-banner')?.innerText ?? null,
    restored: document.getElementById('obs-recovery-banner')?.dataset?.recoveryRestored ?? null,
    pill: lines.filter((s) => /^(SAVED|UNSAVED|● unsaved)$/i.test(s)).slice(0, 3),
    authoredLine: lines.filter((s) => /authored ·/.test(s)).slice(0, 1),
  };
});

async function caseRun(browser, { tag, reloadAfterMs, waitBeforeReloadMs }) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await boot(page);
  await createAndDraw(page, `Local ${tag} ${Date.now()}`);
  log({ tag, stage: 'drawn', snap: await snap(page) });
  if (waitBeforeReloadMs) {
    await page.waitForTimeout(waitBeforeReloadMs);
    log({ tag, stage: 'before-reload', snap: await snap(page) });
  }
  await page.waitForTimeout(reloadAfterMs);
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.authoring, null, { timeout: 60000 });
  await page.waitForTimeout(2500);
  log({ tag, stage: 'after-reload', snap: await snap(page) });
  await page.screenshot({ path: `/downloads/local-recovery-${tag}.png` });
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader'] });
  try {
    const which = process.argv[2] || 'fast-reload';
    if (which === 'fast-reload') await caseRun(browser, { tag: 'fast-reload', reloadAfterMs: 300 });
    else await caseRun(browser, { tag: 'autosave-window', reloadAfterMs: 0, waitBeforeReloadMs: 4000 });
  } catch (e) {
    log({ stage: 'error', message: String(e).slice(0, 400) });
  }
  await browser.close();
})();
