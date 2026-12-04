import { test, expect, type Page } from '@playwright/test';
import * as fs from 'node:fs';
import { openPaletteWith } from './palette';

// Phase 1: BLOCK creates a native definition and replaces the selection with ONE reference; EXPLODE gives
// the geometry back; UNDO / REDO move the whole transaction (entities + block table) together.
const D = (...a: (string | number)[]) => a.join('\n') + '\n';
const dxf = D(0, 'SECTION', 2, 'ENTITIES', 0, 'LINE', 8, '0', 10, 0, 20, 0, 11, 10, 21, 10, 0, 'CIRCLE', 8, '0', 10, 5, 20, 5, 40, 2, 0, 'ENDSEC', 0, 'EOF');

test('2D editor: native BLOCK / EXPLODE / UNDO / REDO', async ({ page }) => {
  test.setTimeout(150000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || e)));
  await page.goto('/');
  await page.locator('#obs-hero-3d').click({ timeout: 30000 });
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__), { timeout: 30000 }).toBe(true);
  await openPaletteWith(page, 'Drawing Editor');
  await page.keyboard.press('Enter');
  await expect(page.locator('.obs-cad-shell, .obs-cad-viewer').first()).toBeVisible({ timeout: 30000 });
  const cmd = page.locator('[data-r=cmd]').first();
  await expect.poll(async () => (await page.locator('[data-r=cmd]').count()) > 0, { timeout: 15000 }).toBe(true);
  const run = async (c: string) => { await cmd.fill(c); await cmd.press('Enter'); };
  const census = async (): Promise<Record<string, number>> => {
    await run('CENSUS');
    const text = await page.locator('[data-r=cmdhist]').first().innerText();
    const lines = text.split('\n').filter((l) => /CENSUS: /.test(l));
    const last = lines[lines.length - 1] ?? '';
    return Object.fromEntries([...last.matchAll(/([A-Z]+)=(\d+)/g)].map((m) => [m[1], Number(m[2])]));
  };
  await page.locator('[data-r=importfile]').first().setInputFiles({ name: 'two.dxf', mimeType: 'text/plain', buffer: Buffer.from(dxf) });
  await expect.poll(async () => (await census()).LINE ?? 0, { timeout: 15000 }).toBe(1);

  await run('SELECTALL');
  await run('BLOCK');
  const name = page.locator('.obs-form-modal input[type=text]').first();
  await expect(name).toBeVisible({ timeout: 10000 });
  await name.fill('DOOR');
  await name.press('Enter');
  await expect.poll(async () => (await census()).INSERT ?? 0, { timeout: 10000 }).toBe(1);
  expect((await census()).LINE ?? 0).toBe(0);

  await run('EXPLODE');
  await expect.poll(async () => (await census()).LINE ?? 0, { timeout: 10000 }).toBe(1);
  expect((await census()).CIRCLE ?? 0).toBe(1);
  expect((await census()).INSERT ?? 0).toBe(0);

  await run('UNDO');
  await expect.poll(async () => (await census()).INSERT ?? 0, { timeout: 10000 }).toBe(1);
  await run('UNDO');
  await expect.poll(async () => (await census()).LINE ?? 0, { timeout: 10000 }).toBe(1);
  expect((await census()).INSERT ?? 0).toBe(0);
  await run('REDO');
  await expect.poll(async () => (await census()).INSERT ?? 0, { timeout: 10000 }).toBe(1);
  expect(errors, 'page errors: ' + errors.join(' | ')).toEqual([]);
});

// ATTDEF authoring: definitions are collected from the command line, validated, listed and discarded on request.
test('2D editor: ATTDEF collects attribute definitions for the next BLOCK', async ({ page }) => {
  test.setTimeout(120000);
  await page.goto('/');
  await page.locator('#obs-hero-3d').click({ timeout: 30000 });
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__), { timeout: 30000 }).toBe(true);
  await openPaletteWith(page, 'Drawing Editor');
  await page.keyboard.press('Enter');
  await expect(page.locator('.obs-cad-shell, .obs-cad-viewer').first()).toBeVisible({ timeout: 30000 });
  const cmd = page.locator('[data-r=cmd]').first();
  const run = async (c: string) => { await cmd.fill(c); await cmd.press('Enter'); };
  const hist = async () => page.locator('[data-r=cmdhist]').first().innerText();
  await run('ATTDEF');
  await expect.poll(hist).toContain('ATTDEF: none waiting');
  await run('ATTDEF ROOMNO 1,2 2.5 101');
  await expect.poll(hist).toMatch(/"ROOMNO" at 1\.0+ mm,2\.0+ mm/);
  await run('ATTDEF BAD');
  await expect.poll(hist).toContain('ATTDEF: ATTDEF needs an insertion point');
  await run('ATTDEF LIST');
  await expect.poll(hist).toMatch(/1 waiting for the next BLOCK: ROOMNO@1\.0+ mm,2\.0+ mm/);
  await run('ATTDEF CLEAR');
  await expect.poll(hist).toContain('discarded 1 waiting definition');
});

