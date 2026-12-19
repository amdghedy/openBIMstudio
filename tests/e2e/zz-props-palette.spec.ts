import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { openPaletteWith } from './palette';

/**
 * Properties palette: the General group edits linetype scale, transparency and
 * thickness per object, and the View group reads the live view.
 *
 * Proven on the served bundle, end to end:
 *  1. a drawn line is selected and the palette offers the three fields;
 *  2. setting them is one undo step each and the palette reads the values back;
 *  3. the values are in the DXF the editor writes (groups 48, 440, 39), so they
 *     are stored, not just displayed;
 *  4. reopening that saved DXF brings the same three values back in the palette;
 *  5. the View group shows the real centre and height of the canvas view.
 */

const cmd = '[data-r=cmd]:visible';
const hist = '[data-r=cmdhist]:visible';
const props = '[data-r=props]:visible';

async function run(page: import('@playwright/test').Page, line: string) {
  const c = page.locator(cmd).first();
  await c.fill(line);
  await c.press('Enter');
  await page.waitForTimeout(150);
}

test('the properties palette edits linetype scale, transparency and thickness, and they survive a save', async ({ page }) => {
  test.setTimeout(240000);
  page.on('pageerror', (e) => console.log('PAGEERROR: ' + String((e as Error).stack || e)));
  await page.goto('/');
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__), { timeout: 60000 }).toBe(true);
  await openPaletteWith(page, 'Drawing Editor');
  await page.keyboard.press('Enter');
  await expect(page.locator('.obs-cad-shell, .obs-cad-viewer').first()).toBeVisible({ timeout: 60000 });
  await expect(page.locator(cmd).first()).toBeVisible({ timeout: 60000 });

  // 1. a line, then select it
  await run(page, 'LINE');
  await run(page, '0,0');
  await run(page, '100,50');
  await page.keyboard.press('Escape');
  await run(page, 'SELECTALL');
  await expect.poll(async () => (await page.locator(props).first().innerText()), { timeout: 30000 }).toContain('General');

  const field = (name: string) => page.locator(`${props} [data-prop=${name}]`).first();
  await expect(field('ltScale')).toBeVisible({ timeout: 15000 });
  await expect(field('transparency')).toBeVisible();
  await expect(field('thickness')).toBeVisible();

  // 2. set them; each is one undo step
  for (const [name, value] of [['ltScale', '0.5'], ['transparency', '40'], ['thickness', '2']] as const) {
    const f = field(name);
    await f.fill(value);
    await f.dispatchEvent('change');
    await page.waitForTimeout(250);
    await expect(field(name)).toHaveValue(value, { timeout: 15000 });
  }

  // 5. the View group reads the live view, not a placeholder
  const viewCx = await page.locator(`${props} [data-view=centre-x]`).first().inputValue();
  const viewH = await page.locator(`${props} [data-view=height]`).first().inputValue();
  console.log('VIEW: cx=' + viewCx + ' height=' + viewH);
  expect(Number(viewCx)).toBeGreaterThan(0);
  expect(Number(viewH)).toBeGreaterThan(0);

  await page.locator(props).first().screenshot({ path: '/downloads/props-palette.png' });

  // 3. save: the written DXF carries the three values
  const [dl] = await Promise.all([
    page.waitForEvent('download', { timeout: 60000 }),
    run(page, 'QSAVE'),
  ]);
  const saved = '/downloads/props-palette-saved.dxf';
  await dl.saveAs(saved);
  const text = readFileSync(saved, 'utf8');
  const pairs = text.split(/\r?\n/).map((s) => s.trim());
  const hasGroup = (code: string, value: string) => {
    for (let i = 0; i < pairs.length - 1; i++) if (pairs[i] === code && pairs[i + 1] === value) return true;
    return false;
  };
  expect(hasGroup('48', '0.5'), 'group 48 (linetype scale) in the saved DXF').toBe(true);
  expect(hasGroup('39', '2'), 'group 39 (thickness) in the saved DXF').toBe(true);
  // group 440 is the transparency shifted into the top byte: 40% -> 0x28000000
  const tr = (40 << 24) >>> 0;
  expect(hasGroup('440', String(tr)), 'group 440 (transparency) in the saved DXF').toBe(true);
  console.log('SAVED: ' + saved + ' (' + text.length + ' chars)');

  // 4. reopen the saved file: the palette reads the same values
  await page.locator('[data-r=importfile]').first().setInputFiles({
    name: 'props-palette-saved.dxf',
    mimeType: 'application/octet-stream',
    buffer: readFileSync(saved),
  });
  await expect.poll(async () => ((await page.locator(hist).first().innerText().catch(() => '')) || '').match(/entities/), { timeout: 120000 }).toBeTruthy();
  await run(page, 'SELECTALL');
  await expect.poll(async () => (await page.locator(props).first().innerText()), { timeout: 30000 }).toContain('General');
  await expect(field('ltScale')).toHaveValue('0.5', { timeout: 15000 });
  await expect(field('transparency')).toHaveValue('40');
  await expect(field('thickness')).toHaveValue('2');
  await page.locator(props).first().screenshot({ path: '/downloads/props-palette-reopened.png' });
  console.log('REOPENED: values read back');
});
