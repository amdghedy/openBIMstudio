import { test, expect } from '@playwright/test';
import { MODULE_LOAD_USER_MESSAGE } from '../../src/core/module-load-failure';

/**
 * A required chunk that did not arrive at boot must never leave a blank page.
 *
 * The entry chunk and the two boot chunks are the covered cases: the entry
 * chunk is the module script index.html loads, and the boot chunks are static
 * imports of it, so aborting the entry request is the same failure the user
 * hits when a deploy replaces the assets under an open tab.
 */
const ENTRY = /\/src\/main\.ts|\/assets\/index-[\w-]+\.js/;

test.describe('boot chunk failure', () => {
  test('entry chunk blocked: plain sentence, retry, no stack', async ({ page }) => {
    let blocked = true;
    await page.route(ENTRY, (route) => (blocked ? route.abort() : route.continue()));

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const card = page.locator('#obs-boot-failure');
    await expect(card).toBeVisible({ timeout: 30_000 });

    // The sentence the app already uses for this class of failure, word for word.
    await expect(page.locator('#obs-boot-failure-message')).toHaveText(MODULE_LOAD_USER_MESSAGE);

    // Not a blank page, and no developer detail in the user's face.
    const body = await page.evaluate(() => document.body.innerText.trim());
    expect(body.length).toBeGreaterThan(0);
    expect(body).not.toMatch(/TypeError|Cannot read propert|Uncaught|at .*\.js:\d+/);

    // Retry recovers once the chunk is reachable again.
    blocked = false;
    await page.locator('#obs-boot-failure-retry').click();
    await expect(page.locator('.obs-ribbon')).toBeVisible({ timeout: 120_000 });
    await expect(page.locator('#obs-boot-failure')).toHaveCount(0);
  });

  test('a boot step whose lazy chunk failed shows the same sentence', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.obs-ribbon')).toBeVisible({ timeout: 120_000 });
    // Drive the same path main.ts uses for a step failure.
    await page.evaluate(() => {
      const guard = (window as any).__OBS_BOOT_GUARD__;
      guard.fail();
    });
    await expect(page.locator('#obs-boot-failure-message')).toHaveText(MODULE_LOAD_USER_MESSAGE);
    await expect(page.locator('#obs-boot-failure-retry')).toBeVisible();
  });
});
