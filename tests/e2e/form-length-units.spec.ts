import { test, expect, type Page } from '@playwright/test';

// US ft-in proof for the shared form: metre fields in engine dialogs follow the project unit.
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

const setLength = (page: Page, u: string) =>
  page.evaluate((unit) => { (window as any).__OBS_CTX__.features.units.setLengthUnit(unit); }, u);

test('metre dialog fields show and accept feet-inches in a US project, and stay numeric in metric', async ({ page }) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await enterAuthoring(page);

  // ── ft-in project ──
  await setLength(page, 'ft-in');
  await openRcBeam(page);
  const modal = page.locator('.obs-form-modal');
  const first3 = modal.locator('input').nth(0), second = modal.locator('input').nth(1);
  expect(await first3.getAttribute('type'), 'length field must be text in ft-in').toBe('text');
  const widthText = await first3.inputValue();
  const depthText = await second.inputValue();
  expect(widthText, 'width 0.3 m must read as feet-inches, got ' + widthText).toMatch(/'/);
  expect(depthText, 'depth 0.6 m must read as feet-inches, got ' + depthText).toMatch(/'/);
  // 0.3 m is 11.81 in: it must read as under one foot, not as a metre figure.
  expect(widthText).not.toMatch(/^0\.3/);
  // The static "m" suffix is hidden for converted fields.
  const unitSpans = await modal.locator('span').allInnerTexts();
  expect(unitSpans.filter((t) => t.trim() === 'm'), 'no "m" suffix on converted fields').toHaveLength(0);
  // Typed feet-inches is accepted and the dialog completes (design check ran, no failure toast).
  await first3.fill('1\'-0"');
  await second.fill('2\'-0"');
  await modal.locator('input').nth(2).fill('1\'-9"');
  await modal.getByRole('button', { name: 'Design Check' }).click();
  await expect(page.getByText('RC Beam Results')).toBeVisible({ timeout: 15000 });
  await page.locator('body').click({ position: { x: 5, y: 5 } }).catch(() => {});

  // ── metric project: unchanged numeric input ──
  await setLength(page, 'm');
  await page.keyboard.press('Escape');
  await openRcBeam(page);
  const m0 = page.locator('.obs-form-modal input').nth(0);
  expect(await m0.getAttribute('type'), 'metric keeps type=number').toBe('number');
  expect(await m0.inputValue()).toBe('0.3');
  const spans = await page.locator('.obs-form-modal span').allInnerTexts();
  expect(spans.some((t) => t.trim() === 'm'), 'metric keeps the "m" suffix').toBe(true);

  expect(errors.filter((e) => !/ResizeObserver/.test(e)), 'no page errors').toEqual([]);
});
