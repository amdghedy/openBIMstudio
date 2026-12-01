import { test, expect } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';

// Browser proof for "IFC import adopts the file's coordinate system when the project has none".
// Drops the vendored third-party Gymzaal Amersfoort IFC (carries IfcProjectedCRS EPSG:28992 + IfcMapConversion)
// onto the viewer through the real import path and asserts the user is told, in the UI, where the CRS came from.
// Run: npx playwright test tests/e2e/georef-import.spec.ts --project=chromium

const IFC = fs.readFileSync(path.join(process.cwd(), 'tests', 'fixtures', 'ifc-corpus', 'third-party', 'gymzaal-amersfoort.ifc'), 'utf8');

test('importing a georeferenced IFC adopts its coordinate system and says so', async ({ page }) => {
  test.setTimeout(240000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await page.locator('#obs-hero-3d').click({ timeout: 30000 });
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__?.fragments), { timeout: 30000 }).toBe(true);
  await page.evaluate(() => {
    (window as any).__toastLog = [];
    window.addEventListener('obs-toast', (e: any) =>
      (window as any).__toastLog.push([String(e.detail?.kind ?? ''), String(e.detail?.message ?? '')]));
  });
  await page.evaluate(async (text) => {
    const host = (window as any).__OBS_CTX__.rightHost as HTMLElement;
    const dt = new DataTransfer();
    dt.items.add(new File([text], 'gymzaal-amersfoort.ifc', { type: 'application/octet-stream' }));
    host.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, IFC);
  await expect.poll(
    () => page.evaluate(() => ((window as any).__toastLog as Array<[string, string]>).map((t) => t[1]).join(' || ')),
    { timeout: 120000, message: 'a "Coordinate system taken from" notice' },
  ).toContain('Coordinate system taken from gymzaal-amersfoort.ifc');
  const log = await page.evaluate(() => (window as any).__toastLog as Array<[string, string]>);
  const hit = log.find((t) => t[1].includes('Coordinate system taken from'))!;
  expect(hit[0], 'adoption is a success notice').toBe('success');
  expect(hit[1]).toContain('EPSG:28992');
  expect(errors.filter((e) => !/ResizeObserver/.test(e)), 'no page errors').toEqual([]);
});
