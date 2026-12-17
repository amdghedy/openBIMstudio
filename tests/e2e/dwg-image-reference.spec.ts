import { test, expect } from '@playwright/test';
import path from 'node:path';

// Playwright runs from the repository root; the fixtures sit beside the spec.
const FIXTURES = path.join(process.cwd(), 'tests', 'fixtures');

/**
 * A DWG that references a raster image, opened the way a user opens one.
 *
 * A DWG never carries pixels: it carries the raster's path and the placement,
 * and the viewer can only draw it once the file itself is supplied. The
 * fixture is a real AC1027 DWG written by the app's own writer from the
 * invented image-reference drawing (scripts/make-image-dwg-fixture.mjs), so
 * this proves the DWG path end to end rather than a copy of the DXF path.
 *
 * The raster supplied here is solid red, which is what makes the last check
 * mean something: the pixels on the canvas can only have come from that file.
 */
test('a DWG that references a raster image lists it and draws it once supplied', async ({ page }) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || '')));

  await page.goto('/');
  await page.locator('html[data-obs-home="ready"]').waitFor({ timeout: 45000 });
  await page.locator('.obs-workspace-card[data-workspace="authoring"]').click();
  await page.waitForFunction(() => !!(window as any).__OBS_CTX__?.features, null, { timeout: 90000 });

  const ribbon = page.locator('.obs-ribbon');
  await ribbon.getByRole('button', { name: 'File', exact: true }).click();
  await ribbon.getByRole('button', { name: 'New Drawing', exact: true }).first().click();
  await page.locator('[data-r=cmd]').first().waitFor({ timeout: 60000 });
  await page.waitForTimeout(1200);

  const tail = () => page.evaluate(() => (document.querySelector('#obs-cad-shell')?.innerText || '').replace(/\s+/g, ' '));
  const run = async (line: string) => {
    await page.evaluate((x) => (window as any).__OBS_CTX__.features.cadRun(x), line);
    await page.waitForTimeout(500);
  };
  /** Pixels on the drawing canvas that are the fixture raster's red. */
  const redPixels = () => page.evaluate(() => {
    const cv = document.querySelector('#obs-cad-shell canvas') as HTMLCanvasElement | null;
    if (!cv) return -1;
    const g = cv.getContext('2d');
    if (!g) return -1;
    const d = g.getImageData(0, 0, cv.width, cv.height).data;
    let n = 0;
    // The fixture JPEG is #C81E1E. The band is tight enough that the shell's
    // own reds (#E53935 and friends) and the selection colour cannot match it.
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] >= 185 && d[i] <= 212 && d[i + 1] >= 18 && d[i + 1] <= 45 && d[i + 2] >= 18 && d[i + 2] <= 45) n++;
    }
    return n;
  });

  // The user path: open the DWG through the editor's own import control.
  await page.locator('[data-r=importfile]').first().setInputFiles(path.join(FIXTURES, 'image-reference.dwg'));
  await page.waitForFunction(
    () => /image-reference\.dwg/.test(document.querySelector('#obs-cad-shell')?.innerText || ''),
    null,
    { timeout: 90000 },
  );

  await run('IMAGELIST');
  const listed = await tail();
  expect(listed, `IMAGELIST output: ${listed}`).toMatch(/IMAGELIST: 1 image reference/);
  expect(listed, `IMAGELIST output: ${listed}`).toMatch(/ceiling-tile-photo\.jpg \(missing\)/);

  // Nothing of the raster's colour can be on the canvas before it is supplied.
  const before = await redPixels();
  expect(before, 'the drawing must not paint pixels it does not have').toBeLessThan(50);

  // Supply the raster the drawing points at, through IMAGEATTACH.
  const chooser = page.waitForEvent('filechooser', { timeout: 20000 });
  await run('IMAGEATTACH');
  (await chooser).setFiles(path.join(FIXTURES, 'ceiling-tile-photo.jpg'));
  await page.waitForFunction(
    () => /IMAGEATTACH: 1 raster loaded/.test(document.querySelector('#obs-cad-shell')?.innerText || ''),
    null,
    { timeout: 30000 },
  );

  await run('IMAGELIST');
  const after = await tail();
  expect(after, `IMAGELIST after IMAGEATTACH: ${after}`).toMatch(/ceiling-tile-photo\.jpg \(supplied\)/);
  expect(after, `status line after IMAGEATTACH: ${after}`).toMatch(/every image reference in this drawing now draws/);

  // And the pixels are on the canvas.
  await run('ZOOM E');
  await page.waitForTimeout(600);
  const afterAttach = await redPixels();
  expect(afterAttach, `the supplied raster must be drawn inside its frame (was ${before} before IMAGEATTACH)`).toBeGreaterThan(before + 500);

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
