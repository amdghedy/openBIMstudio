import { test, expect, type Page } from '@playwright/test';

// US imperial proof for the shared form: metre fields in engine dialogs follow the project unit.
// Drives the REAL UI: Analyze tab → "RC Beam" dialog (fields Width b / Depth h / Effective depth d are metre fields).
//   - project in ft-in → fields are text, show feet-and-inches, have no "m" suffix; typing 12" is accepted
//   - project in metres → the legacy numeric input (type=number, value 0.3, "m" suffix) is unchanged
// Run: npx playwright test tests/e2e/form-length-units.spec.ts --project=chromium

async function enterAuthoring(page: Page): Promise<void> {
  await page.goto('/');
  const card = page.locator('.obs-workspace-card[data-workspace="authoring"]');
  await expect(card).toBeVisible({ timeout: 90000 });
  await card.click();
  await expect(page.locator('.obs-home.is-open')).toHaveCount(0, { timeout: 15000 });
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 90000 });
}

async function openRcBeam(page: Page): Promise<void> {
  await page.locator('button.obs-ribbon__tab[data-tab="analyze"]').click();
  await page.waitForTimeout(350);
  await page.getByRole('button', { name: 'RC Beam', exact: true }).first().click();
  await expect(page.locator('.obs-form-modal')).toBeVisible({ timeout: 15000 });
}

// ctx.features.units exposes setSystem only (no preset selects ft-in), so the browser proof uses imperial-ft (decimal feet).
const setSystem = (page: Page, sys: string) =>
  page.evaluate((s) => { (window as any).__OBS_CTX__.features.units.setSystem(s); }, sys);

test('metre dialog fields show and accept feet in an imperial project, and stay numeric in metric', async ({ page }) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await enterAuthoring(page);

  // ── imperial project ──
  await setSystem(page, 'imperial-ft');
  await openRcBeam(page);
  const modal = page.locator('.obs-form-modal');
  const first3 = modal.locator('input').nth(0), second = modal.locator('input').nth(1);
  expect(await first3.getAttribute('type'), 'length field must be text in an imperial project').toBe('text');
  const widthText = await first3.inputValue();
  const depthText = await second.inputValue();
  // 0.3 m = 0.9843 ft and 0.6 m = 1.9685 ft, each with a feet unit; never the metre figure.
  expect(widthText, 'width 0.3 m must read in feet, got ' + widthText).toMatch(/^0\.984\d* ft$/);
  expect(depthText, 'depth 0.6 m must read in feet, got ' + depthText).toMatch(/^1\.968\d* ft$/);
  // The static "m" suffix is hidden for converted fields.
  const unitSpans = await modal.locator('span').allInnerTexts();
  expect(unitSpans.filter((t) => t.trim() === 'm'), 'no "m" suffix on converted fields').toHaveLength(0);
  // Typed feet-inches is accepted and the dialog completes (design check ran, no failure toast).
  await first3.fill('1 ft');
  await second.fill('2 ft');
  await modal.locator('input').nth(2).fill('21 in');
  await modal.getByRole('button', { name: 'Design Check' }).click();
  await expect(page.getByText('RC Beam Results')).toBeVisible({ timeout: 15000 });
  await page.locator('body').click({ position: { x: 5, y: 5 } }).catch(() => {});

  // ── metric project: unchanged numeric input ──
  await setSystem(page, 'metric-m');
  await page.keyboard.press('Escape');
  await openRcBeam(page);
  const m0 = page.locator('.obs-form-modal input').nth(0);
  expect(await m0.getAttribute('type'), 'metric keeps type=number').toBe('number');
  expect(await m0.inputValue()).toBe('0.3');
  const spans = await page.locator('.obs-form-modal span').allInnerTexts();
  expect(spans.some((t) => t.trim() === 'm'), 'metric keeps the "m" suffix').toBe(true);

  expect(errors.filter((e) => !/ResizeObserver/.test(e)), 'no page errors').toEqual([]);
});
