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
  await page.locator('[data-r="views-open"]').first().click();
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
  // A coarse luminance signature of the canvas: 64x36 cells, computed in the
  // page from the real pixels. Two views that look the same give the same grid.
  const grid = () => page.evaluate(() => {
    const c = document.querySelector('canvas') as HTMLCanvasElement;
    const g = c.getContext('2d');
    if (!g) return [] as number[];
    const d = g.getImageData(0, 0, c.width, c.height).data;
    const CX = 64, CY = 36, out: number[] = [];
    for (let y = 0; y < CY; y++) for (let x = 0; x < CX; x++) {
      let sum = 0, n = 0;
      const x0 = Math.floor((x * c.width) / CX), x1 = Math.floor(((x + 1) * c.width) / CX);
      const y0 = Math.floor((y * c.height) / CY), y1 = Math.floor(((y + 1) * c.height) / CY);
      for (let py = y0; py < y1; py += 3) for (let px = x0; px < x1; px += 3) {
        const i = (py * c.width + px) * 4;
        sum += (d[i] + d[i + 1] + d[i + 2]) / 3; n++;
      }
      out.push(n ? Math.round(sum / n) : 0);
    }
    return out;
  });
  const sigBefore = await grid();
  await canvas.screenshot({ path: '/downloads/views-before.png' });
  const zoomBefore = await zoomPct();
  // change the view the way a person would: zoom with the wheel over the canvas
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -600);
  await page.waitForTimeout(700);
  const changed = await settle();
  const zoomChanged = await zoomPct();
  await page.locator('[data-r="views-open"]').first().click();
  await page.waitForTimeout(400);
  const rows = await page.locator('[data-vr]').count();
  await page.locator('[data-vr="ButtonView"]').first().click();
  await page.waitForTimeout(800);
  const restored = await settle();
  const worldRestored = await worldAtCenter();
  const sigRestored = await grid();
  await canvas.screenshot({ path: '/downloads/views-restored.png' });
  const cells = Math.max(sigBefore.length, sigRestored.length);
  let differ = 0, worst = 0;
  for (let i = 0; i < cells; i++) {
    const d2 = Math.abs((sigBefore[i] ?? 0) - (sigRestored[i] ?? 0));
    if (d2 > 6) differ++;
    if (d2 > worst) worst = d2;
  }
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
    hashNoise: noiseA !== noiseB, gridCellsDiffering: differ, gridWorstDelta: worst, worldBefore, worldRestored, worldRestoredMatches: !!worldBefore && worldBefore === worldRestored, restoredLog,
    zoomBefore, zoomChanged, zoomRestored, zoomRestoredMatches: !!zoomBefore && zoomRestored === zoomBefore && zoomChanged !== zoomBefore,
    spaceSubmits, gridBefore, gridAfter, promptShown, typedRestore,
  }));
});
