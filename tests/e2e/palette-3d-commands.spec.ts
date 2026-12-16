import { test, expect } from '@playwright/test';
import { enterWorkspaceFromLanding } from './entry';
import { openPaletteWith } from './palette';

// The 3D View commands (packs 9/10) were registered through an event with no listener and never showed in Ctrl+P.
// Real UI: type into the palette, see the row, run it, see the app's own toast.
test('3D: Zoom extents is reachable from the command palette and runs', async ({ page }) => {
  test.setTimeout(150000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await enterWorkspaceFromLanding(page, '.obs-workspace-card[data-workspace="authoring"]');
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 90000 });
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__?.features?.authoring?.createElementByType), { timeout: 30000 }).toBe(true);
  await page.evaluate(() => (window as any).__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [8, 0], elevation: 0, endElevation: 0 }));
  await page.evaluate(() => {
    (window as any).__toastLog = [];
    window.addEventListener('obs-toast', (e: any) => (window as any).__toastLog.push(String(e.detail?.message ?? '')));
  });
  await openPaletteWith(page, '3D: Zoom extents');
  const palette = page.locator('#obs-command-palette');
  const row = palette.getByText('3D: Zoom extents', { exact: false }).first();
  await expect(row, 'the command must be listed in the palette').toBeVisible({ timeout: 10000 });
  await row.click();
  await expect.poll(() => page.evaluate(() => ((window as any).__toastLog as string[]).some((m) => /Zoom extents/.test(m))), { timeout: 15000 }).toBe(true);
  expect(errors.filter((e) => !/ResizeObserver/.test(e)), 'no page errors').toEqual([]);
});

// Packs 1-4, 6, 7 were also never started (setupBimGaps() is never called). One command from each group must be listed.
test('commands from critical-workflow packs 1-7 are listed in the palette', async ({ page }) => {
  test.setTimeout(150000);
  await page.goto('/');
  await enterWorkspaceFromLanding(page, '.obs-workspace-card[data-workspace="authoring"]');
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 90000 });
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__?.features?.workflowPack3), { timeout: 30000 }).toBe(true);
  for (const label of ['Phases: create default set', 'Export COBie']) {
    await openPaletteWith(page, label);
    const row = page.locator('#obs-command-palette').getByText(label, { exact: false }).first();
    await expect(row, label + ' must be listed').toBeVisible({ timeout: 10000 });
    await page.keyboard.press('Escape');
  }
});

// Listed is not enough: run commands from packs 3 and 5-class workflows and require the app's own success feedback, not a "not ready"/"failed" warning.
test('wired workflow commands actually run and report success', async ({ page }) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await enterWorkspaceFromLanding(page, '.obs-workspace-card[data-workspace="authoring"]');
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 90000 });
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__?.features?.workflowPack3), { timeout: 30000 }).toBe(true);
  await page.evaluate(() => {
    (window as any).__toasts = [];
    window.addEventListener('obs-toast', (e: any) => (window as any).__toasts.push({ k: e.detail?.kind ?? e.detail?.type ?? '', m: String(e.detail?.message ?? '') }));
  });
  const cases: Array<[string, RegExp]> = [
    ['Phases: create default set', /Created \d+ phase|Default phases already present/],
    ['Revision: record snapshot', /Revision .*recorded/],
  ];
  for (const [label, ok] of cases) {
    await openPaletteWith(page, label);
    await page.locator('#obs-command-palette').getByText(label, { exact: false }).first().click();
    await expect.poll(() => page.evaluate((src) => ((window as any).__toasts as Array<{ m: string }>).some((t) => new RegExp(src).test(t.m)), ok.source), { timeout: 15000, message: label + ' must report success' }).toBe(true);
  }
  const bad = await page.evaluate(() => ((window as any).__toasts as Array<{ m: string }>).filter((t) => /not ready|failed/i.test(t.m)).map((t) => t.m));
  expect(bad, 'no not-ready/failed toasts').toEqual([]);
  expect(errors.filter((e) => !/ResizeObserver/.test(e)), 'no page errors').toEqual([]);
});

