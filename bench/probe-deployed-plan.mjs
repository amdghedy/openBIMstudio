import { chromium } from '@playwright/test';
const ctx = await chromium.launchPersistentContext('/tmp/obs-profile-plan', { args: ['--use-gl=swiftshader'], viewport: { width: 1280, height: 900 } });
const page = ctx.pages()[0] || await ctx.newPage();
const r = {};
const snap = () => page.evaluate(() => {
  const f = window.__OBS_CTX__?.features;
  return {
    project: !!f?.projects?.getCurrentProject?.(),
    dims: f?.planDims?.serialize?.()?.length ?? null,
    anno: JSON.stringify(f?.planAnno?.serialize?.() ?? null).slice(0, 120),
    locks: f?.authoring?.getDimLocks?.()?.length ?? null,
    keys: ['obs.session.plandims.v1', 'obs.session.plananno.v1', 'obs.session.dimlocks.v1', 'obs.session.constraints.v1']
      .map((k) => [k, (localStorage.getItem(k) || '').length]),
  };
});
try {
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.projects, null, { timeout: 90000 });
  await page.waitForTimeout(16000);
  r.before = await snap();
  r.added = await page.evaluate(() => {
    const f = window.__OBS_CTX__.features;
    f.planDims.load([{ id: 'dim-1', a: [0, 0], b: [5, 0], offset: 1, value: 5, kind: 'linear' }]);
    f.planAnno.load({ tags: [{ id: 'tag-1', text: 'A-01', at: [1, 1] }], notes: [], callouts: [] });
    try { f.projects.markDirty(); } catch (e) { return 'markDirty failed: ' + String(e).slice(0, 80); }
    return 'ok';
  });
  await page.waitForTimeout(4000);
  r.afterEdit = await snap();
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.projects, null, { timeout: 90000 });
  await page.waitForTimeout(18000);
  r.afterReload = await snap();
} catch (e) { r.error = String(e).slice(0, 250); } finally { console.log(JSON.stringify(r, null, 2)); await ctx.close(); }
