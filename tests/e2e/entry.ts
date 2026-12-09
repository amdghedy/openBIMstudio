import { expect, type Page } from '@playwright/test';

/**
 * Enter a workspace from the landing screen under the queued-entry contract.
 *
 * The app promises two things: a click taken while it is still booting is
 * acknowledged on screen at once ("Opening ..."), and the workspace opens when
 * boot reports ready. Both halves are asserted here against state the app owns
 * (`data-obs-home`, the booting note), so a dead card fails immediately and a
 * slow boot is waited for on the app's own signal rather than a fixed number.
 */
export async function enterWorkspaceFromLanding(
  page: Page,
  cardSelector: string,
  opts: { domClick?: boolean } = {},
): Promise<void> {
  const card = page.locator(cardSelector);
  await expect(card).toBeVisible({ timeout: 90000 });
  const wasReady = await page.evaluate(() => document.documentElement.dataset.obsHome === 'ready');
  if (opts.domClick) await card.evaluate((el: HTMLElement) => el.click());
  else await card.click();

  if (!wasReady) {
    // Half one: the click was taken during boot and the screen says so. Either
    // the note is up, or boot finished so fast that the entry already ran.
    await expect(async () => {
      const note = await page.locator('.obs-home [data-home-booting-note]').textContent().catch(() => null);
      const closed = (await page.locator('.obs-home.is-open').count()) === 0;
      expect(closed || /Opening/.test(note ?? ''), 'a click during boot must be acknowledged').toBe(true);
    }).toPass({ timeout: 2000 });
  }

  // Half two: entry runs off the app's ready signal. Wait for that state; a
  // boot that reports failure fails here rather than being waited out.
  await page.waitForFunction(
    () => {
      const s = document.documentElement.dataset.obsHome;
      return s === 'ready' || s === 'failed';
    },
    undefined,
    { timeout: 120000 },
  );
  const state = await page.evaluate(() => document.documentElement.dataset.obsHome);
  expect(state, 'boot must reach ready rather than report failure').toBe('ready');
  await expect(page.locator('.obs-home.is-open')).toHaveCount(0, { timeout: 15000 });
}
