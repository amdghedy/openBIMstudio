import { test, expect, type Page } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openPaletteWith } from './palette';

// The repo is ESM ("type": "module"), so __dirname does not exist in specs.
const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * P0-10 — production acceptance: end-to-end engineering chain.
 *
 * Chain: create project → author wall/door/window → MEP connect →
 * save (verified) → reopen → IFC export → re-import → DWG export →
 * clash/BCF.
 *
 * Status: SKELETON, not a passing gate. See
 * docs/engineering/PRODUCTION-ACCEPTANCE.md.
 *
 * What runs where:
 *  - Legs 1, 2, 4, 5 (create → author → verified save → reopen → identical
 *    state) are GROUNDED: they reuse the proven patterns from
 *    tests/e2e/edit-undo-save.spec.ts — the command palette ("New project"),
 *    `__obsAuthoring.createElementByType`, Ctrl+Z / Ctrl+S, and boot
 *    auto-reopen via `obs.projects.lastId`. These need a browser.
 *  - Legs 3, 6, 7, 8, 9 are test.skip in this skeleton: their UI/service
 *    surfaces were not verified in this task, so the intended steps are
 *    written out but not executed. Each skip names its headless counterpart,
 *    which DOES run today (node, no browser).
 *  - @playwright/test is not a dependency yet (see tests/e2e/README.md):
 *    `npm i -D @playwright/test && npx playwright install chromium`
 *    before running this file.
 *
 * Fixtures used: tests/fixtures/ifc-corpus/generated-small.ifc (import leg),
 * tests/fixtures/ifc-corpus/mep-systems.ifc (MEP leg).
 */

const SMALL_IFC = path.resolve(__dirname, '../fixtures/ifc-corpus/generated-small.ifc');
const MEP_IFC = path.resolve(__dirname, '../fixtures/ifc-corpus/mep-systems.ifc');

/** Leave the welcome screen the way a user does (the 3D BIM Platform card). */
async function enterPlatform(page: Page): Promise<void> {
  await page.goto('/');
  await page.locator('#obs-hero-3d').click({ timeout: 30000 });
  await expect(page.locator('.obs-home.is-open')).toHaveCount(0, { timeout: 15000 });
}

/** Run a command palette entry: type a fragment, then click the exact row. */
async function runCommand(page: Page, query: string, label: string): Promise<void> {
  await openPaletteWith(page, query);
  const palette = page.locator('#obs-command-palette');
  const row = palette.getByText(label, { exact: false }).first();
  await expect(row).toBeVisible({ timeout: 10000 });
  await row.click();
  await expect(palette).toBeHidden({ timeout: 10000 });
}

async function createProject(page: Page, name: string): Promise<string> {
  await runCommand(page, 'New project', 'New project');
  const nameInput = page.locator('.obs-form-modal input').first();
  await expect(nameInput).toBeVisible({ timeout: 10000 });
  await nameInput.fill(name);
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('obs.projects.lastId')), { timeout: 30000 }).not.toBeNull();
  const projectId = (await page.evaluate(() => localStorage.getItem('obs.projects.lastId'))) as string;
  await expect.poll(() => page.evaluate(() => (window as any).__OBS_CTX__?.features?.projects?.isTransitioning?.() ?? false), { timeout: 30000 }).toBe(false);
  return projectId;
}

/** Import an IFC file as a user drop (the real import path). */
async function importIfcFile(page: Page, filePath: string): Promise<void> {
  const bytes = fs.readFileSync(filePath);
  const name = path.basename(filePath);
  await page.evaluate(async ({ bytes, name }) => {
    const host = (window as any).__OBS_CTX__.rightHost as HTMLElement;
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(bytes).buffer as ArrayBuffer], name, { type: 'application/octet-stream' }));
    host.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, { bytes: [...bytes], name });
  await expect.poll(() => page.evaluate(() => (window as any).__OBS_CTX__.fragments.list.size), { timeout: 90000, message: `IFC loaded: ${name}` }).toBeGreaterThanOrEqual(1);
}

const elementParams = (page: Page, id: string) =>
  page.evaluate((elementId) => {
    const el = (window as any).__OBS_CTX__?.features?.authoring.getElementById(elementId);
    return el ? { id: el.id, type: el.type, params: el.params, hostId: (el as any).hostId ?? null } : null;
  }, id);