// Broader sweep: model-level commands from packs 3/4/6/7 must give feedback (any toast) and never a failure / garbage message.
// Rows Batch 0c removed are not swept: Line weights: print preset, Keynotes:
// load sample set, Matchline: create ML-1, GIS: set
// project origin, Details: seed catalog, Plugins: list marketplace and Filled
// region: from room/slab wrote to stores nothing reads, so they are tracked as
// missing features in docs/BIM_GAPS_M2.md rather than asserted here.
test('a sweep of wired model commands gives feedback and no failure text', async ({ page }) => {
  test.setTimeout(240000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await enterWorkspaceFromLanding(page, '.obs-workspace-card[data-workspace="authoring"]');
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 90000 });
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__?.features?.workflowPack3), { timeout: 30000 }).toBe(true);
  await page.evaluate(() => (window as any).__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [6, 0], elevation: 0, endElevation: 0 }));
  await page.evaluate(() => {
    (window as any).__toasts = [];
    window.addEventListener('obs-toast', (e: any) => (window as any).__toasts.push(String(e.detail?.message ?? '')));
  });
  const labels = ['Worksets: Arch/Struct/MEP pack', 'View template: Architectural', 'Diagnostics: health report', 'Model checker: run rules', 'Materials: ensure library', 'Sun: apply default settings', 'Families: library status', 'Matchline: create ML-1'];
  const report: string[] = [];
  for (const label of labels) {
    const before = await page.evaluate(() => ((window as any).__toasts as string[]).length);
    await openPaletteWith(page, label);
    const row = page.locator('#obs-command-palette').getByText(label, { exact: false }).first();
    await expect(row, label + ' must be listed').toBeVisible({ timeout: 10000 });
    await row.click();
    await page.waitForTimeout(2500);
    const got = await page.evaluate((n) => ((window as any).__toasts as string[]).slice(n), before);
    report.push(label + ' -> ' + (got.join(' | ') || '(no toast)'));
  }
  console.log('SWEEP\n' + report.join('\n'));
  const bad = report.filter((r) => /no toast|failed|not ready|cannot create|undefined|NaN|\[object/i.test(r));
  expect(bad, 'commands with no feedback or a failure message').toEqual([]);
  expect(errors.filter((e) => !/ResizeObserver/.test(e)), 'no page errors').toEqual([]);
});

// Sweep 3: selection-based, MEP and analysis commands (packs 3/4/6/7) with a wall selected.
// (Daylight needs a room, so it is not part of a wall-only sweep.) Found by this sweep: Fabrication: sample elbow used an unknown part type.
test('a sweep of selection / MEP / analysis commands gives feedback and no failure text', async ({ page }) => {
  test.setTimeout(300000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await enterWorkspaceFromLanding(page, '.obs-workspace-card[data-workspace="authoring"]');
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 90000 });
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__?.features?.workflowPack3), { timeout: 30000 }).toBe(true);
  const id = await page.evaluate(() => (window as any).__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [6, 0], elevation: 0, endElevation: 0 }));
  expect(id).toBeTruthy();
  await page.evaluate((wid) => (window as any).__OBS_CTX__.features.authoring.setSelectedIds([wid]), id);
  await page.evaluate(() => {
    (window as any).__toasts = [];
    window.addEventListener('obs-toast', (e: any) => (window as any).__toasts.push(String(e.detail?.message ?? '')));
  });
  const labels = ['Lock selection', 'Duplicate selection (+1m X)', 'Issue from selection', 'Hide selected category', 'Show all categories', 'Energy: zone heat-loss report', 'Fabrication: sample elbow', 'MEP: select connected network', 'Mass: place building envelope', 'Walls: exterior finish face', 'Materials: paint all walls', 'Classify: Uniclass by type', 'Federation: link status', 'Snaps: fine 50mm all modes', 'Project north: set 0'];
  const report: string[] = [];
  for (const label of labels) {
    const before = await page.evaluate(() => ((window as any).__toasts as string[]).length);
    await openPaletteWith(page, label);
    const row = page.locator('#obs-command-palette').getByText(label, { exact: false }).first();
    await expect(row, label + ' must be listed').toBeVisible({ timeout: 10000 });
    await row.click();
    await page.waitForTimeout(2500);
    const got = await page.evaluate((n) => ((window as any).__toasts as string[]).slice(n), before);
    report.push(label + ' -> ' + (got.join(' | ') || '(no toast)'));
  }
  console.log('SWEEP3\n' + report.join('\n'));
  const bad = report.filter((r) => /no toast|failed|not ready|cannot create|undefined|NaN|\[object/i.test(r));
  expect(bad, 'commands with no feedback or a failure message').toEqual([]);
  expect(errors.filter((e) => !/ResizeObserver/.test(e)), 'no page errors').toEqual([]);
});

