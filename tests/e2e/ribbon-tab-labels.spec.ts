import { test, expect } from '@playwright/test';

// The ribbon tab row used to read as a mix: File / Architecture / Structure were
// translated while Home / Systems / Parametric / Collaborate / Output stayed
// English, because those five were never added to the dictionaries. Pseudo mode
// makes that visible: every tab that reaches the pipeline is accented and
// bracketed. "X Dim" is a product name and stays plain on purpose.
test('ribbon tab row translates as one piece in pseudo mode', async ({ page }) => {
  test.setTimeout(180000);
  await page.goto('/?locale=xx-PS');
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 120000 });
  await page.locator('#obs-hero-3d').click();
  await expect(page.locator('.obs-home')).not.toHaveClass(/is-open/, { timeout: 90000 });
  await page.waitForTimeout(3000);
  const tabs = await page.evaluate(() => Array.from(document.querySelectorAll('.obs-ribbon__tab')).map((t) => t.textContent.trim()));
  console.log('TABS ' + JSON.stringify(tabs));
  const plain = tabs.filter((t) => !t.includes('⟦') && t !== 'X Dim');
  console.log('PLAIN ' + JSON.stringify(plain));
  expect(plain).toEqual([]);
});
