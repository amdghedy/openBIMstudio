import { test, expect } from '@playwright/test';

/**
 * Space is Enter, and the rest of the line belongs to the command.
 *
 * Typing `HATCH ANSI31 1 0` at human speed used to split: the space ran HATCH
 * and cleared the field, then the arguments arrived as an unknown command. The
 * line that follows a bare command now hands its text to that command, so a
 * documented one-line form works whether it is typed or set in one go.
 */
test('a command typed with its arguments is one command, not a command plus an unknown one', async ({ page }) => {
  test.setTimeout(120000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || e)));
  await page.goto('/');
  await page.locator('html[data-obs-home="ready"]').waitFor({ timeout: 45000 });
  await page.locator('button:has-text("New drawing")').first().click();
  const cmd = page.locator('[data-r=cmd]:visible').first();
  await cmd.waitFor({ timeout: 30000 });
  const hist = async () => page.locator('[data-r=cmdhist]').first().innerText();

  // Something to hatch, typed one line at a time.
  for (const line of ['RECTANG', '10,10', '110,70']) {
    await cmd.click();
    await cmd.fill('');
    await page.keyboard.type(line, { delay: 30 });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
  }

  // The whole line, character by character: the space must not swallow it.
  await cmd.click();
  await cmd.fill('');
  await page.keyboard.type('HATCH ANSI31 2 30', { delay: 40 });
  await page.keyboard.press('Enter');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/HATCH: ANSI31 scale 2 angle 30° — pick inside an enclosed area/);
  await expect.poll(hist, { timeout: 15000 }).not.toMatch(/Unknown command "ANSI31 2 30"/);

  // And it really is armed with those arguments: the pick hatches with them.
  await cmd.click();
  await cmd.fill('60,40');
  await page.keyboard.press('Enter');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/HATCH: ANSI31 scale 2 angle 30° — boundary from the enclosing object/);
  await page.keyboard.press('Escape');

  // A no-argument command is unaffected: LINE still starts on the space alone.
  await cmd.click();
  await cmd.fill('');
  await page.keyboard.type('LINE', { delay: 30 });
  await page.keyboard.press(' ');
  await page.waitForTimeout(300);
  await expect.poll(hist, { timeout: 15000 }).toMatch(/LINE/);
  await page.keyboard.press('Escape');

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