// Sweep 4: the remaining wired commands of packs 1/2/4/6/7 (schedules, sheets, alignment, clash, templates, GIS, details) with two walls selected.
// (Exports are left out: they trigger file downloads.)
test('a sweep of the remaining pack 1/2/4/6/7 commands gives feedback and no failure text', async ({ page }) => {
  test.setTimeout(300000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await enterWorkspaceFromLanding(page, '.obs-workspace-card[data-workspace="authoring"]');
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 90000 });
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__?.features?.workflowPack3), { timeout: 30000 }).toBe(true);
  const id = await page.evaluate(() => (window as any).__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [6, 0], elevation: 0, endElevation: 0 }));
  expect(id).toBeTruthy();
  const id2 = await page.evaluate(() => (window as any).__OBS_CTX__.features.authoring.createElementByType('wall', { start: [6, 0], end: [6, 5], elevation: 0, endElevation: 0 }));
  expect(id2).toBeTruthy();
  await page.evaluate((ids) => (window as any).__OBS_CTX__.features.authoring.setSelectedIds(ids), [id, id2]);
  await page.evaluate(() => {
    (window as any).__toasts = [];
    window.addEventListener('obs-toast', (e: any) => (window as any).__toasts.push(String(e.detail?.message ?? '')));
  });
const labels = ['Assign marks to doors/windows/columns/rooms', 'Schedule: doors', 'Schedule: windows', 'Schedule: walls', 'Sheets: create standard pack', 'Views: plans + elevations', 'Material takeoff', 'Columns on grid intersections', 'Match properties (selection)', 'Space elements evenly', 'Model quality check', 'Soft clash detection', 'Ortho-align walls/beams', 'Align selection to X', 'Align selection to Z', 'Split walls at midpoint', 'Mirror selection (X axis)', 'Select similar', 'Purge zero-length elements', 'Area plan: color fill rooms', 'Design option: primary', 'Zoom extents (fit model)', 'Building pad from walls', 'Details: seed catalog', 'Workshare: lock selection', 'Grid bubbles: show/hide'];  const report: string[] = [];
  for (const label of labels) {
    const before = await page.evaluate(() => ((window as any).__toasts as string[]).length);
    await openPaletteWith(page, label);
    const row = page.locator('#obs-command-palette').getByText(label, { exact: false }).first();
    await expect(row, label + ' must be listed').toBeVisible({ timeout: 10000 });
    await row.click();
    await page.waitForTimeout(2500);
    const got = await page.evaluate((n) => ((window as any).__toasts as string[]).slice(n), before);
    report.push(label + ' -> ' + (got.join(' | ') || '(no toast)'));
  }
  console.log('SWEEP4\n' + report.join('\n'));
  const bad = report.filter((r) => /no toast|failed|not ready|cannot create|undefined|NaN|\[object/i.test(r));
  expect(bad, 'commands with no feedback or a failure message').toEqual([]);
  expect(errors.filter((e) => !/ResizeObserver/.test(e)), 'no page errors').toEqual([]);
});

// "Export: Views to CAD (DWG / DXF)" was palette-only: the File menu carried the item but the
// overlay grew to its content height (~1190px) from a fixed 100px top, so on any window shorter
// than that the whole 2D Docs Zone — Views → CAD, PDF → DWG, Print — was clipped and unclickable.
// Both routes now have to open the export dialog on a short viewport.
test('Views to CAD is reachable from the File ribbon and the File menu on a short viewport', async ({ page }) => {
  test.setTimeout(180000);
  await page.setViewportSize({ width: 1440, height: 700 });
  await page.goto('/');
  await enterWorkspaceFromLanding(page, '.obs-workspace-card[data-workspace="authoring"]');
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 90000 });

  const dialog = page.getByRole('dialog', { name: 'Export CAD formats' });

  // 1) Ribbon: File tab -> Export group -> Views -> CAD, one click.
  await page.getByRole('button', { name: 'File', exact: true }).click();
  const ribbonBtn = page.getByRole('button', { name: /Views → CAD/ }).first();
  await expect(ribbonBtn, 'the File ribbon needs a one-click Views → CAD button').toBeVisible({ timeout: 10000 });
  await ribbonBtn.click();
  await expect(dialog).toBeVisible({ timeout: 15000 });
  await dialog.locator('[data-close]').first().click();
  await expect(dialog).toBeHidden({ timeout: 10000 });

  // 2) File menu: the item sits below the fold at this height, so the menu must scroll, not clip.
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  const item = page.getByRole('button', { name: /Views → CAD \(DWG \/ DXF\)/ }).first();
  await expect(item).toHaveCount(1);
  await item.scrollIntoViewIfNeeded();
  const box = await item.boundingBox();
  expect(box, 'the menu item has no layout box').toBeTruthy();
  expect(box!.y, 'menu item above the viewport').toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height, 'menu item must sit inside the 700px viewport').toBeLessThanOrEqual(700);
  await item.click();
  await expect(dialog).toBeVisible({ timeout: 15000 });
});
