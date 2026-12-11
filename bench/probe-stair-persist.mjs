// Does a "Place Stair" object survive save + reload? The compatibility commands
// add a raw THREE mesh to the scene root; authored elements go through the
// canonical store and the project save. This tells us which one a stair is.
import { chromium } from '@playwright/test';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1400, height: 900 } });
const r = { base: BASE };
await page.goto(BASE, { waitUntil: 'domcontentloaded' });
await page.locator('#obs-hero-3d').click({ timeout: 30000 });
await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.authoring, { timeout: 60000 });
await page.waitForTimeout(2500);

// new project
await page.evaluate(async () => {
  const cp = (window).__OBS_CTX__.features.commandPalette;
  cp.open();
  await new Promise((r) => setTimeout(r, 400));
});
await page.keyboard.type('New project', { delay: 25 });
await page.waitForTimeout(500);
await page.keyboard.press('Enter');
await page.waitForTimeout(800);
const inp = page.locator('.obs-form-modal input').first();
if (await inp.count()) { await inp.fill('probe stair'); await page.keyboard.press('Enter'); }
await page.waitForTimeout(2500);

const before = await page.evaluate(() => {
  const a = (window).__OBS_CTX__?.features?.authoring;
  return { elements: a?.list?.()?.length ?? a?.getElements?.()?.length ?? null };
});

// run the real palette command
await page.evaluate(async () => {
  const cp = (window).__OBS_CTX__.features.commandPalette;
  const cmd = (cp.list?.() ?? []).find((c) => c.id === 'compatibility.stair.straight');
  cmd.run();
});
await page.waitForTimeout(2500);
r.afterPlace = await page.evaluate(() => {
  const a = (window).__OBS_CTX__?.features?.authoring;
  const els = a?.list?.() ?? a?.getElements?.() ?? [];
  const scene = (window).__OBS_CTX__?.scene ?? null;
  let compat = 0;
  try { (scene ?? (window).__OBS_CTX__?.features?.viewer?.scene)?.traverse?.((o) => { if (o.userData?.compatibilityPlaced) compat++; }); } catch {}
  return { elementCount: els.length, types: els.map((e) => e.type), compatPlacedMeshes: compat };
});

// save, then reload
await page.keyboard.press('Control+s');
await page.waitForTimeout(3000);
r.saved = await page.evaluate(() => (window).__OBS_CTX__?.features?.projects?.getSaveState?.()?.state ?? null);
await page.reload();
await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.authoring, { timeout: 90000 });
await page.waitForTimeout(6000);
r.afterReload = await page.evaluate(() => {
  const a = (window).__OBS_CTX__?.features?.authoring;
  const els = a?.list?.() ?? a?.getElements?.() ?? [];
  return { elementCount: els.length, types: els.map((e) => e.type) };
});
console.log(JSON.stringify(r, null, 2));
await b.close();
