import { test, expect } from '@playwright/test';

/**
 * -DIMSTYLE typed at speed arrives in pieces.
 *
 * The documented form is one line: DIMSTYLE ? | DIMSTYLE <style> |
 * DIMSTYLE SET <style> <field> <value>. Typing at speed splits it - "DIMSTYLE"
 * goes in on its own, which opens the manager, and the rest arrives after it,
 * where it used to land as an unknown command. A documented feature that only
 * works when the whole line arrives at once is a trap.
 *
 * Pinned here, on the editor's own command line:
 *  1. the split after the command name works: DIMSTYLE, then SET ... ;
 *  2. a split inside the argument list keeps asking for what is still owed;
 *  3. the one-line form still works exactly as before;
 *  4. a real command typed next is released, not eaten by the open prompt.
 */

test('a split -DIMSTYLE line still reaches the style', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || e)));
  await page.goto('/');
  await page.locator('html[data-obs-home="ready"]').waitFor({ timeout: 45000 });
  await page.locator('button:has-text("New drawing")').first().click();
  const cmd = page.locator('[data-r=cmd]:visible').first();
  await cmd.waitFor({ timeout: 30000 });
  const run = async (c: string) => { await cmd.fill(c); await cmd.press('Enter'); await page.waitForTimeout(160); };
  const hist = async () => page.locator('[data-r=cmdhist]').first().innerText();

  // 1. The split he actually hits: the command name, then its arguments.
  await run('DIMSTYLE');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/DIMSTYLE: \? to list, a style name to make it current, or SET <style> <field> <value>/);
  await run('SET ISO-25 ARROW DOT');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/heads dot/);
  await expect.poll(hist, { timeout: 15000 }).not.toMatch(/Unknown command "SET ISO-25 ARROW DOT"/);

  // 2. A split inside the argument list asks for what is still owed.
  await run('DIMSTYLE SET');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/DIMSTYLE SET: <style> <field> <value>:/);
  await run('ISO-25');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/DIMSTYLE SET ISO-25: <field> <value>:/);
  await run('ARROW');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/DIMSTYLE SET ISO-25: <value>:/);
  await run('TICK');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/heads tick/);

  // 3. The one-line form is unchanged.
  await run('DIMSTYLE SET ISO-25 ARROW DOT');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/heads dot/);
  await run('DIMSTYLE ?');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/style\(s\) \(\* = current\)/);

  // 4. A command typed next is released: the prompt must not eat LINE.
  await run('DIMSTYLE');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/DIMSTYLE: \? to list/);
  await run('LINE');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/Command: LINE/);
  await expect.poll(hist, { timeout: 15000 }).not.toMatch(/no style "LINE"/);
  await page.keyboard.press('Escape');

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
