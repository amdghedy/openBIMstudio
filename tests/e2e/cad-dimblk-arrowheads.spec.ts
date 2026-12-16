import { test, expect } from '@playwright/test';

/**
 * DIMBLK — the arrowhead form survives save and reopen.
 *
 * The form used to be lost on save: the DIMSTYLE record carried the arrow size
 * but nothing that named the head, so a drawing reopened with ticks whatever
 * the user had chosen. It is now written the way AutoCAD writes it: an
 * arrowhead block in BLOCKS, its block-record handle in group 342, and the
 * block name in group 5 for older readers.
 *
 * This spec sets a dot through the command path, draws a dimension, saves,
 * checks the file carries the block and the pointer, then reopens the file and
 * asks DIMSTYLE what the current style says.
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

test('DIMBLK: the arrowhead form is written with a block handle and comes back on reopen', async ({ page }, testInfo) => {
  // Boot, a dimension, a save and a reopen: the default 60 s is not enough.
  test.setTimeout(150000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || e)));
  await page.goto('/');
  await page.locator('html[data-obs-home="ready"]').waitFor({ timeout: 45000 });
  await page.locator('button:has-text("New drawing")').first().click();
  const cmd = page.locator('[data-r=cmd]:visible').first();
  await cmd.waitFor({ timeout: 30000 });
  const run = async (c: string) => { await cmd.fill(c); await cmd.press('Enter'); await page.waitForTimeout(140); };
  const hist = async () => page.locator('[data-r=cmdhist]').first().innerText();

  // Dot heads on the current style, then a dimension drawn with them.
  await run('DIMSTYLE SET ISO-25 ARROW DOT');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/heads dot/);
  for (const s of ['DIMLINEAR', '0,0', '60,0', '30,20']) await run(s);
  await run('ZOOM');
  await run('E');
  await page.waitForTimeout(400);
  await page.screenshot({ path: testInfo.outputPath('dimblk-dot.png') });

  const save = async (name: string): Promise<string> => {
    const [download] = await Promise.all([page.waitForEvent('download'), run('QSAVE')]);
    const file = testInfo.outputPath(name);
    await download.saveAs(file);
    const fs = await import('node:fs');
    return fs.readFileSync(file, 'utf8');
  };

  const saved = await save('dimblk.dxf');
  const recs = dxfRecords(saved);
  const style = recs.find((r) => r.type === 'DIMSTYLE' && (r.groups.get(2)?.[0] ?? '').trim() === 'ISO-25');
  expect(style, 'the DIMSTYLE record is in the file').toBeTruthy();
  expect((style!.groups.get(5)?.[0] ?? '').trim()).toBe('_Dot');
  const handle = (style!.groups.get(342)?.[0] ?? '').trim();
  expect(handle, 'the style points at the arrowhead block by handle').toMatch(/^[0-9A-F]+$/i);
  // The handle resolves to the block record named _Dot, and the block exists.
  const record = recs.find((r) => r.type === 'BLOCK_RECORD' && (r.groups.get(5)?.[0] ?? '').trim().toUpperCase() === handle.toUpperCase());
  expect((record?.groups.get(2)?.[0] ?? '').trim()).toBe('_Dot');
  expect(recs.some((r) => r.type === 'BLOCK' && (r.groups.get(2)?.[0] ?? '').trim() === '_Dot'), 'the _Dot block is defined').toBe(true);

  // Reopening keeps the form on the style.
  await page.locator('[data-r=importfile]').first().setInputFiles(testInfo.outputPath('dimblk.dxf'));
  await expect.poll(async () => (await hist()).includes('dimblk.dxf'), { timeout: 20000 }).toBe(true);
  await page.waitForTimeout(500);
  await run('DIMSTYLE ?');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/ISO-25: .*heads dot/);

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
