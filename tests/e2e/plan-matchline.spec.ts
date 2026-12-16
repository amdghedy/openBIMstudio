import { expect, test } from '@playwright/test';
import { enterWorkspaceFromLanding } from './entry';
import { openPaletteWith } from './palette';

/**
 * Matchline: create ML-1 — a heavy dashed line with a label at each end, and
 * it is still there after a reload.
 *
 * Batch 0c removed this row because the object it built never reached a scene.
 * The replacement places a saved record: the plan canvas draws the dashes and
 * the A/B labels from it, the view scene maps them onto the annotation layer,
 * and the record goes to storage, so a placed matchline survives a reload.
 *
 * Proven here on the production bundle:
 *  1. the row places ML-1 across the model and reports its length and labels;
 *  2. the plan draws the dashed line and both labels;
 *  3. a full page reload brings the matchline back, still drawn;
 *  4. it is annotation: the element count never changes.
 */

const MATCHLINE_COLOR = '#7c2d12';

async function matchlines(page: import('@playwright/test').Page) {
  return page.evaluate((color) => {
    const svg = document.querySelector('.obs-plan-overlay svg');
    if (!svg) return { lines: 0, labels: [] as string[] };
    const lines = [...svg.querySelectorAll('polyline')]
      .filter((p) => p.getAttribute('stroke') === color).length;
    const labels = [...svg.querySelectorAll('text')]
      .filter((t) => t.getAttribute('fill') === color)
      .map((t) => (t.textContent || '').trim());
    return { lines, labels };
  }, MATCHLINE_COLOR);
}

test('matchline: placed, drawn with its labels, and still there after a reload', async ({ page }, testInfo) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || e)));

  await page.goto('/');
  await enterWorkspaceFromLanding(page, '.obs-workspace-card[data-workspace="authoring"]');
  await page.waitForFunction(() => !!(window as any).__OBS_CTX__?.features?.authoring, null, { timeout: 60000 });

  // A wall so there is something to span, and a clean slate.
  await page.evaluate(async () => {
    const a = (window as any).__OBS_CTX__.features.authoring;
    await a.createElementByType('wall', { start: [0, 0], end: [10, 0] });
    await a.createElementByType('wall', { start: [0, 6], end: [10, 6] });
  });
  const elementsBefore = await page.evaluate(() => (window as any).__OBS_CTX__.features.authoring.getElements().length);

  const ribbon = page.locator('.obs-ribbon');
  await ribbon.getByRole('button', { name: 'View', exact: true }).click();
  await ribbon.getByRole('button', { name: 'Plan', exact: true }).first().click();
  await expect(page.locator('.obs-plan-overlay')).toBeVisible({ timeout: 15000 });
  await page.waitForFunction(() => document.querySelectorAll('.obs-plan-overlay svg *').length > 10, null, { timeout: 60000 });

  // 1. The row places it and reports the length and both labels.
  await page.evaluate(() => {
    (window as any).__toasts = [];
    window.addEventListener('obs-toast', (e: any) => (window as any).__toasts.push(String(e.detail?.message ?? '')));
  });
  await openPaletteWith(page, 'Matchline: create ML-1');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await matchlines(page)).lines, { timeout: 30000 }).toBe(1);
  const toast = await page.evaluate(() => ((window as any).__toasts as string[]).slice(-1)[0] ?? '');
  expect(toast).toMatch(/Matchline ML-1 placed \(\d+\.\d m, labels A\/B\)/);

  // 2. The dashes and both labels are on the plan.
  const drawn = await matchlines(page);
  expect(drawn.labels.sort()).toEqual(['A', 'B']);
  await page.locator('.obs-plan-overlay').screenshot({ path: '../e2e-art/matchline-placed.png' }).catch(() => {});

  // 3. It is annotation: nothing was added to the model.
  const elementsAfter = await page.evaluate(() => (window as any).__OBS_CTX__.features.authoring.getElements().length);
  expect(elementsAfter, 'the matchline entered the element count').toBe(elementsBefore);

  // 4. A reload brings it back from storage.
  await page.reload();
  await enterWorkspaceFromLanding(page, '.obs-workspace-card[data-workspace="authoring"]');
  await page.waitForFunction(() => !!(window as any).__OBS_CTX__?.features?.authoring, null, { timeout: 60000 });
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('obs.matchlines.v1') || '[]'));
  expect(saved.length, 'the matchline was not saved').toBe(1);
  expect(saved[0].id).toBe('ML-1');
  // After a reload the ribbon is a fresh instance; open the plan through the
  // same API the ribbon calls so the check is about the saved record, not
  // about which button was where.
  await page.evaluate(() => {
    const pv = (window as any).__OBS_CTX__.features.planView;
    // The plan may already be open from the restored dock state: only toggle
    // when it is closed, or this check would close it and see nothing.
    if (!pv.isVisible()) pv.toggle();
  });
  await expect(page.locator('.obs-plan-overlay')).toBeVisible({ timeout: 20000 });
  await page.waitForFunction(() => document.querySelectorAll('.obs-plan-overlay svg *').length > 10, null, { timeout: 60000 });
  await expect.poll(async () => (await matchlines(page)).lines, { timeout: 30000 }).toBe(1);
  const afterReload = await matchlines(page);
  expect(afterReload.labels.sort(), `labels after reload: ${JSON.stringify(afterReload.labels)}`).toEqual(['A', 'B']);
  await page.locator('.obs-plan-overlay').screenshot({ path: '../e2e-art/matchline-reloaded.png' }).catch(() => {});

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
