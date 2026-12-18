// Named views: the button path end to end, a normal Space-to-submit command, and
// the literal VIEW + space + name path that used to be rejected.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { openPaletteWith } from './palette';
const DXF = 'tests/fixtures/image-reference.dxf';

test('named views work by button and by command line', async ({ page }) => {
  test.setTimeout(240000);
  await page.goto('/');
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__), { timeout: 60000 }).toBe(true);
  await openPaletteWith(page, 'Drawing Editor');
  await page.keyboard.press('Enter');
  await expect(page.locator('.obs-cad-shell, .obs-cad-viewer').first()).toBeVisible({ timeout: 60000 });
  await page.waitForTimeout(1500);
  await page.locator('[data-r=importfile]').first().setInputFiles({ name: 'image-reference.dxf', mimeType: 'application/dxf', buffer: fs.readFileSync(DXF) });
  await expect.poll(async () => /merged .*entities/i.test(await page.locator('[data-r=cmdhist]').innerText()), { timeout: 60000 }).toBe(true);
  await page.waitForTimeout(600);
  const canvas = page.locator('canvas').first();
  const shot = async () => crypto.createHash('sha1').update(await canvas.screenshot()).digest('hex');
  // The status bar prints the zoom as "<unit> · <pct>%": a number, not a picture,
  // so the restore can be checked without relying on pixel identity.
  const zoomPct = async () => {
    const t = await page.locator('[data-r=status]').first().innerText().catch(() => '');
    const m = t.match(/·\s*(\d+)%/);
    return m ? m[1] : '';
  };
  const hist = () => page.locator('[data-r=cmdhist]').innerText();
  const cmd = page.locator('[data-r=cmd]');

  // ── the button path, no typing ──
  await page.locator('[data-s="views"]').first().click();
  await page.waitForTimeout(400);
  await page.locator('[data-vname]').fill('ButtonView');
  await page.locator('[data-vsave]').click();
  await page.waitForTimeout(400);
  const savedByButton = /VIEW: saved "ButtonView"/.test(await hist());
  await page.locator('[data-vclose]').first().click();
  await page.waitForTimeout(300);

  // Park the pointer off the canvas before every frame: a crosshair or a hover
  // highlight at the cursor would make two identical views look different.
  const settle = async () => {
    await page.mouse.move(4, 4);
    await page.waitForTimeout(700);
    return shot();
  };
  // Establish the noise floor: two frames of the same untouched state.
  const noiseA = await settle();
  const noiseB = await settle();
  const before = noiseB;
  // The world point under a fixed pixel: if the view really came back, this is
  // the same number to the digit, whatever the pixels do.
  const worldAtCenter = async () => {
    const b = (await canvas.boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.waitForTimeout(250);
    const t = await page.locator('[data-s=coords]').first().innerText().catch(() => '');
    await page.mouse.move(4, 4);
    return t.trim();
  };
  const worldBefore = await worldAtCenter();
  const zoomBefore = await zoomPct();
  // change the view the way a person would: zoom with the wheel over the canvas
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -600);
  await page.waitForTimeout(700);
  const changed = await settle();
  const zoomChanged = await zoomPct();
  await page.locator('[data-s="views"]').first().click();
  await page.waitForTimeout(400);
  const rows = await page.locator('[data-vr]').count();
  await page.locator('[data-vr="ButtonView"]').first().click();
  await page.waitForTimeout(800);
  const restored = await settle();
  const worldRestored = await worldAtCenter();
  const zoomRestored = await zoomPct();
  const restoredLog = /VIEW: restored "ButtonView"/.test(await hist());

  // ── a normal command still submits on space ──
  const gridBtn = page.locator('[data-s="grid"]').first();
  const gridBefore = (await gridBtn.getAttribute('class')) ?? '';
  await cmd.click();
  await cmd.type('GRID ');
  await page.waitForTimeout(400);
  const gridAfter = (await gridBtn.getAttribute('class')) ?? '';
  const spaceSubmits = gridBefore !== gridAfter;

  // ── the literal path that was rejected ──
  await cmd.type('VIEW ');
  await page.waitForTimeout(300);
  const promptShown = /enter a view name to restore/i.test(await hist());
  await cmd.type('ButtonView');
  await cmd.press('Enter');
  await page.waitForTimeout(500);
  const typedRestore = /VIEW: restored "ButtonView"/.test(await hist());

  console.log('VIEWS ' + JSON.stringify({
    savedByButton, rows, viewChanged: before !== changed, restoreReturned: restored === before,
    hashNoise: noiseA !== noiseB, worldBefore, worldRestored, worldRestoredMatches: !!worldBefore && worldBefore === worldRestored, restoredLog,
    zoomBefore, zoomChanged, zoomRestored, zoomRestoredMatches: !!zoomBefore && zoomRestored === zoomBefore && zoomChanged !== zoomBefore,
    spaceSubmits, gridBefore, gridAfter, promptShown, typedRestore,
  }));
});
