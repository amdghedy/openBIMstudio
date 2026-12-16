import { test, expect } from '@playwright/test';

/**
 * A dimension style saved with the drawing comes back when the drawing does.
 *
 * #823 made the writer carry the DIMSTYLE table even when the drawing holds no
 * dimensions, and the reader has always parsed that table. What was missing is
 * the import path: a drawing brought in through the file input never seeded the
 * editor's style list, so a style saved with heads dot reopened as the stock
 * tick. The round trip a user actually performs is exactly this one.
 */

// A drawing with no dimensions and one DIMSTYLE: ISO-25, arrowheads _Dot.
const one = [
  '0', 'SECTION', '2', 'TABLES',
  '0', 'TABLE', '2', 'DIMSTYLE', '5', 'A1', '100', 'AcDbSymbolTable', '70', '1',
  '0', 'DIMSTYLE', '105', 'A2', '100', 'AcDbSymbolTableRecord', '100', 'AcDbDimStyleTableRecord',
  '2', 'ISO-25', '70', '0', '140', '2.5', '41', '2.5', '271', '2', '5', '_Dot',
  '0', 'ENDTAB',
  '0', 'TABLE', '2', 'BLOCK_RECORD', '5', 'A3', '100', 'AcDbSymbolTable', '70', '1',
  '0', 'BLOCK_RECORD', '5', 'A4', '100', 'AcDbSymbolTableRecord', '100', 'AcDbBlockTableRecord', '2', '_Dot',
  '0', 'ENDTAB',
  '0', 'ENDSEC',
  '0', 'SECTION', '2', 'ENTITIES',
  '0', 'LINE', '8', '0', '10', '0', '20', '0', '30', '0', '11', '100', '21', '0', '31', '0',
  '0', 'ENDSEC',
  '0', 'EOF',
].join('\n');

test('2D editor: a dimension style saved with the drawing reads back with the drawing', async ({ page }) => {
  test.setTimeout(150000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || e)));
  await page.goto('/');
  await page.locator('button:has-text("New drawing")').first().click();
  const cmd = page.locator('[data-r=cmd]:visible').first();
  await cmd.waitFor({ timeout: 30000 });
  const hist = async () => page.locator('[data-r=cmdhist]').first().innerText();
  const run = async (c: string) => { await cmd.fill(c); await cmd.press('Enter'); await page.waitForTimeout(250); };

  await page.locator('[data-r=importfile]').first().setInputFiles({ name: 'dimstyle-readback.dxf', mimeType: 'text/plain', buffer: Buffer.from(one) });
  await expect.poll(hist, { timeout: 20000 }).toMatch(/IMPORT: merged dimstyle-readback\.dxf/);

  await run('DIMSTYLE ?');
  await expect.poll(hist, { timeout: 10000 }).toMatch(/\*? ?ISO-25: .*heads dot/);
  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
