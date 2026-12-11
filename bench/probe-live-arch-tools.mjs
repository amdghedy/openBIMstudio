// Live survey of Phase 4 item 1 (architectural authoring): do the real palette
// commands produce real authored elements? Wall loop first, then room,
// ceiling and shaft/opening.
import { chromium } from '@playwright/test';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1600, height: 900 } });
const r = { base: BASE, steps: {} };
const els = () => page.evaluate(() => {
  const a = (window).__OBS_CTX__?.features?.authoring;
  return (a?.getElements?.() ?? []).map((e) => e.type);
});
const runCmd = (id) => page.evaluate((cmdId) => {
  const cp = (window).__OBS_CTX__.features.commandPalette;
  const cmd = (cp.list?.() ?? []).find((c) => c.id === cmdId);
  if (!cmd) return false;
  cmd.run();
  return true;
}, id);
const click = async (fx, fy) => {
  const vp = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
  await page.mouse.move(Math.round(vp.w * fx), Math.round(vp.h * fy));
  await page.mouse.down(); await page.mouse.up();
  await page.waitForTimeout(500);
};
const footer = () => page.evaluate(() => document.querySelector('[data-status]')?.textContent?.trim() ?? null);

try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.authoring, null, { timeout: 90000 });
  await page.waitForTimeout(2500);
  await page.evaluate(() => (window).__OBS_CTX__.features.commandPalette.open());
  await page.waitForTimeout(400);
  await page.keyboard.type('New project', { delay: 25 });
  await page.waitForTimeout(500);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(900);
  const inp = page.locator('.obs-form-modal input').first();
  if (await inp.count()) { await inp.fill('arch survey'); await page.keyboard.press('Enter'); }
  await page.waitForTimeout(3500);

  // wall loop: WA command then four clicks + Enter
  r.steps.wallCmd = await runCmd('rg-wall') || await runCmd('bim.wall');
  await page.waitForTimeout(800);
  for (const [fx, fy] of [[0.35, 0.35], [0.62, 0.35], [0.62, 0.62], [0.35, 0.62]]) await click(fx, fy);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(2500);
  r.steps.wallFooter = await footer();
  r.afterWalls = await els();

  // room inside the loop
  await runCmd('rg-room-place');
  await page.waitForTimeout(800);
  await click(0.48, 0.48);
  await page.waitForTimeout(2500);
  r.steps.roomFooter = await footer();
  r.afterRoom = await els();

  // ceiling outline
  await runCmd('rg-ceiling');
  await page.waitForTimeout(800);
  for (const [fx, fy] of [[0.36, 0.36], [0.61, 0.36], [0.61, 0.61], [0.36, 0.61]]) await click(fx, fy);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(2500);
  r.steps.ceilingFooter = await footer();
  r.afterCeiling = await els();

  // shaft / vertical opening
  await runCmd('rg-shaft') || await runCmd('bim.shaft');
  await page.waitForTimeout(800);
  await click(0.5, 0.5);
  await page.waitForTimeout(2000);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(2000);
  r.steps.shaftFooter = await footer();
  r.afterShaft = await els();
  await page.screenshot({ path: '/downloads/arch-tools-survey.png', timeout: 20000 }).catch(() => {});
} catch (e) {
  r.error = String(e);
} finally {
  await b.close();
}
console.log(JSON.stringify(r, null, 2));
