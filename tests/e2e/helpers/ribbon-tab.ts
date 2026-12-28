import type { Page } from '@playwright/test';

/**
 * Ribbon tabs are reached the way a person reaches them.
 *
 * The tab strip fits itself to the window: when the seventeen tabs do not fit,
 * the least-used ones move into a More menu (see fitRibbonTabs in
 * src/shell/ribbon.ts). A spec that clicks a tab by name therefore has to use
 * the row when the tab is on it and the menu when it is not.
 */
export async function clickRibbonTab(page: Page, name: string): Promise<void> {
  const onRow = page.locator('button.obs-ribbon__tab', { hasText: name }).first();
  if (await onRow.isVisible().catch(() => false)) {
    await onRow.click();
    return;
  }
  await page.locator('button.obs-ribbon__tab--more').click();
  await page.locator('.obs-ribbon__tabmenu-item', { hasText: name }).first().click();
}

/** True when the tab is on the row rather than in the More menu. */
export async function ribbonTabOnRow(page: Page, name: string): Promise<boolean> {
  return page.locator('button.obs-ribbon__tab', { hasText: name }).first().isVisible().catch(() => false);
}
