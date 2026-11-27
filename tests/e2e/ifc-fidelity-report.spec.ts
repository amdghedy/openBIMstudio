import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { openPaletteWith } from './palette';

/**
 * Per-entity IFC fidelity report UI (#106, X-8).
 *
 * Import leg: import a fixture with one preserved wall, one transformed
 * IfcWallStandardCase and one unsupported IfcSanitaryTerminal (plus the
 * project and site, which the report counts as preserved products — 5
 * products: 3 preserved / 1 degraded / 1 lost), open the Fidelity report
 * dialog from the import queue row, and assert the summary, the
 * non-preserved rows, the All-entities filter, the JSON download, and the
 * Locate link (selects + frames the element).
 *
 * Export leg: make the model editable, export the federated IFC, and
 * assert the export fidelity dialog appears with its own summary.
 *
 * Drives the visible UI and reads state only through the public
 * ctx.features API — the same surface other specs use.
 */

const FIDELITY_IFC = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');
FILE_NAME('fidelity.ifc','2026-01-01T00:00:00',(''),(''),'','','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCPROJECT('0YvctVUKr0kugbFTf53O9L',$,'P',$,$,$,$,(#20),#10);
#10=IFCUNITASSIGNMENT((#11));
#11=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);
#20=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#21,$);
#21=IFCAXIS2PLACEMENT3D(#22,$,$);
#22=IFCCARTESIANPOINT((0.,0.,0.));
#30=IFCSITE('2VqzM6bXH7ugTO1ZoXRFzp',$,'S',$,$,#31,$,$,.ELEMENT.,$,$,$,$,$);
#31=IFCLOCALPLACEMENT($,#21);
#40=IFCRELAGGREGATES('3VqzM6bXH7ugTO1ZoXRFzq',$,$,$,#1,(#30));
#50=IFCWALL('1VqzM6bXH7ugTO1ZoXRFzr',$,'Wall 1',$,$,#51,#60,$,.STANDARD.);
#51=IFCLOCALPLACEMENT(#31,#21);
#60=IFCPRODUCTDEFINITIONSHAPE($,$,(#61));
#61=IFCSHAPEREPRESENTATION(#20,'Body','SweptSolid',(#62));
#62=IFCEXTRUDEDAREASOLID(#63,#21,#64,3.);
#63=IFCRECTANGLEPROFILEDEF(.AREA.,$,#65,5.,0.2);
#64=IFCDIRECTION((0.,0.,1.));
#65=IFCAXIS2PLACEMENT2D(#66,$);
#66=IFCCARTESIANPOINT((0.,0.));
#70=IFCRELCONTAINEDINSPATIALSTRUCTURE('4VqzM6bXH7ugTO1ZoXRFzs',$,$,$,(#50,#80,#90),#30);
#80=IFCWALLSTANDARDCASE('0VqzM6bXH7ugTO1ZoXRFz0',$,'Std Wall',$,$,#51,#60,$,.STANDARD.);
#90=IFCSANITARYTERMINAL('3VqzM6bXH7ugTO1ZoXRFz1',$,'Terminal',$,$,#51,#60,$);
ENDSEC;
END-ISO-10303-21;
`;

async function enterPlatform(page: Page): Promise<void> {
  await page.goto('/');
  // Boot can take ~20 s on a loaded runner (SwiftShader + parallel CI);
  // wait for the landing screen rather than assuming a fixed budget.
  await page.locator('#obs-hero-3d').click({ timeout: 90000 });
  await expect(page.locator('.obs-home.is-open')).toHaveCount(0, { timeout: 30000 });
}

async function runCommand(page: Page, query: string, label: string): Promise<void> {
  await openPaletteWith(page, query);
  const palette = page.locator('#obs-command-palette');
  const row = palette.getByText(label, { exact: false }).first();
  await expect(row).toBeVisible({ timeout: 10000 });
  await row.click();
  await expect(palette).toBeHidden({ timeout: 10000 });
}

const selectionSnapshot = (page: Page) =>
  page.evaluate(() => {
    const snap = (window as any).__OBS_CTX__?.features?.selection?.snapshot?.() ?? {};
    return Object.entries(snap).map(([m, s]: [string, any]) => [m, [...(s as Set<number>)]]);
  });

test('IFC fidelity report: import dialog (summary, rows, download, Locate) + export dialog', async ({ page }, testInfo) => {
  test.setTimeout(240000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await enterPlatform(page);
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__?.fragments), { timeout: 30000 }).toBe(true);

  // 1. Import the fixture as a user drop.
  await page.evaluate(async (text) => {
    const host = (window as any).__OBS_CTX__.rightHost as HTMLElement;
    const dt = new DataTransfer();
    dt.items.add(new File([text], 'fidelity.ifc', { type: 'application/octet-stream' }));
    host.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, FIDELITY_IFC);
  await expect.poll(() => page.evaluate(() => (window as any).__OBS_CTX__.fragments.list.size), { timeout: 90000, message: 'IFC loaded' }).toBeGreaterThanOrEqual(1);

  // 2. Open the Fidelity report dialog from the import queue row.
  const fidelityBtn = page.getByRole('button', { name: 'Fidelity report' });
  await expect(fidelityBtn).toBeVisible({ timeout: 30000 });
  await fidelityBtn.click();
  const dialog = page.locator('#obs-fidelity-report');
  await expect(dialog).toBeVisible({ timeout: 10000 });
  const summary = dialog.locator('#obs-fidelity-summary');
  await expect(summary).toContainText('5 products');
  await expect(summary).toContainText('3 preserved');
  await expect(summary).toContainText('1 degraded');
  await expect(summary).toContainText('1 lost');

  // 3. Non-preserved rows only by default: transformed + unsupported.
  const rows = dialog.locator('#obs-fidelity-rows tr');
  await expect(rows).toHaveCount(2);
  await expect(dialog).toContainText('TYPE_NORMALISED');
  await expect(dialog).toContainText('UNKNOWN_TYPE');
  await expect(dialog).toContainText('0VqzM6bXH7ugTO1ZoXRFz0');
  await expect(dialog).toContainText('3VqzM6bXH7ugTO1ZoXRFz1');

  // 4. All-entities filter shows the preserved rows too.
  await dialog.getByRole('button', { name: /All entities/ }).click();
  await expect(rows).toHaveCount(5);
  await expect(dialog).toContainText('1VqzM6bXH7ugTO1ZoXRFzr');
  await dialog.getByRole('button', { name: /Non-preserved/ }).click();
  await expect(rows).toHaveCount(2);

  // 5. Download the machine-readable report and check its shape.
  const dl = page.waitForEvent('download', { timeout: 30000 });
  await dialog.getByRole('button', { name: 'Download report (JSON)' }).click();
  const d = await dl;
  expect(d.suggestedFilename()).toBe('fidelity-fidelity-report.json');
  const outPath = testInfo.outputPath('fidelity-report.json');
  await d.saveAs(outPath);
  const report = JSON.parse(await readFile(outPath, 'utf8'));
  expect(report.kind).toBe('import');
  expect(report.totalProducts).toBe(5);
  expect(report.rows).toHaveLength(5);
  expect(report.rows.map((r: any) => r.status).sort()).toEqual(['preserved', 'preserved', 'preserved', 'transformed', 'unsupported']);
  expect(report.rows.find((r: any) => r.status === 'transformed').reasonCodes).toContain('TYPE_NORMALISED');
  expect(report.rows.find((r: any) => r.status === 'unsupported').reasonCodes).toContain('UNKNOWN_TYPE');

  // 6. Locate the transformed wall: dialog closes, the element is selected.
  const locateBtn = dialog.locator("button[data-act='locate'][data-express-id='80']");
  await expect(locateBtn).toBeVisible({ timeout: 10000 });
  await locateBtn.click();
  await expect(dialog).toBeHidden({ timeout: 10000 });
  await expect.poll(() => selectionSnapshot(page), { timeout: 15000, message: 'located element selected' })
    .toEqual(expect.arrayContaining([expect.arrayContaining([expect.any(String), [80]])]));

  // 7. Export leg: make editable, export, the export dialog appears.
  await runCommand(page, 'Make model editable', 'Native IFC: Make model editable');
  await expect.poll(() => page.evaluate(() => (window as any).__OBS_CTX__?.features?.nativeIfc?.nativeIfcStatus?.()?.twinCount ?? 0), { timeout: 60000, message: 'native twin created' }).toBeGreaterThanOrEqual(1);
  const exportDl = page.waitForEvent('download', { timeout: 60000 });
  await runCommand(page, 'Export updated IFC', 'Native IFC: Export updated IFC');
  const ed = await exportDl;
  expect(ed.suggestedFilename().toLowerCase()).toContain('.ifc');
  await expect(dialog).toBeVisible({ timeout: 15000 });
  await expect(dialog.locator('#obs-fidelity-summary')).toContainText('source elements');
  await expect(dialog.locator('#obs-fidelity-summary')).toContainText('preserved');
  // Export rows have no Locate link: emitted ids belong to the exported file.
  await expect(dialog.locator("button[data-act='locate']")).toHaveCount(0);
  await dialog.locator('#obs-fidelity-done').click();
  await expect(dialog).toBeHidden({ timeout: 10000 });

  expect(errors, errors.join('\n')).toEqual([]);
});
