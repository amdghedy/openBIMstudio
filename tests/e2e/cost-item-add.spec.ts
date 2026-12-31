/**
 * The Cost Items tab's "Add cost item" button has to add a cost item.
 *
 * It did not: renderItems appended the button and then did
 * `body.innerHTML += <empty-state note>`, and assigning innerHTML re-parses the
 * body, so the button came back from the parser with no click handler. The one
 * case where the button is the only way forward - an empty list - was the case
 * where it did nothing, and the take-off could never show a quantity because a
 * quantity needs a cost item's unit.
 *
 * This spec drives the user's path: open the 5D Cost panel, go to Cost Items,
 * click Add cost item, and require a row to appear with editable fields.
 */
import { expect, test } from '@playwright/test';

test('Add cost item adds a row you can edit', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || e)));
  await page.goto('/');
  await page.locator('html[data-obs-home="ready"]').waitFor({ timeout: 45000 });
  await page.locator('.obs-workspace-card[data-workspace="authoring"]').first().click().catch(() => {});
  await page.waitForTimeout(4000);

  // View > Quantities opens the 5D Cost panel.
  await page.locator('.obs-ribbon__tab[data-tab="view"]').click().catch(() => {});
  await page.waitForTimeout(400);
  await page.locator('button.obs-rb[aria-label="Quantities"]:visible').first().click();
  await page.waitForTimeout(2500);

  // The panel is open and the items tab is empty.
  await page.getByRole('button', { name: 'Cost Items', exact: true }).click();
  await expect(page.getByText(/No cost items yet/i).first()).toBeVisible({ timeout: 8000 });

  // The button must carry a handler, not just exist: the bug was a button that
  // looked right and did nothing.
  const wired = await page.evaluate(() => {
    const vis = (el: Element) => !!(el as HTMLElement).getClientRects().length;
    const btn = [...document.querySelectorAll('button')].filter((x) => vis(x) && /Add cost item/i.test(x.textContent || ''))[0];
    return !!btn && typeof (btn as HTMLButtonElement).onclick === 'function';
  });
  expect(wired, 'the Add cost item button has a click handler').toBe(true);

  await page.getByRole('button', { name: /Add cost item/i }).click();

  // A row appears with the fields a cost item needs, and the empty state is gone.
  await expect(page.getByText(/No cost items yet/i)).toHaveCount(0, { timeout: 8000 });
  await expect(page.getByText(/New cost item/i).first()).toBeVisible({ timeout: 8000 });
  const rowInputs = await page.evaluate(() => {
    const vis = (el: Element) => !!(el as HTMLElement).getClientRects().length;
    return [...document.querySelectorAll('input')].filter((i) => vis(i) && /^C-\d+$/.test(i.value)).length;
  });
  expect(rowInputs, 'the new row has its code field').toBeGreaterThan(0);

  expect(errors, 'no page errors while adding a cost item').toEqual([]);
});
