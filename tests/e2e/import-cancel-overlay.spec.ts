import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * The import overlay must stay up, and offer Cancel, for the whole import.
 *
 * Live defect this covers (measured on the deployed build): the import queue
 * opens one long run — begin("Linking IFC · N file(s)…", { cancellable }) —
 * and the per-file prepare opens a short one inside it. The inner finish()
 * used to close the overlay 1 ms into the import, so the queue ran with no
 * overlay on screen and the Cancel button was unreachable: a slow or wedged
 * conversion could only be escaped by reloading the page.
 *
 * Three copies of the 2.3 MB fixture keep the queue busy for a few seconds on
 * a loaded runner, which is enough to observe the overlay and press Cancel.
 */

const IFC = readFileSync(join(__dirname, '..', '..', 'bench', 'fixtures', 'large.ifc')).toString('base64');
const COPIES = 3;

async function enterPlatform(page: Page): Promise<void> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await page.locator('#obs-hero-3d').click({ timeout: 60000 });
      break;
    } catch (e) {
      if ((await page.locator('.obs-home.is-open').count()) === 0) break;
      if (attempt === 1) throw e;
      await page.waitForTimeout(5000);
    }
  }
  await expect(page.locator('.obs-home.is-open')).toHaveCount(0, { timeout: 15000 });
}

const overlayState = (page: Page) =>
  page.evaluate(() => {
    const ov = document.getElementById('obs-app-loader');
    const btn = ov?.querySelector('button');
    return {
      display: ov ? ov.style.display : 'absent',
      text: (ov?.textContent ?? '').replace(/\s+/g, ' ').trim(),
      cancelVisible: !!btn && btn.style.display !== 'none' && btn.getBoundingClientRect().width > 0,
      cancelText: btn?.textContent?.trim() ?? '',
    };
  });

test('the import overlay stays up with a working Cancel while the queue runs', async ({ page }) => {
  test.setTimeout(300000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/');
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30000 });
  await enterPlatform(page);
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__?.fragments), { timeout: 30000 }).toBe(true);

  await page.evaluate(
    ({ b64, copies }) => {
      const bin = atob(b64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const dt = new DataTransfer();
      for (let i = 0; i < copies; i++) {
        dt.items.add(new File([arr], i === 0 ? 'cancel-a.ifc' : `cancel-${i + 1}.ifc`, { type: 'application/octet-stream' }));
      }
      const host = (window as any).__OBS_CTX__.rightHost as HTMLElement;
      host.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    },
    { b64: IFC, copies: COPIES },
  );

  // The overlay must reach the screen and offer Cancel while the queue runs.
  await expect
    .poll(async () => {
      const s = await overlayState(page);
      return s.display === 'flex' && s.cancelVisible;
    }, { timeout: 90000, intervals: [100, 200, 500, 1000] })
    .toBe(true);
  const live = await overlayState(page);
  expect(live.cancelText).toMatch(/cancel/i);
  expect(live.text).toMatch(/IFC/i);

  // The button must also be the element that receives the click: while the
  // shell is frozen, a pointer-events:none inherited from <body> left the
  // button painted but unhittable.
  const centre = await page.evaluate(() => {
    const btn = document.getElementById('obs-app-loader')?.querySelector('button');
    const b = btn?.getBoundingClientRect();
    if (!b) return null;
    const x = Math.round(b.x + b.width / 2);
    const y = Math.round(b.y + b.height / 2);
    return { x, y, hitsButton: document.elementFromPoint(x, y) === btn };
  });
  expect(centre, 'the Cancel button must have a box').not.toBeNull();
  expect(centre!.hitsButton, 'a click at the Cancel button centre must hit the button').toBe(true);

  // Pressing it cancels the import and closes the overlay. A raw mouse click at
  // the measured centre, because Playwright's actionability loop starves while
  // the import saturates the main thread.
  await page.mouse.click(centre!.x, centre!.y);
  await expect
    .poll(async () => (await overlayState(page)).display, { timeout: 60000, intervals: [100, 250, 500] })
    .not.toBe('flex');

  // The queue is marked cancelled (not wedged) and the shell responds again.
  const rows = await page.evaluate(() =>
    [...document.querySelectorAll('[data-uid]')].map((r) => (r.textContent ?? '').replace(/\s+/g, ' ').trim()),
  );
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.some((t) => /cancel/i.test(t))).toBe(true);
  expect(await page.evaluate(() => document.body.style.pointerEvents || '')).not.toBe('none');
  expect(await page.evaluate(() => document.documentElement.style.cursor || '')).not.toBe('progress');
  expect(errors).toEqual([]);
});
