import { expect, test } from '@playwright/test';
import { enterWorkspaceFromLanding } from './entry';

/**
 * The Annotate tab's "Detail Comp…" button is the route to the detail
 * catalogue, not a dead end.
 *
 * It used to toast "Detail components cannot be placed yet - nothing was
 * armed" and arm nothing. Now it seeds the open drawing, or opens a drawing
 * and seeds that, through the same DETAILCATALOG command the palette row uses.
 *
 * Proven here on the production bundle, from the authoring workspace with no
 * drawing open:
 *  1. clicking the button opens the Drawing Editor and reports that it did;
 *  2. the six built-in components are drawn (28 lines, 6 labels);
 *  3. the geometry survives a save - the DXF carries all six component names.
 */

type Rec = { type: string; groups: Map<number, string[]> };

function dxfRecords(text: string): Rec[] {
  const lines = text.split(/\r?\n/);
  const recs: Rec[] = [];
  let cur: Rec | null = null;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i].trim(), 10);
    const val = lines[i + 1];
    if (code === 0) { cur = { type: val.trim(), groups: new Map() }; recs.push(cur); }
    else if (cur) { const a = cur.groups.get(code) ?? []; a.push(val); cur.groups.set(code, a); }
  }
  return recs;
}

test('Detail Comp… places the built-in components in a drawing it opens itself', async ({ page }, testInfo) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || e)));
  await page.goto('/');
  await enterWorkspaceFromLanding(page, '.obs-workspace-card[data-workspace="authoring"]');
  await page.waitForFunction(() => !!(window as any).__OBS_CTX__?.features, null, { timeout: 60000 });

  await page.evaluate(() => {
    (window as any).__toasts = [];
    window.addEventListener('obs-toast', (e: any) => (window as any).__toasts.push(String(e.detail?.message ?? '')));
  });

  // The ribbon button, exactly as a user reaches it: Annotate → Detail Comp…
  // One click pair only: the first Detail Comp opens the Drawing Editor, whose
  // own ribbon then covers the workspace ribbon, so a second click would wait
  // forever for a button it can no longer reach.
  const ribbon = page.locator('.obs-ribbon');
  await ribbon.getByRole('button', { name: 'Annotate', exact: true }).click();
  await ribbon.getByRole('button', { name: /Detail Comp/ }).first().click();

  // 1. The toast says what happened: a drawing was opened and seeded.
  await expect.poll(async () => page.evaluate(() => (window as any).__toasts as string[]), { timeout: 30000 })
    .toContain('Detail components placed in a new drawing');

  // 2. The command line reports the geometry, and the Properties panel counts it.
  const cmd = page.locator('[data-r=cmd]:visible').first();
  await cmd.waitFor({ timeout: 45000 });
  const hist = await page.locator('[data-r=cmdhist]').first().innerText();
  expect(hist).toMatch(/DETAILCATALOG: 6 component\(s\) placed on layer DETAILS \(28 line\(s\), 6 label\(s\)\)/);

  await cmd.fill('ZOOM');
  await cmd.press('Enter');
  await page.waitForTimeout(200);
  await cmd.fill('E');
  await cmd.press('Enter');
  await page.waitForTimeout(400);
  await page.screenshot({ path: testInfo.outputPath('detail-comp-ribbon.png') });

  // 3. Saved, the six names are in the file.
  const run = async (s: string) => { await cmd.fill(s); await cmd.press('Enter'); await page.waitForTimeout(200); };
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), run('QSAVE')]);
  const file = testInfo.outputPath('detail-comp.dxf');
  await download.saveAs(file);
  const fs = await import('node:fs');
  const recs = dxfRecords(fs.readFileSync(file, 'utf8'));
  expect(recs.filter((r) => r.type === 'LINE').length, 'the component line art is in the file').toBeGreaterThanOrEqual(28);
  const labels = recs.filter((r) => r.type === 'TEXT').map((t) => (t.groups.get(1)?.[0] ?? '').trim());
  for (const name of ['Brick (running bond)', 'Concrete Block 200mm', 'Expansion Joint 20mm', 'Metal Deck Profile', 'Anchor Bolt D16', 'L-Angle 50x50x5']) {
    expect(labels, `label ${name} is in the saved drawing`).toContain(name);
  }

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});

/**
 * The workspace door. Inside a project the Drawing Editor used to be reachable
 * only by opening a DWG/DXF, so every CAD command sat behind a door a project
 * user could not find. File → New Drawing opens it on an empty drawing.
 */
test('File → New Drawing opens the Drawing Editor on an empty drawing', async ({ page }, testInfo) => {
  test.setTimeout(120000);
  await page.goto('/');
  await enterWorkspaceFromLanding(page, '.obs-workspace-card[data-workspace="authoring"]');
  await page.waitForFunction(() => !!(window as any).__OBS_CTX__?.features, null, { timeout: 60000 });

  const ribbon = page.locator('.obs-ribbon');
  await ribbon.getByRole('button', { name: 'File', exact: true }).click();
  await ribbon.getByRole('button', { name: 'New Drawing', exact: true }).first().click();

  const cmd = page.locator('[data-r=cmd]:visible').first();
  await cmd.waitFor({ timeout: 45000 });
  const hist = await page.locator('[data-r=cmdhist]').first().innerText();
  expect(hist).toMatch(/Drawing engine initialized/);
  // Empty: nothing drawn yet, and the hook the CAD commands use is live.
  const objects = await page.evaluate(() => {
    const cells = [...document.querySelectorAll('.obs-cad-shell *')].filter((e) => /^Objects$/.test((e.textContent || '').trim()));
    return cells.length;
  });
  expect(objects, 'the editor did not show its object count').toBeGreaterThan(0);
  const hook = await page.evaluate(() => typeof (window as any).__OBS_CTX__.features.cadRun);
  expect(hook, 'cadRun was not installed by the editor').toBe('function');
  await page.screenshot({ path: testInfo.outputPath('file-new-drawing.png') });

  // Closing the last drawing leaves a way back. The editor was opened from
  // inside the workspace, so the home screen was never shown in this session;
  // CLOSE used to hide the shell and leave a blank page with no ribbon, no
  // landing and nothing clickable.
  await cmd.fill('CLOSE');
  await cmd.press('Enter');
  const card = page.locator('.obs-workspace-card[data-workspace="authoring"]');
  await expect(card).toBeVisible({ timeout: 20000 });
  await card.click();
  await expect(page.locator('.obs-ribbon')).toBeVisible({ timeout: 20000 });
});
