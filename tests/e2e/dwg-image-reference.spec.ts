import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';

// Playwright runs from the repository root; the fixtures sit beside the spec.
const FIXTURES = path.join(process.cwd(), 'tests', 'fixtures');

/**
 * A DWG that references a raster image, on both ways a user gets one open.
 *
 * A DWG never carries pixels: it carries the raster's path and the placement,
 * and the viewer can only draw it once the file itself is supplied. The
 * fixture is a real AC1027 DWG written by the app's own writer from the
 * invented image-reference drawing (scripts/make-image-dwg-fixture.mjs).
 *
 * The raster supplied here is solid #C81E1E, which is what makes the last
 * check mean something: the pixels on the canvas can only have come from that
 * file, and nothing of that colour is on the canvas before it is supplied.
 *
 * Two tests, because the two paths into the editor are different code:
 *   - the import control inside an open drawing (merge into what is there);
 *   - the home screen's own 2D open, which is how a user opens his DWG and
 *     which prints "Loaded: <file> (n entities, ...)".
 */
const redPixels = (page: Page) => page.evaluate(() => {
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

const shellText = (page: Page) => page.evaluate(
  () => (document.querySelector('#obs-cad-shell')?.innerText || '').replace(/\s+/g, ' '),
);

const run = async (page: Page, line: string) => {
  await page.evaluate((x) => (window as any).__OBS_CTX__.features.cadRun(x), line);
  await page.waitForTimeout(600);
};

/** Supply the raster through IMAGEATTACH, the command the drawing asks for. */
const attachRaster = async (page: Page) => {
  const chooser = page.waitForEvent('filechooser', { timeout: 20000 });
  await run(page, 'IMAGEATTACH');
  (await chooser).setFiles(path.join(FIXTURES, 'ceiling-tile-photo.jpg'));
  await page.waitForFunction(
    () => /IMAGEATTACH: bound ceiling-tile-photo\.jpg/.test(document.querySelector('#obs-cad-shell')?.innerText || ''),
    null,
    { timeout: 30000 },
  );
};

test('imported into an open drawing: the reference is listed, the raster binds and draws', async ({ page }) => {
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

  await page.locator('[data-r=importfile]').first().setInputFiles(path.join(FIXTURES, 'image-reference.dwg'));
  await page.waitForFunction(
    () => /image-reference\.dwg/.test(document.querySelector('#obs-cad-shell')?.innerText || ''),
    null,
    { timeout: 90000 },
  );

  await run(page, 'IMAGELIST');
  const listed = await shellText(page);
  expect(listed, `IMAGELIST output: ${listed}`).toMatch(/IMAGELIST: 1 image reference/);
  expect(listed, `IMAGELIST output: ${listed}`).toMatch(/ceiling-tile-photo\.jpg \(missing\)/);

  const before = await redPixels(page);
  expect(before, 'the drawing must not paint pixels it does not have').toBeLessThan(50);

  await attachRaster(page);

  await run(page, 'IMAGELIST');
  const after = await shellText(page);
  expect(after, `IMAGELIST after IMAGEATTACH: ${after}`).toMatch(/ceiling-tile-photo\.jpg \(supplied\)/);
  expect(after, `status line after IMAGEATTACH: ${after}`).toMatch(/every image reference in this drawing now draws/);

  await run(page, 'ZOOM E');
  await page.waitForTimeout(600);
  const drawn = await redPixels(page);
  expect(drawn, `the supplied raster must be drawn inside its frame (was ${before} before IMAGEATTACH)`).toBeGreaterThan(before + 500);

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});

test('opened from the home screen: the reference is listed, the raster binds and draws', async ({ page }) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || '')));

  await page.goto('/');
  await page.locator('html[data-obs-home="ready"]').waitFor({ timeout: 45000 });

  // The way a user opens his own DWG: the home screen's 2D open.
  const chooser = page.waitForEvent('filechooser', { timeout: 20000 });
  await page.click('#obs-2d-open');
  (await chooser).setFiles(path.join(FIXTURES, 'image-reference.dwg'));
  await page.waitForFunction(
    () => /Loaded: image-reference\.dwg/.test(document.querySelector('#obs-cad-shell')?.innerText || ''),
    null,
    { timeout: 90000 },
  );

  await run(page, 'IMAGELIST');
  const listed = await shellText(page);
  expect(listed, `IMAGELIST output: ${listed}`).toMatch(/IMAGELIST: 1 image reference/);
  expect(listed, `IMAGELIST output: ${listed}`).toMatch(/ceiling-tile-photo\.jpg \(missing\)/);

  const before = await redPixels(page);
  expect(before, 'the drawing must not paint pixels it does not have').toBeLessThan(50);

  await attachRaster(page);

  await run(page, 'IMAGELIST');
  const after = await shellText(page);
  expect(after, `IMAGELIST after IMAGEATTACH: ${after}`).toMatch(/ceiling-tile-photo\.jpg \(supplied\)/);

  await run(page, 'ZOOM E');
  await page.waitForTimeout(600);
  const drawn = await redPixels(page);
  expect(drawn, `the supplied raster must be drawn inside its frame (was ${before} before IMAGEATTACH)`).toBeGreaterThan(before + 500);

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
