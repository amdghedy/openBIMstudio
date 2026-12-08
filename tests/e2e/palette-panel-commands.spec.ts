import { test, expect, type Page } from '@playwright/test';

/**
 * Palette panel commands — the entry point most of the product is reached
 * through, proven end to end.
 *
 * Why this spec exists: the panels table in `src/features/command-palette.ts`
 * runs `services.tryUse(key)?.toggle()`. Panels that are exposed only on
 * `ctx.features` resolved to null there, so the palette closed, the command
 * "ran", and nothing happened — the System Browser was unreachable from the
 * palette that way. A sweep also reported that Enter merely closed the palette.
 * Both are pinned here, against the real app: the row must exist, Enter must
 * execute it, and the panel must actually open.
 */

async function enterPlatform(page: Page): Promise<void> {
  await page.goto('/');
  await page.locator('#obs-hero-3d').click({ timeout: 30000 });
  await expect(page.locator('.obs-home.is-open')).toHaveCount(0, { timeout: 15000 });
  await expect(page.locator('.obs-ribbon')).toBeVisible({ timeout: 30000 });
}

/** Open the palette, type a query, and press Enter on the selected row. */
async function runFromPalette(page: Page, query: string, expectRow: string, expectAlso: string): Promise<void> {
  await page.keyboard.press('Control+p');
  const palette = page.locator('#obs-command-palette');
  await expect(palette).toBeVisible({ timeout: 15000 });
  await palette.locator('input').first().fill(query);
  await expect(palette.getByText(expectRow, { exact: false }).first()).toBeVisible({ timeout: 10000 });
  expect(await palette.innerText(), `the row for "${query}" is the one we mean`).toContain(expectAlso);
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden({ timeout: 10000 });
}

/** Measured size of a panel, so "open" means drawn and not just unflagged. */
async function panelSize(page: Page, id: string) {
  return page.evaluate((panelId) => {
    const el = document.getElementById(panelId);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height), display: getComputedStyle(el).display };
  }, id);
}

test.describe('palette panel commands', () => {
  test.setTimeout(180000);

  test('Enter on the System Browser row opens the panel', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await enterPlatform(page);

    expect(await panelSize(page, 'obs-system-browser'), 'panel starts hidden').toMatchObject({ w: 0, h: 0 });

    await runFromPalette(page, 'System Browser', 'Toggle MEP', 'System Browser');
    await expect.poll(async () => (await panelSize(page, 'obs-system-browser'))?.w ?? 0, {
      timeout: 15000,
      message: 'the System Browser panel is drawn after running its palette command',
    }).toBeGreaterThan(0);
    const size = await panelSize(page, 'obs-system-browser');
    expect(size!.display, 'panel is displayed').toBe('flex');
    // An empty project says so instead of rendering an empty tree.
    await expect(page.locator('#obs-system-browser')).toContainText(/No MEP systems detected|System Browser/);

    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('Enter on Toggle Sheets opens the sheets panel, and running it again closes it', async ({ page }) => {
    await enterPlatform(page);
    expect(await panelSize(page, 'obs-sheets-2d-panel'), 'sheets panel starts hidden').toMatchObject({ w: 0, h: 0 });

    await runFromPalette(page, 'Toggle Sheets', 'Toggle Sheets', 'Toggle Sheets');
    await expect.poll(async () => (await panelSize(page, 'obs-sheets-2d-panel'))?.w ?? 0, {
      timeout: 15000,
      message: 'the sheets panel is drawn after its palette command',
    }).toBeGreaterThan(0);

    await runFromPalette(page, 'Toggle Sheets', 'Toggle Sheets', 'Toggle Sheets');
    await expect.poll(async () => (await panelSize(page, 'obs-sheets-2d-panel'))?.w ?? 1, {
      timeout: 15000,
      message: 'the same command closes it, because it is a toggle',
    }).toBe(0);
  });
});
