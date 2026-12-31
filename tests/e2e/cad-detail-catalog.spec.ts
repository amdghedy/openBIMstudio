import { test, expect } from '@playwright/test';

/**
 * Details: seed catalog — the built-in detail components become drawing geometry.
 *
 * The row that Batch 0c removed seeded an unread localStorage key. This one
 * places the six built-in detail components (brick, block, joint, deck, bolt,
 * angle) as ordinary lines and name labels on the DETAILS layer, through the
 * same command line a user types, so they select, move, plot and save.
 *
 * The palette row goes through features.cadRun, which runs a drawing command in
 * the open editor; this spec exercises that hook directly, then checks the
 * geometry landed and survives a save.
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

test('Details: seed catalog places the built-in components as real drawing geometry', async ({ page }, testInfo) => {
  test.setTimeout(150000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || e)));
  await page.goto('/');
  await page.locator('html[data-obs-home="ready"]').waitFor({ timeout: 45000 });
  await page.locator('button:has-text("New drawing")').first().click();
  const cmd = page.locator('[data-r=cmd]:visible').first();
  await cmd.waitFor({ timeout: 30000 });
  const run = async (c: string) => { await cmd.fill(c); await cmd.press('Enter'); await page.waitForTimeout(150); };
  const hist = async () => page.locator('[data-r=cmdhist]').first().innerText();

  // The palette row's route: run the drawing command through the editor hook.
  const ran = await page.evaluate(() => (window as any).__OBS_CTX__.features.cadRun('DETAILCATALOG'));
  expect(ran, 'the editor took the command through the palette hook').toBe(true);
  await expect.poll(hist, { timeout: 15000 }).toMatch(/DETAILCATALOG: 6 component\(s\) placed on layer DETAILS \(28 line\(s\), 6 label\(s\)\)/);
  // Placing is enough on its own: the components are drawn at real size around
  // the view centre, so without a fit the user sees one giant label with the
  // geometry off the edge. The view must already be fitted when the command
  // returns, which ZOOM EXTENTS right after it proves by changing nothing.
  const zoomPct = async () => page.evaluate(() => {
    const el = [...document.querySelectorAll('#obs-cad-shell span, #obs-cad-shell div')]
      .find((e) => /^[A-Za-z]+ · \d+%$/.test((e.textContent || '').trim()));
    return el ? Number(/(\d+)%/.exec((el.textContent || '').trim())![1]) : -1;
  });
  const zoomAfterPlacement = await zoomPct();
  expect(zoomAfterPlacement, 'the status bar reports a zoom').toBeGreaterThan(0);
  await run('ZOOM');
  await run('E');
  await page.waitForTimeout(400);
  const zoomAfterExtents = await zoomPct();
  expect(zoomAfterExtents, 'ZOOM EXTENTS right after placing changes nothing: placing already fitted the view').toBe(zoomAfterPlacement);
  await expect.poll(hist, { timeout: 15000 }).toMatch(/zoomed to fit/);

  await page.screenshot({ path: testInfo.outputPath('detail-catalog.png') });

  const [download] = await Promise.all([page.waitForEvent('download'), run('QSAVE')]);
  const file = testInfo.outputPath('detail-catalog.dxf');
  await download.saveAs(file);
  const fs = await import('node:fs');
  const recs = dxfRecords(fs.readFileSync(file, 'utf8'));
  const lines = recs.filter((r) => r.type === 'LINE');
  const texts = recs.filter((r) => r.type === 'TEXT');
  expect(lines.length, 'the component line art is in the file').toBeGreaterThanOrEqual(28);
  const labels = texts.map((t) => (t.groups.get(1)?.[0] ?? '').trim());
  for (const name of ['Brick (running bond)', 'Concrete Block 200mm', 'Expansion Joint 20mm', 'Metal Deck Profile', 'Anchor Bolt D16', 'L-Angle 50x50x5']) {
    expect(labels, `label ${name} is in the drawing`).toContain(name);
  }

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
