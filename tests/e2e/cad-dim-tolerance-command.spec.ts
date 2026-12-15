import { test, expect } from '@playwright/test';

/**
 * Tolerance through the command path — the AutoCAD system-variable form.
 *
 * He types DIMTOL 1, DIMTP 5 from muscle memory, without a style name, and
 * expects the next dimension to carry the tolerance. This pins all four
 * surfaces to one string: the drawn label (the TEXT the dimension emits, read
 * back out of the saved DXF), the command-line report, the Measurements panel
 * and the DXF after a reopen.
 *
 * Two defects it guards against:
 *  - the bare DIM* form was not a command at all, so DIMTOL 1 answered
 *    'no style "DIMTOL"' and nothing changed;
 *  - DIMTP under a symmetrical tolerance flipped the mode to a +5/−0
 *    deviation, because the mode was re-derived by comparing the two sides.
 */

type Rec = { type: string; groups: Map<number, string[]> };

function dxfRecords(text: string): Rec[] {
  const lines = text.split(/\r?\n/);
  const recs: Rec[] = [];
  let cur: Rec | null = null;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i].trim(), 10);
    const val = lines[i + 1];
    if (code === 0) {
      cur = { type: val.trim(), groups: new Map() };
      recs.push(cur);
    } else if (cur) {
      const arr = cur.groups.get(code) ?? [];
      arr.push(val);
      cur.groups.set(code, arr);
    }
  }
  return recs;
}

/** Every text a saved DXF carries for a dimension: the TEXT entity and the DIMENSION's own text. */
function dimensionTexts(text: string): string[] {
  const out: string[] = [];
  for (const r of dxfRecords(text)) {
    if (r.type === 'TEXT' || r.type === 'DIMENSION' || r.type === 'MTEXT') {
      const v = r.groups.get(1)?.[0];
      if (v && v.trim()) out.push(v.trim());
    }
  }
  return out;
}

test('DIMTOL 1 and DIMTP 5 typed bare reach the drawn label, the panel and the DXF', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || e)));
  await page.goto('/');
  await page.locator('html[data-obs-home="ready"]').waitFor({ timeout: 45000 });
  await page.locator('button:has-text("New drawing")').first().click();
  const cmd = page.locator('[data-r=cmd]:visible').first();
  await cmd.waitFor({ timeout: 30000 });
  const run = async (c: string) => { await cmd.fill(c); await cmd.press('Enter'); await page.waitForTimeout(140); };
  const hist = async () => page.locator('[data-r=cmdhist]').first().innerText();
  const meas = async () => page.locator('[data-r=meas]').first().innerText();

  // The exact form he types: no style name.
  await run('DIMTOL 1');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/tol symmetrical/);
  await run('DIMTP 5');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/tol symmetrical, upper 5, lower 5/);
  await expect.poll(hist, { timeout: 15000 }).not.toMatch(/no style "DIMTOL"|no style "DIMTP"/);

  for (const s of ['DIMLINEAR', '0,0', '600,0', '300,120']) await run(s);
  await expect.poll(meas, { timeout: 15000 }).toContain('600.00 mm ±5.00');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/DIMLINEAR: 600\.00 mm ±5\.00/);
  const panel = (await meas()).split('\n')[0].replace('Dimension: ', '').trim();

  await run('ZOOM');
  await run('E');
  await page.waitForTimeout(500);
  await page.screenshot({ path: testInfo.outputPath('dim-tolerance-command.png') });

  const save = async (name: string): Promise<string> => {
    const [download] = await Promise.all([page.waitForEvent('download'), run('QSAVE')]);
    const file = testInfo.outputPath(name);
    await download.saveAs(file);
    const fs = await import('node:fs');
    return fs.readFileSync(file, 'utf8');
  };

  // The drawn label is the same string the panel shows.
  const saved = await save('dim-tol.dxf');
  const texts = dimensionTexts(saved);
  expect(texts, 'the saved DXF carries the tolerance on the dimension').toContain(panel);
  expect(texts.every((t) => t === panel), `every dimension text equals the panel: ${JSON.stringify(texts)}`).toBe(true);

  // And it survives a reopen.
  await page.locator('[data-r=importfile]').first().setInputFiles(testInfo.outputPath('dim-tol.dxf'));
  await expect.poll(async () => (await hist()).includes('dim-tol.dxf'), { timeout: 20000 }).toBe(true);
  await page.waitForTimeout(600);
  const reopened = dimensionTexts(await save('dim-tol-reopened.dxf'));
  expect(reopened, 'the tolerance survives the round trip').toContain(panel);

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