// ── Slice 3 (Phase 2c): browser coverage for the untested M2b paths ──
// INSERT attribute prompts + MINSERT dialog, ATTEDIT with undo/redo, WBLOCK
// round-trip, and the NATIVEBLOCKS open gate (DXF pair + DWG round-trip).
// The plan named sample_2018.dwg for the DWG leg; that fixture holds no block
// references (verified 2026-12-02: native parse gives LINE/CIRCLE/LWPOLYLINE/
// TEXT only), so the DWG leg round-trips a DWGSAVE of a drawing that has one.

const chairDxf = D(
  0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1015', 0, 'ENDSEC',
  0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER', 70, 1, 0, 'LAYER', 2, '0', 70, 0, 62, 7, 6, 'CONTINUOUS', 0, 'ENDTAB', 0, 'ENDSEC',
  0, 'SECTION', 2, 'BLOCKS',
  0, 'BLOCK', 8, '0', 2, 'CHAIR', 70, 0, 10, 10, 20, 20, 30, 0, 3, 'CHAIR',
  0, 'LINE', 8, '0', 10, 10, 20, 20, 30, 0, 11, 30, 21, 20, 31, 0,
  0, 'LWPOLYLINE', 8, '0', 90, 3, 70, 0, 10, 10, 20, 20, 10, 10, 20, 40, 10, 30, 20, 40,
  0, 'ENDBLK', 8, '0',
  0, 'ENDSEC',
  0, 'SECTION', 2, 'ENTITIES',
  0, 'INSERT', 8, '0', 2, 'CHAIR', 10, 0, 20, 0, 30, 0,
  0, 'INSERT', 8, '0', 2, 'CHAIR', 10, 100, 20, 0, 30, 0,
  0, 'ENDSEC', 0, 'EOF',
);

/** Minimal DXF record splitter (the A11 pattern). */
function dxfRecords(text: string): { type: string; groups: Map<number, string[]> }[] {
  const lines = text.split(/\r?\n/);
  const recs: { type: string; groups: Map<number, string[]> }[] = [];
  let cur: { type: string; groups: Map<number, string[]> } | null = null;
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
const recVal = (r: { groups: Map<number, string[]> }, code: number): string | undefined => r.groups.get(code)?.[0]?.trim();

async function openEditor(page: Page): Promise<{ errors: string[]; run: (c: string) => Promise<void>; hist: () => Promise<string>; census: () => Promise<Record<string, number>> }> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || e)));
  await page.goto('/');
  await page.locator('#obs-hero-3d').click({ timeout: 30000 });
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__), { timeout: 30000 }).toBe(true);
  await openPaletteWith(page, 'Drawing Editor');
  await page.keyboard.press('Enter');
  await expect(page.locator('.obs-cad-shell, .obs-cad-viewer').first()).toBeVisible({ timeout: 30000 });
  const cmd = page.locator('[data-r=cmd]').first();
  await expect.poll(async () => (await page.locator('[data-r=cmd]').count()) > 0, { timeout: 15000 }).toBe(true);
  const run = async (c: string) => { await cmd.fill(c); await cmd.press('Enter'); };
  const hist = async () => page.locator('[data-r=cmdhist]').first().innerText();
  const census = async (): Promise<Record<string, number>> => {
    await run('CENSUS');
    const lines = (await hist()).split('\n').filter((l) => /CENSUS: /.test(l));
    const last = lines[lines.length - 1] ?? '';
    return Object.fromEntries([...last.matchAll(/([A-Z]+)=(\d+)/g)].map((m) => [m[1], Number(m[2])]));
  };
  return { errors, run, hist, census };
}

/** Import two.dxf and define DOOR (LINE+CIRCLE) carrying attdef ROOMNO (default 101). Leaves one reference. */
async function makeDoor(page: Page, run: (c: string) => Promise<void>, census: () => Promise<Record<string, number>>): Promise<void> {
  await page.locator('[data-r=importfile]').first().setInputFiles({ name: 'two.dxf', mimeType: 'text/plain', buffer: Buffer.from(dxf) });
  await expect.poll(async () => (await census()).LINE ?? 0, { timeout: 15000 }).toBe(1);
  await run('ATTDEF ROOMNO 1,2 2.5 101');
  await run('SELECTALL');
  await run('BLOCK');
  const name = page.locator('.obs-form-modal input[type=text]').first();
  await expect(name).toBeVisible({ timeout: 10000 });
  await name.fill('DOOR');
  await name.press('Enter');
  await expect.poll(async () => (await census()).INSERT ?? 0, { timeout: 10000 }).toBe(1);
}

