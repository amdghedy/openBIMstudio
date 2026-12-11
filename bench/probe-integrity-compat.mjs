// Integrity compatibility check across a build change.
//   node bench/probe-integrity-compat.mjs save     -> save a project now (old build)
//   node bench/probe-integrity-compat.mjs open     -> reopen it (new build), report warnings
import { chromium } from '@playwright/test';
const MODE = process.argv[2] || 'save';
const URL = process.env.OBS_URL || 'https://openbimstudio.amdghedy.workers.dev/';
const PROFILE = '/tmp/obs-integrity-profile';
const log = (o) => console.log(JSON.stringify(o));
const ctx = await chromium.launchPersistentContext(PROFILE, {
  viewport: { width: 1440, height: 900 },
  args: ['--use-gl=swiftshader'],
});
const p = ctx.pages()[0] ?? (await ctx.newPage());
p.on('dialog', (d) => d.accept().catch(() => {}));
const warnText = () => p.evaluate(() => {
  const lines = (document.body.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean);
  return lines.filter((s) => /checksum|integrity|corrupt|recovered|Recovery|warning|failed/i.test(s)).slice(0, 10);
});
try {
  await p.goto(URL, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await p.locator('#obs-hero-3d').click({ timeout: 110000, noWaitAfter: true });
  await p.waitForFunction(() => !document.querySelector('.obs-home.is-open'), null, { timeout: 40000 });
  await p.waitForSelector('.obs-ribbon', { timeout: 30000 });
  await p.waitForFunction(() => !!window.__OBS_CTX__?.features?.authoring, null, { timeout: 60000 });

  if (MODE === 'save') {
    await p.keyboard.press('Control+p');
    const pal = p.locator('#obs-command-palette');
    await pal.waitFor({ state: 'visible', timeout: 15000 });
    await pal.locator('input').first().fill('New project');
    await p.getByText('New project', { exact: false }).first().click();
    const ni = p.locator('.obs-form-modal input').first();
    await ni.waitFor({ timeout: 15000 });
    await ni.fill('Integrity compat 1208');
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => localStorage.getItem('obs.projects.lastId'), null, { timeout: 30000 });
    const id = await p.evaluate(async () => {
      const a = window.__OBS_CTX__.features.authoring;
      const proj = window.__OBS_CTX__.features.projects;
      await a.createElementByType('wall', { start: [0, 0], end: [5, 0] });
      await a.createElementByType('wall', { start: [0, 3], end: [5, 3] });
      await proj.saveProject(true);
      return proj.getCurrentProject()?.id ?? null;
    });
    log({ mode: MODE, savedProjectId: id, warnings: await warnText() });
    await p.screenshot({ path: '/downloads/integrity-before-save.png' });
  } else {
    const id = await p.evaluate(() => localStorage.getItem('obs.projects.lastId'));
    const opened = await p.evaluate(async (pid) => {
      const proj = window.__OBS_CTX__.features.projects;
      try { await proj.openProject(pid); return { ok: true, elements: window.__OBS_CTX__.features.authoring.getElementCount(), state: proj.getSaveState?.() }; }
      catch (e) { return { ok: false, error: String(e).slice(0, 200) }; }
    }, id);
    await p.waitForTimeout(3000);
    log({ mode: MODE, projectId: id, opened, warnings: await warnText() });
    await p.screenshot({ path: '/downloads/integrity-after-open.png' });
  }
} catch (e) {
  log({ mode: MODE, stage: 'error', message: String(e).slice(0, 300) });
}
await ctx.close();
