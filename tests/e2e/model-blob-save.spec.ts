import { test, expect, type Page } from '@playwright/test';
import { openPaletteWith } from './palette';

/**
 * Model blobs must survive a save / reload round-trip in WebKit.
 *
 * Regression test for the WebKit save hang (2026-12-02): WebKit's
 * IndexedDB cannot store Blob/File values — every put of one fails with
 * `UnknownError: Error preparing Blob/File data to be stored in object
 * store` — and the failed put aborted the import transaction, which left
 * every later save queued behind it so getSaveState() stuck at "saving"
 * forever. Model payloads are therefore persisted as raw bytes
 * (src/modules/projects/store.ts). This spec fails on the Blob-storing
 * code (the import's putImportedModel aborts, the save never lands) and
 * passes once payloads are stored as bytes.
 *
 * Deliberately smaller than edit-undo-save.spec.ts: no edit/undo, so a
 * failure here isolates the blob persistence path from the history path.
 */

const WALL_IFC = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');
FILE_NAME('wall.ifc','2026-01-01T00:00:00',(''),(''),'','','');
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
#70=IFCRELCONTAINEDINSPATIALSTRUCTURE('4VqzM6bXH7ugTO1ZoXRFzs',$,$,$,(#50),#30);
ENDSEC;
END-ISO-10303-21;
`;

/** Leave the welcome screen the way a user does (the 3D BIM Platform card). */
async function enterPlatform(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 90000 });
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

test('model blob persists: import, save, reload', async ({ page }) => {
  test.setTimeout(240000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));

  await enterPlatform(page);
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__?.features?.authoring), { timeout: 30000 }).toBe(true);

  // 1. New project.
  await runCommand(page, 'New project', 'New project');
  const nameInput = page.locator('.obs-form-modal input').first();
  await expect(nameInput).toBeVisible({ timeout: 10000 });
  await nameInput.fill('E2E model-blob-save');
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('obs.projects.lastId')), { timeout: 30000 }).not.toBeNull();
  const projectId = (await page.evaluate(() => localStorage.getItem('obs.projects.lastId'))) as string;
  await expect.poll(() => page.evaluate(() => (window as any).__OBS_CTX__?.features?.projects?.isTransitioning?.() ?? false), { timeout: 30000 }).toBe(false);

  // Watch committed database writes, not the document after Ctrl+S. A later
  // full save can hide the import transaction's stale checksum.
  await page.evaluate((id) => {
    const seen: Array<Promise<boolean>> = [];
    const canonical = (value: any): string => {
      if (value == null) return "null";
      if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
      if (typeof value === "object") return `{${Object.keys(value).sort()
        .filter((key) => !["undefined", "function", "symbol"].includes(typeof value[key]))
        .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
      return JSON.stringify(value) ?? "null";
    };
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      const request = original.call(this, value, key);
      if (this.name === "projects" && value?.id === id && value.models?.length) {
        const { integrity, ...doc } = value;
        const encoded = new TextEncoder().encode(canonical(doc));
        const verified = crypto.subtle.digest("SHA-256", encoded).then((digest) =>
          [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("") === integrity?.docSha256);
        this.transaction.addEventListener("complete", () => { seen.push(verified); });
      }
      return request;
    };
    (window as any).__testImportIntegrity = seen;
  }, projectId);

  // 2. Import the IFC as a user drop (the real import path). The import
  // stores the model payload via putImportedModel — the call that aborted
  // its transaction on WebKit while payloads were Blobs.
  await page.evaluate(async (text) => {
    const host = (window as any).__OBS_CTX__.rightHost as HTMLElement;
    const dt = new DataTransfer();
    dt.items.add(new File([text], 'wall.ifc', { type: 'application/octet-stream' }));
    host.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, WALL_IFC);
  await expect.poll(() => page.evaluate(() => (window as any).__OBS_CTX__.fragments.list.size), { timeout: 90000, message: 'IFC loaded' }).toBeGreaterThanOrEqual(1);

  await expect.poll(() => page.evaluate(() => (window as any).__testImportIntegrity.length), {
    timeout: 30000, message: 'import metadata reached storage',
  }).toBeGreaterThan(0);
  const committedChecks = await page.evaluate(() => Promise.all((window as any).__testImportIntegrity));
  expect(committedChecks.every(Boolean), 'all committed model metadata writes have matching checksums').toBe(true);

  // 3. Ctrl+S — the save must reach "saved", not stick at "saving".
  await page.keyboard.press('Control+s');
  await expect.poll(() => page.evaluate(() => (window as any).__OBS_CTX__?.features?.projects?.getSaveState?.()?.state ?? null), { timeout: 30000, message: 'project saved' }).toBe('saved');

  // 4. Reload. Boot auto-reopens the last project; the imported model is
  // back only if its payload was really persisted and re-read.
  await page.reload();
  await expect.poll(() => page.evaluate(() => (window as any).__OBS_CTX__?.features?.projects?.getCurrentProject?.()?.id ?? null), { timeout: 90000, message: 'project auto-reopened' }).toBe(projectId);
  await expect(page.locator('.obs-home.is-open')).toHaveCount(0, { timeout: 60000 });
  await expect.poll(() => page.evaluate(() => (window as any).__OBS_CTX__?.fragments?.list?.size ?? 0), { timeout: 90000, message: 'imported model restored' }).toBeGreaterThanOrEqual(1);

  const fatal = errors.filter((e) => /pageerror/.test(e));
  expect(fatal, `uncaught page errors: ${fatal.join('\n')}`).toEqual([]);
});