async function clickCanvasCentre(page: Page): Promise<void> {
  const box = (await page.locator('[data-r=cv]').first().boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

async function saveDxf(page: Page, run: (c: string) => Promise<void>, out: string): Promise<string> {
  const dl = page.waitForEvent('download', { timeout: 60000 });
  await run('QSAVE');
  const d = await dl;
  await d.saveAs(out);
  return fs.readFileSync(out, 'utf8');
}

const modalField = (page: Page, label: string) => page.locator(`.obs-form-modal div:has(> label:text-is("${label}")) input`).first();
const modalButton = (page: Page, label: string) => page.locator('.obs-form-modal button', { hasText: label }).last();

test('2D editor: INSERT prompts for attributes and MINSERT writes a 2x2 array', async ({ page }, testInfo) => {
  test.setTimeout(180000);
  const { errors, run, hist, census } = await openEditor(page);
  await makeDoor(page, run, census);

  await run('INSERT');
  await expect(page.locator('.obs-form-modal', { hasText: 'Insert Block' })).toBeVisible({ timeout: 10000 });
  await modalField(page, 'Columns (MINSERT)').fill('2');
  await modalField(page, 'Rows (MINSERT)').fill('2');
  await modalField(page, 'Column spacing').fill('20');
  await modalField(page, 'Row spacing').fill('20');
  await modalButton(page, 'Place').click();

  // The attribute prompt follows the insert dialog (attdef ROOMNO, default 101).
  await expect(page.locator('.obs-form-modal', { hasText: 'Attributes — DOOR' })).toBeVisible({ timeout: 10000 });
  await page.locator('.obs-form-modal input[type=text]').first().fill('202');
  await modalButton(page, 'OK').click();

  await expect.poll(hist, { timeout: 10000 }).toContain('_INSERT — click to place');
  await clickCanvasCentre(page);
  await expect.poll(async () => (await census()).INSERT ?? 0, { timeout: 10000 }).toBe(2);
  await page.keyboard.press('Escape');

  const text = await saveDxf(page, run, testInfo.outputPath('minsert.dxf'));
  const recs = dxfRecords(text);
  const array = recs.find((r) => r.type === 'INSERT' && recVal(r, 2) === 'DOOR' && recVal(r, 70) === '2');
  expect(array, 'no 2-column MINSERT INSERT for DOOR in the saved DXF').toBeTruthy();
  expect(recVal(array!, 71)).toBe('2');
  expect(Number(recVal(array!, 44))).toBeCloseTo(20, 5);
  expect(Number(recVal(array!, 45))).toBeCloseTo(20, 5);
  const attrib = recs.find((r) => r.type === 'ATTRIB' && recVal(r, 2) === 'ROOMNO' && recVal(r, 1) === '202');
  expect(attrib, 'the prompted attribute value 202 is missing from the saved DXF').toBeTruthy();
  expect(errors, 'page errors: ' + errors.join(' | ')).toEqual([]);
});

test('2D editor: ATTEDIT changes an attribute value and UNDO/REDO move it', async ({ page }, testInfo) => {
  test.setTimeout(180000);
  const { errors, run, hist, census } = await openEditor(page);
  await makeDoor(page, run, census);

  const attribValue = async (out: string): Promise<string | undefined> => {
    const recs = dxfRecords(await saveDxf(page, run, out));
    return recVal(recs.find((r) => r.type === 'ATTRIB' && recVal(r, 2) === 'ROOMNO') ?? { groups: new Map() }, 1);
  };
  expect(await attribValue(testInfo.outputPath('attedit-before.dxf'))).toBe('101');

  await run('SELECTALL');
  await run('ATTEDIT');
  await expect(page.locator('.obs-form-modal', { hasText: 'Edit attributes — DOOR' })).toBeVisible({ timeout: 10000 });
  await page.locator('.obs-form-modal input[type=text]').first().fill('303');
  await modalButton(page, 'Apply').click();
  await expect.poll(hist, { timeout: 10000 }).toContain('ATTEDIT: updated ROOMNO.');
  expect(await attribValue(testInfo.outputPath('attedit-after.dxf'))).toBe('303');

  await run('UNDO');
  expect(await attribValue(testInfo.outputPath('attedit-undo.dxf'))).toBe('101');
  await run('REDO');
  expect(await attribValue(testInfo.outputPath('attedit-redo.dxf'))).toBe('303');
  expect(errors, 'page errors: ' + errors.join(' | ')).toEqual([]);
});

test('2D editor: WBLOCK writes the definition and the file re-opens with it intact', async ({ page }, testInfo) => {
  test.setTimeout(180000);
  const { errors, run, hist, census } = await openEditor(page);
  await makeDoor(page, run, census);

  await run('SELECTALL');
  const dl = page.waitForEvent('download', { timeout: 60000 });
  await run('WBLOCK');
  await expect(page.locator('.obs-form-modal', { hasText: 'Write Block' })).toBeVisible({ timeout: 10000 });
  await page.locator('.obs-form-modal input[type=text]').first().fill('DOORFILE');
  await modalButton(page, 'Save DXF').click();
  const d = await dl;
  const out = testInfo.outputPath('DOORFILE.dxf');
  await d.saveAs(out);
  await expect.poll(hist, { timeout: 10000 }).toMatch(/WBLOCK: wrote DOORFILE\.dxf \(1 object\(s\), 1 block definition\(s\)\)/);

  const recs = dxfRecords(fs.readFileSync(out, 'utf8'));
  expect(recs.some((r) => r.type === 'BLOCK' && recVal(r, 2) === 'DOOR'), 'DOOR definition missing from the WBLOCK file').toBe(true);
  expect(recs.some((r) => r.type === 'ATTDEF' && recVal(r, 2) === 'ROOMNO'), 'ROOMNO attdef missing from the WBLOCK file').toBe(true);
  expect(recs.some((r) => r.type === 'INSERT' && recVal(r, 2) === 'DOOR'), 'DOOR reference missing from the WBLOCK file').toBe(true);

  await run('NATIVEBLOCKS ON');
  await page.locator('[data-r=importfile]').first().setInputFiles({ name: 'DOORFILE.dxf', mimeType: 'text/plain', buffer: fs.readFileSync(out) });
  await expect.poll(async () => (await census()).INSERT ?? 0, { timeout: 30000 }).toBe(2);
  expect(errors, 'page errors: ' + errors.join(' | ')).toEqual([]);
});

test('2D editor: NATIVEBLOCKS ON keeps DXF references native on open', async ({ page }) => {
  test.setTimeout(180000);
  const { errors, run, hist, census } = await openEditor(page);
  await run('NATIVEBLOCKS ON');
  await expect.poll(hist, { timeout: 10000 }).toContain('NATIVEBLOCKS: ON');
  await page.locator('[data-r=importfile]').first().setInputFiles({ name: 'chair.dxf', mimeType: 'text/plain', buffer: Buffer.from(chairDxf) });
  await expect.poll(async () => (await census()).INSERT ?? 0, { timeout: 30000 }).toBe(2);
  expect((await census()).LINE ?? 0).toBe(0);
  expect(errors, 'page errors: ' + errors.join(' | ')).toEqual([]);
});

test('2D editor: NATIVEBLOCKS OFF expands DXF references on open (control)', async ({ page }) => {
  test.setTimeout(180000);
  const { errors, run, census } = await openEditor(page);
  await run('NATIVEBLOCKS OFF');
  await page.locator('[data-r=importfile]').first().setInputFiles({ name: 'chair.dxf', mimeType: 'text/plain', buffer: Buffer.from(chairDxf) });
  await expect.poll(async () => (await census()).LINE ?? 0, { timeout: 30000 }).toBe(2);
  expect((await census()).INSERT ?? 0).toBe(0);
  expect(errors, 'page errors: ' + errors.join(' | ')).toEqual([]);
});

test('2D editor: a DWGSAVE round-trip re-opens native under NATIVEBLOCKS ON', async ({ page }, testInfo) => {
  test.setTimeout(240000);
  const { errors, run, census } = await openEditor(page);
  await makeDoor(page, run, census);

  const dl = page.waitForEvent('download', { timeout: 90000 });
  await run('DWGSAVE');
  const d = await dl;
  const out = testInfo.outputPath('door-roundtrip.dwg');
  await d.saveAs(out);
  expect(fs.statSync(out).size).toBeGreaterThan(0);

  await run('NATIVEBLOCKS ON');
  await page.locator('[data-r=importfile]').first().setInputFiles(out);
  await expect.poll(async () => (await census()).INSERT ?? 0, { timeout: 60000 }).toBeGreaterThanOrEqual(2);
  expect(errors, 'page errors: ' + errors.join(' | ')).toEqual([]);
});
