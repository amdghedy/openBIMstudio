/**
 * Embedded pictures at the converted-document boundary, with wholly synthetic
 * bytes.
 *
 * This is NOT proof that a DWG import produces these frames: it starts after
 * the reader, by handing the open document an IMAGE entity that carries an
 * embedded frame and registering a synthetic 24-bit WMF for it. From there it
 * exercises the real path - the picture registry, the player's decode, the
 * canvas draw through the frame's axes, the Images panel's states, and the
 * disposal when the document goes away.
 *
 * The picture is deliberately asymmetric (four coloured quadrants and a black
 * marker on its left edge), so a flipped or transposed draw is visible from the
 * pixels themselves rather than from a screenshot someone has to interpret.
 */
import { test, expect } from '@playwright/test';
import { openPaletteWith } from './palette';
import { syntheticWmf, SYNTHETIC_QUADRANTS } from './synthetic-wmf';

const DIGEST = 'sha256:00000000000000000000000000000000000000000000000000000000000000aa';
const HANDLE = '24d9e';

test('a synthetic embedded frame draws, reports its state, and is released', async ({ page }) => {
  test.setTimeout(180000);
  await page.goto('/');
  await page.locator('#obs-hero-3d').click({ timeout: 30000 });
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__), { timeout: 30000 }).toBe(true);
  await openPaletteWith(page, 'Drawing Editor');
  await page.keyboard.press('Enter');
  await expect(page.locator('.obs-cad-shell, .obs-cad-viewer').first()).toBeVisible({ timeout: 30000 });
  await page.waitForTimeout(1500);

  const wmf = [...syntheticWmf()];

  // Hand the open document one embedded frame and its picture. This is the
  // boundary: everything past it is the shipping code path.
  const staged = await page.evaluate(async ({ digest, handle, wmf }) => {
    const reg: any = await import('/src/modules/drawings/embedded-pictures.ts');
    const cur: any = await import('/src/modules/cad-viewer/cad-current-doc.ts');
    const held = cur.getCurrentCadDoc();
    if (!held?.doc) return { ok: false, why: 'no open document' };
    // The viewer draws from its own model entity array, not straight from
    // doc.entities, so the frame has to land where the renderer reads it.
    const target: any[] = held.getModel ? held.getModel() : held.doc.entities;
    reg.registerEmbeddedPictures(digest, new Map([[handle, { kind: 'wmf', bytes: Uint8Array.from(wmf) }]]));
    held.doc.sourceDigest = digest;
    const size = 16;
    target.push({
      type: 'IMAGE',
      layer: '0',
      position: { x: 0, y: 0 },
      u: { x: size, y: 0 },
      v: { x: 0, y: size },
      pixelSize: { w: size, h: size },
      embedded: 'wmf',
      handle,
      file: '',
    });
    // A second frame, the same picture in another place, as a nested instance
    // would arrive: it must draw too and must not be confused with the first.
    target.push({
      type: 'IMAGE',
      layer: '0',
      position: { x: size * 2, y: 0 },
      u: { x: size, y: 0 },
      v: { x: 0, y: size },
      pixelSize: { w: size, h: size },
      embedded: 'wmf',
      handle,
      file: '',
    });
    return { ok: true, entities: target.length, docEntities: held.doc.entities.length, holders: reg.embeddedPictureHolders(digest) };
  }, { digest: DIGEST, handle: HANDLE, wmf });

  expect(staged.ok, JSON.stringify(staged)).toBe(true);
  expect(staged.holders).toBe(1);

  // Redraw through the app's own command surface, then fit so the frames fill
  // enough of the canvas to read their pixels.
  // Fit first so both frames are on screen and get drawn, then open the panel
  // through the Image List door, which is the same path a user takes.
  await page.evaluate(() => (window as any).__OBS_CTX__.features.cadRun('REGEN'));
  await page.evaluate(() => (window as any).__OBS_CTX__.features.cadRun('ZOOM'));
  await page.evaluate(() => (window as any).__OBS_CTX__.features.cadRun('E'));
  await page.waitForTimeout(1200);
  const clicked = await page.evaluate(() => {
    const b = document.querySelector('[data-a=imglist]') as HTMLElement | null;
    if (!b) return false;
    b.click();
    return true;
  });
  expect(clicked).toBe(true);
  await page.waitForTimeout(400);

  const panel = await page.evaluate(() => {
    const el = document.querySelector('[data-r=images]') as HTMLElement | null;
    return el ? [...el.querySelectorAll('.lyr')].map((r) => (r as HTMLElement).innerText.replace(/\s+/g, ' ').trim()) : [];
  });
  console.log('panel:', JSON.stringify(panel));
  // Both placements carry the same handle, so they are one picture: the panel
  // lists it once, which is the point of keying by handle rather than by
  // placement.
  expect(panel.length).toBe(1);
  expect(panel[0]).toContain('embedded #24d9e');
  expect(panel[0]).toContain('drawn');
  expect(panel.some((r) => /missing/i.test(r))).toBe(false);

  // The pixels: find each quadrant's colour on the canvas and check the
  // arrangement, which is what proves the draw kept the picture's orientation.
  // The drawing canvas is WebGL2 with no preserved drawing buffer, so its own
  // readback is black. The composited screenshot is what the user actually sees,
  // and the browser can decode that PNG, so the pixels come from there.
  const shot = await page.locator('canvas').first().screenshot();
  const pixels = await page.evaluate(async ({ quads, png }) => {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = png; });
    const off = document.createElement('canvas');
    off.width = img.width; off.height = img.height;
    const g = off.getContext('2d');
    if (!g) return { ok: false, why: 'no 2d context' };
    g.drawImage(img, 0, 0);
    const { data, width, height } = g.getImageData(0, 0, off.width, off.height);
    const centroid = (rgb: number[]) => {
      let n = 0, sx = 0, sy = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (Math.abs(data[i] - rgb[0]) <= 12 && Math.abs(data[i + 1] - rgb[1]) <= 12 && Math.abs(data[i + 2] - rgb[2]) <= 12) {
          const p = i / 4;
          sx += p % width; sy += Math.floor(p / width); n++;
        }
      }
      return n ? { n, x: sx / n, y: sy / n } : null;
    };
    return {
      ok: true,
      size: { width, height },
      red: centroid((quads as any).topLeft.rgb),
      green: centroid((quads as any).topRight.rgb),
      blue: centroid((quads as any).bottomLeft.rgb),
      white: centroid((quads as any).bottomRight.rgb),
    };
  }, { quads: SYNTHETIC_QUADRANTS as any, png: 'data:image/png;base64,' + shot.toString('base64') });

  console.log('pixels:', JSON.stringify(pixels));
  expect(pixels.ok, JSON.stringify(pixels)).toBe(true);
  await page.screenshot({ path: '/downloads/wmf-synthetic-1-drawn.png' });
  for (const k of ['red', 'green', 'blue', 'white'] as const) expect((pixels as any)[k], `${k} not found on the canvas`).not.toBeNull();

  const { red, green, blue, white } = pixels as any;
  // Red is the picture's top-left, so it must sit above and left of green, and
  // left of white; blue must sit below red. A flipped or transposed draw breaks
  // these immediately.
  expect(red.x, 'red left of green').toBeLessThan(green.x);
  expect(red.y, 'red above blue').toBeLessThan(blue.y);
  expect(green.y, 'green above white').toBeLessThan(white.y);
  expect(blue.x, 'blue left of white').toBeLessThan(white.x);

  await page.screenshot({ path: '/downloads/wmf-synthetic-1-drawn.png' });

  // Disposal: a new drawing drops the document that held the pictures.
  await page.evaluate(() => (window as any).__OBS_CTX__.features.cadRun('NEW'));
  await page.waitForTimeout(1500);
  const after = await page.evaluate(async ({ digest }) => {
    const reg: any = await import('/src/modules/drawings/embedded-pictures.ts');
    return {
      holders: reg.embeddedPictureHolders(digest),
      state: reg.embeddedFrameState(digest, '24d9e', 'wmf'),
    };
  }, { digest: DIGEST });
  console.log('after NEW:', JSON.stringify(after));
  expect(after.holders).toBe(0);
  expect(after.state).toBe('needs-source');
});
