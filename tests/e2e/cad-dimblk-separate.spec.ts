import { test, expect } from '@playwright/test';

/**
 * DIMBLK1 / DIMBLK2 with DIMSAH — a different arrowhead at each end.
 *
 * One DIMBLK form draws both ends. DIMSAH says the ends draw their own forms:
 * DIMBLK1 at the first end, DIMBLK2 at the second. This spec sets the three
 * through the command line the way a user types them, draws a dimension, and
 * checks four things: the panel carries the control and reflects the setting,
 * the bare variables report what was set, the saved file names both blocks in
 * groups 6 and 7 with DIMSAH in 173 and their handles in 343/344, and reopening
 * that file brings the two ends back.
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

test('DIMSAH: each end draws its own arrowhead, and the pair survives save and reopen', async ({ page }, testInfo) => {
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

  // A dot at the first end, a filled arrow at the second.
  await run('DIMSTYLE SET ISO-25 SAH 1');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/separate on, heads1 tick, heads2 tick/);
  await run('DIMSTYLE SET ISO-25 AR1 DOT');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/separate on, heads1 dot/);
  await run('DIMSTYLE SET ISO-25 AR2 ARROW');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/heads1 dot, heads2 arrow/);

  // The bare variables report the same words the SET confirmation uses.
  await run('DIMSAH');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/ISO-25: separate on/);
  await run('DIMBLK1');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/ISO-25: heads1 dot/);
  await run('DIMBLK2');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/ISO-25: heads2 arrow/);

  // The manager carries the control, in the arrowheads row, and shows the state.
  await run('DIMSTYLE');
  const panel = page.locator('[data-d=sah]');
  await expect(panel).toBeVisible({ timeout: 10000 });
  await expect(panel).toBeChecked();
  await expect(page.locator('[data-d=at2]')).toBeVisible();
  await page.locator('[data-d=close]').click();
  await page.waitForTimeout(200);

  for (const s of ['DIMLINEAR', '0,0', '60,0', '30,20']) await run(s);
  await run('ZOOM');
  await run('E');
  await page.waitForTimeout(400);
  await page.screenshot({ path: testInfo.outputPath('dimblk-separate.png') });

  const [download] = await Promise.all([page.waitForEvent('download'), run('QSAVE')]);
  const file = testInfo.outputPath('dimblk-separate.dxf');
  await download.saveAs(file);
  const fs = await import('node:fs');
  const recs = dxfRecords(fs.readFileSync(file, 'utf8'));
  const style = recs.find((r) => r.type === 'DIMSTYLE' && (r.groups.get(2)?.[0] ?? '').trim() === 'ISO-25');
  expect(style, 'the DIMSTYLE record is in the file').toBeTruthy();
  expect((style!.groups.get(6)?.[0] ?? '').trim(), 'DIMBLK1 in group 6').toBe('_Dot');
  expect((style!.groups.get(7)?.[0] ?? '').trim(), 'DIMBLK2 in group 7').toBe('_ClosedFilled');
  expect((style!.groups.get(173)?.[0] ?? '').trim(), 'DIMSAH in group 173').toBe('1');
  for (const [group, name] of [[343, '_Dot'], [344, '_ClosedFilled']] as const) {
    const handle = (style!.groups.get(group)?.[0] ?? '').trim();
    expect(handle, `group ${group} carries a block handle`).toMatch(/^[0-9A-F]+$/i);
    const record = recs.find((r) => r.type === 'BLOCK_RECORD' && (r.groups.get(5)?.[0] ?? '').trim().toUpperCase() === handle.toUpperCase());
    expect((record?.groups.get(2)?.[0] ?? '').trim(), `group ${group} resolves to ${name}`).toBe(name);
    expect(recs.some((r) => r.type === 'BLOCK' && (r.groups.get(2)?.[0] ?? '').trim() === name), `the ${name} block is defined`).toBe(true);
  }

  // Reopening the file brings both ends and the setting back.
  await page.locator('[data-r=importfile]').first().setInputFiles(file);
  await expect.poll(async () => (await hist()).includes('dimblk-separate.dxf'), { timeout: 20000 }).toBe(true);
  await page.waitForTimeout(500);
  await run('DIMSAH');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/ISO-25: separate on/);
  await run('DIMBLK1');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/ISO-25: heads1 dot/);
  await run('DIMBLK2');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/ISO-25: heads2 arrow/);

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