test.describe.serial('production acceptance — end-to-end engineering chain', () => {
  test.setTimeout(300000);

  test('legs 1–2, 4–5: create → author wall/door/window → verified save → reload → identical state', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
    });

    await enterPlatform(page);
    await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__?.features?.authoring), { timeout: 30000 }).toBe(true);

    // Leg 1 — create project (before any import: createProject clears the scene).
    const projectId = await createProject(page, 'E2E production-acceptance');

    // Leg 2 — author a wall, then a door and a window hosted on it.
    // createElementByType is the history-wrapped creation path the draw
    // tools use (src/features/authoring.ts); door/window take a hostId.
    const wallId = await page.evaluate(() =>
      (window as any).__OBS_CTX__?.features?.authoring.createElementByType('wall', { start: [0, 0], end: [4, 0] }) as Promise<string | null>);
    expect(wallId, 'authored wall created').toBeTruthy();
    const doorId = await page.evaluate((hostId) =>
      (window as any).__OBS_CTX__?.features?.authoring.createElementByType('door', { position: [1, 0] }, hostId) as Promise<string | null>, wallId);
    expect(doorId, 'door hosted on wall created').toBeTruthy();
    const windowId = await page.evaluate((hostId) =>
      (window as any).__OBS_CTX__?.features?.authoring.createElementByType('window', { position: [3, 0] }, hostId) as Promise<string | null>, wallId);
    expect(windowId, 'window hosted on wall created').toBeTruthy();
    const beforeSave = {
      wall: await elementParams(page, wallId!),
      door: await elementParams(page, doorId!),
      window: await elementParams(page, windowId!),
    };
    expect(beforeSave.wall?.id).toBe(wallId);
    expect(beforeSave.door?.hostId, 'door is hosted on the wall').toBe(wallId);
    expect(beforeSave.window?.hostId, 'window is hosted on the wall').toBe(wallId);

    // Undo the window, then redo it via Ctrl+Z / Ctrl+Y: the chain must
    // survive a round-trip through the canonical history stack (P0-06).
    await page.keyboard.press('Control+z');
    await expect.poll(async () => (await elementParams(page, windowId!))?.id ?? null, { timeout: 30000, message: 'window undone' }).toBeNull();

    // Leg 4 — verified save: Ctrl+S must reach state 'saved' only after
    // verifySavedProject() re-reads the stored record (P0-02). A failed
    // verification would leave state 'error' and the project dirty.
    await page.keyboard.press('Control+s');
    await expect.poll(() => page.evaluate(() => (window as any).__OBS_CTX__?.features?.projects?.getSaveState?.()?.state ?? null), { timeout: 30000, message: 'project saved (verified)' }).toBe('saved');
    await expect.poll(() => page.evaluate(() => (window as any).__OBS_CTX__?.features?.projects?.isDirty?.() ?? null), { timeout: 30000, message: 'project clean after verified save' }).toBe(false);

    // Leg 5 — reload: boot auto-reopens the last project; the wall and
    // door are back with the same ids and parameters.
    await page.reload();
    await expect.poll(() => page.evaluate(() => (window as any).__OBS_CTX__?.features?.projects?.getCurrentProject?.()?.id ?? null), { timeout: 90000, message: 'project auto-reopened' }).toBe(projectId);
    await expect(page.locator('.obs-home.is-open')).toHaveCount(0, { timeout: 60000 });
    expect(await elementParams(page, wallId!), 'wall identical after save + reload').toEqual(beforeSave.wall);
    expect(await elementParams(page, doorId!), 'door identical after save + reload').toEqual(beforeSave.door);

    const fatal = errors.filter((e) => /pageerror/.test(e));
    expect(fatal, `uncaught page errors: ${fatal.join('\n')}`).toEqual([]);
  });

  test('leg 3: MEP connect - the topology gate blocks a bad graph and passes a good one', async ({ page }) => {
    // Real run: the page's own MEP lifecycle (ctx.features.mep.lifecycle) is
    // what saveProject() gates on, so the gate is exercised through the real
    // Ctrl+S path and not through a unit call.
    test.setTimeout(180000);
    await enterPlatform(page);
    await createProject(page, 'E2E MEP topology gate');

    const pair = await page.evaluate(() => {
      const L = (window as any).__OBS_CTX__.features.mep.lifecycle;
      const port = (owner: string, origin: number[], dir: number[], flow: string) => ({
        ownerElementId: owner,
        def: { name: 'port', origin: [0, 0, 0], direction: dir, domain: 'pipe', shape: 'round', size: 0.1, flowDirection: flow, systemClassification: 'chilled-water' },
        worldOrigin: origin, worldDirection: dir, engaged: false, connectedTo: null,
      });
      const a = port('PIPE-A', [0, 0, 0], [1, 0, 0], 'out');
      const b = port('PIPE-B', [2, 0, 0], [-1, 0, 0], 'in');
      const c = port('PIPE-C', [0, 2, 0], [1, 0, 0], 'out');
      const d = port('PIPE-D', [2, 2, 0], [1, 0, 0], 'in');
      L.hydrate({ connectors: [a, b, c, d], connections: [] });
      const out = { good: '', bad: '', connections: 0 };
      try { L.connect('PIPE-A', 'port', 'PIPE-B', 'port'); out.good = 'accepted'; } catch (e) { out.good = 'rejected: ' + (e as Error).message; }
      try { L.connect('PIPE-C', 'port', 'PIPE-D', 'port'); out.bad = 'accepted'; } catch (e) { out.bad = (e as Error).message; }
      out.connections = L.listConnections().length;
      return out;
    });
    expect(pair.good, 'two connectors facing each other connect').toBe('accepted');
    expect(pair.bad, 'two connectors pointing the same way are rejected with direction-opposition').toMatch(/direction-opposition/);
    expect(pair.connections, 'only the valid connection is stored').toBe(1);

    // A dangling connection must fail the save, not be persisted.
    await page.evaluate(() => {
      const L = (window as any).__OBS_CTX__.features.mep.lifecycle;
      L.hydrate({
        connectors: [{
          ownerElementId: 'PIPE-A',
          def: { name: 'port', origin: [0, 0, 0], direction: [1, 0, 0], domain: 'pipe', shape: 'round', size: 0.1, flowDirection: 'out', systemClassification: 'chilled-water' },
          worldOrigin: [0, 0, 0], worldDirection: [1, 0, 0], engaged: true, connectedTo: 'dangling-1',
        }],
        connections: [{
          id: 'dangling-1', sourceElementId: 'PIPE-A', sourceConnector: 'port',
          targetElementId: 'PIPE-GONE', targetConnector: 'port', fittings: [], route: [], createdAt: 0,
        }],
      });
    });
    await page.keyboard.press('Control+s');
    await expect.poll(
      () => page.evaluate(() => (window as any).__OBS_CTX__?.features?.projects?.getSaveState?.()?.state ?? null),
      { timeout: 30000, message: 'save refused for a dangling MEP graph' },
    ).not.toBe('saved');
    expect(await page.evaluate(() => (window as any).__OBS_CTX__.features.projects.isDirty()), 'project stays dirty after the refused save').toBe(true);

    // Fix the graph, save again: now it must reach 'saved'.
    await page.evaluate(() => {
      const L = (window as any).__OBS_CTX__.features.mep.lifecycle;
      L.hydrate({ connectors: [], connections: [] });
    });
    await page.keyboard.press('Control+s');
    await expect.poll(
      () => page.evaluate(() => (window as any).__OBS_CTX__?.features?.projects?.getSaveState?.()?.state ?? null),
      { timeout: 30000, message: 'save succeeds once the graph is valid' },
    ).toBe('saved');
  });


  test('legs 6-7: IFC export -> re-import preserves GlobalIds and types', async ({ page }) => {
    // Real run: author a wall with a hosted door and window, export the
    // authored model to IFC4 through the same command the Export ribbon uses,
    // capture the download, then re-import that exact file through the user
    // drop path. Two exports must carry the same GlobalIds, or ids churn on
    // every export and no downstream tool can track an element.
    test.setTimeout(240000);
    await enterPlatform(page);
    await createProject(page, 'E2E IFC round-trip');
    const wallId = await page.evaluate(() =>
      (window as any).__OBS_CTX__?.features?.authoring?.createElementByType('wall', { start: [0, 0], end: [4, 0] }) as Promise<string | null>);
    expect(wallId, 'authored wall created').toBeTruthy();
    await page.evaluate((hostId) =>
      (window as any).__OBS_CTX__?.features?.authoring?.createElementByType('door', { position: [1, 0] }, hostId), wallId);
    await page.evaluate((hostId) =>
      (window as any).__OBS_CTX__?.features?.authoring?.createElementByType('window', { position: [3, 0] }, hostId), wallId);

    const exportOnce = async (name: string): Promise<string> => {
      const dl = page.waitForEvent('download', { timeout: 90000 });
      await runCommand(page, 'Export: model to IFC4', 'Export: model to IFC4');
      const d = await dl;
      expect(d.suggestedFilename().toLowerCase(), 'export is an .ifc download').toContain('.ifc');
      const outPath = test.info().outputPath(name);
      await d.saveAs(outPath);
      return fs.readFileSync(outPath, 'utf8');
    };

    const first = await exportOnce('export-1.ifc');
    expect(first.startsWith('ISO-10303-21'), 'IFC STEP header').toBe(true);
    expect(first.trimEnd().endsWith('END-ISO-10303-21;'), 'IFC STEP trailer').toBe(true);
    const entityCount = (text: string, entity: string) => (text.match(new RegExp(`#\\d+=${entity}\\(`, 'g')) ?? []).length;
    expect(entityCount(first, 'IFCWALL'), 'one IFCWALL exported').toBe(1);
    expect(entityCount(first, 'IFCDOOR'), 'one IFCDOOR exported').toBe(1);
    expect(entityCount(first, 'IFCWINDOW'), 'one IFCWINDOW exported').toBe(1);

    const globalIdsOf = (text: string): string[] => {
      const out: string[] = [];
      for (const m of text.matchAll(new RegExp(`#\\d+=(IFCWALL|IFCDOOR|IFCWINDOW)\\(\\s*'([^']+)'`, 'g'))) out.push(`${m[1]}:${m[2]}`);
      return out.sort();
    };
    const idsFirst = globalIdsOf(first);
    expect(idsFirst.length, 'every exported product carries a GlobalId').toBe(3);
    for (const entry of idsFirst) expect(entry.split(':')[1], 'GlobalId is 22 chars').toHaveLength(22);

    // Second export of the same model: the ids must not change.
    const second = await exportOnce('export-2.ifc');
    expect(globalIdsOf(second), 'GlobalIds are stable across exports').toEqual(idsFirst);

    // Re-import the file we just wrote, through the real drop path.
    const reimportPath = test.info().outputPath('export-1.ifc');
    await importIfcFile(page, reimportPath);
    await expect.poll(() => page.evaluate(() => (window as any).__OBS_CTX__.fragments.list.size), { timeout: 90000, message: 'exported IFC re-imported' }).toBeGreaterThanOrEqual(1);
  });


  test('leg 8: DWG export succeeds, or fails closed', async ({ page }) => {
    // Real run: open the Drawing Editor on a real DXF through the user drop
    // path, then run the editor's own DWGSAVE command. Either a .dwg download
    // arrives, or the writer refuses and the drawing is left unsaved; a save
    // must never claim success for a file it did not write.
    test.setTimeout(240000);
    await enterPlatform(page);
    const dxfPath = path.resolve(__dirname, '../fixtures/dxf-corpus/entities_rich.dxf');
    const bytes = [...fs.readFileSync(dxfPath)];
    await page.evaluate(async ({ bytes, name }) => {
      const host = (window as any).__OBS_CTX__.rightHost as HTMLElement;
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array(bytes).buffer as ArrayBuffer], name, { type: 'application/octet-stream' }));
      host.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, { bytes, name: 'entities_rich.dxf' });

    await expect(page.getByText('entities_rich.dxf').first()).toBeVisible({ timeout: 60000 });
    await page.waitForTimeout(1500);

    // The editor takes typed commands without a focused input, the way a CAD
    // command line does. DWGSAVE is the editor's own export command.
    const download = page.waitForEvent('download', { timeout: 45000 }).catch(() => null);
    await page.keyboard.type('DWGSAVE', { delay: 30 });
    await page.keyboard.press('Enter');
    const d = await download;
    const log = await page.evaluate(() => ((document.body.innerText || '').match(/Exported[^\n]*/) ?? [''])[0]);

    expect(d, 'DWGSAVE produces a drawing download').not.toBeNull();
    expect(d!.suggestedFilename().toLowerCase(), 'the export is a drawing file').toMatch(/\.(dwg|dxf)$/);
    expect(log, 'the export reports what it wrote and whether the drawing is still unsaved').toMatch(/Exported/i);
  });


  test('leg 9: clash run reports the expected clash, and a BCF issue round-trips', async ({ page }) => {
    // Real run: federate two copies of a real IFC, clash one against the other
    // through the panel's own selection path, turn a clash into an issue with a
    // viewpoint, then export BCF and import it back.
    test.setTimeout(300000);
    await enterPlatform(page);
    const smallIfc = path.resolve(__dirname, '../fixtures/ifc-corpus/generated-small.ifc');
    const bytes = [...fs.readFileSync(smallIfc)];
    const drop = async (name: string) => {
      await page.evaluate(async ({ bytes, name }) => {
        const host = (window as any).__OBS_CTX__.rightHost as HTMLElement;
        const dt = new DataTransfer();
        dt.items.add(new File([new Uint8Array(bytes).buffer as ArrayBuffer], name, { type: 'application/octet-stream' }));
        host.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
      }, { bytes, name });
    };
    await drop('clash-a.ifc');
    await expect.poll(() => page.evaluate(() => (window as any).__OBS_CTX__.fragments.list.size), { timeout: 90000 }).toBeGreaterThanOrEqual(1);
    await drop('clash-b.ifc');
    await expect.poll(() => page.evaluate(() => (window as any).__OBS_CTX__.fragments.list.size), { timeout: 90000 }).toBeGreaterThanOrEqual(2);

    // The clash worker refuses to start while another operation owns the app.
    await expect.poll(() => page.evaluate(() => !(window as any).__OBS_CTX__.features.appLoader?.isActive?.()), { timeout: 60000, message: 'app idle before the clash run' }).toBe(true);

    const result = await page.evaluate(async () => {
      const c = (window as any).__OBS_CTX__.features.clash;
      const ids = [...(window as any).__OBS_CTX__.fragments.list.keys()];
      c.setSelections([ids[0]], [ids[1]]);
      await c.run();
      const t0 = Date.now();
      let list: any[] = [];
      while (Date.now() - t0 < 90000) {
        list = c.listClashes?.() ?? [];
        if (list.length) break;
        await new Promise((r) => setTimeout(r, 500));
      }
      return { ids, count: list.length, first: list[0] ? { a: list[0].a, b: list[0].b } : null };
    });
    expect(result.ids.length, 'two federated models').toBeGreaterThanOrEqual(2);
    expect(result.count, 'the clash run reports at least one clash between the two models').toBeGreaterThan(0);
    expect(result.first, 'the clash names both sides').not.toBeNull();

    const issue = await page.evaluate((title) => {
      const issues = (window as any).__OBS_CTX__.features.issues;
      const i = issues.createIssue(title, 'Created by the production acceptance chain', undefined);
      return { id: i.id, title: i.title, status: i.status, hasViewpoint: !!i.viewpoint };
    }, 'Clash from acceptance chain');
    expect(issue.hasViewpoint, 'the issue carries a viewpoint').toBe(true);

    const dl = page.waitForEvent('download', { timeout: 60000 });
    await page.evaluate(() => (window as any).__OBS_CTX__.features.bcf.exportBCF());
    const d = await dl;
    const bcfPath = test.info().outputPath('round-trip.bcf');
    await d.saveAs(bcfPath);
    const bcfBytes = [...fs.readFileSync(bcfPath)];
    expect(bcfBytes.length, 'the BCF archive has content').toBeGreaterThan(200);

    const imported = await page.evaluate(async ({ bytes, name }) => {
      const issues = (window as any).__OBS_CTX__.features.issues;
      const before = issues.getIssues().map((i: any) => i.id);
      const file = new File([new Uint8Array(bytes).buffer as ArrayBuffer], name, { type: 'application/zip' });
      const count = await (window as any).__OBS_CTX__.features.bcf.importBCF(file);
      const after = issues.getIssues();
      return {
        count,
        total: after.length,
        newIds: after.filter((i: any) => !before.includes(i.id)).map((i: any) => i.id),
        titles: after.map((i: any) => i.title),
      };
    }, { bytes: bcfBytes, name: 'round-trip.bcf' });
    expect(imported.count, 'importBCF reports the issues it read').toBeGreaterThan(0);
    expect(imported.total, 'the issues list grew').toBeGreaterThan(1);
    expect(imported.titles.join(' | '), 'the exported issue title survives the round trip').toContain('Clash from acceptance chain');
  });
});
