import { test, expect, type Page } from '@playwright/test';

// Real-browser sweep: create one element of EVERY authored type with its defaults and run the real validation
// gate on each mesh the renderer holds (the same per-mesh check the app's own commit and rebuild passes use).
// Reported in a SWEEP-TYPES block; the positive control is that the page and kernel are ready and at least the
// core structural types produced meshes. Findings from this block drive the next geometry fixes.

async function enterAuthoring(page: Page): Promise<void> {
  await page.goto('/');
  const card = page.locator('.obs-workspace-card[data-workspace="authoring"]');
  await expect(card).toBeVisible({ timeout: 90000 });
  await card.click();
  await expect(page.locator('.obs-home.is-open')).toHaveCount(0, { timeout: 15000 });
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 90000 });
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__?.features?.authoring?.createElementByType), { timeout: 30000 }).toBe(true);
  await expect.poll(() => page.evaluate(() => typeof (window as any).__OBS_CTX__?.features?.solidKernel?.gateSolid === 'function'), { timeout: 60000 }).toBe(true);
}

const TYPES = [
  'wall', 'slab', 'roof', 'ceiling', 'column', 'beam', 'brace', 'truss', 'footing', 'strip', 'pile',
  'duct', 'pipe', 'cable-tray', 'conduit', 'equipment', 'air-terminal', 'duct-accessory', 'plumbing-fixture',
  'sprinkler', 'fire-pump', 'panel', 'switch', 'outlet', 'junction-box', 'lighting-fixture', 'emergency-light',
  'transformer', 'generator', 'opening', 'shaft', 'vertical-opening', 'stairs', 'railing', 'ramp', 'curtain-wall',
  'duct-insulation', 'pipe-insulation', 'door', 'window',
];

test('every authored element type reported through the real validation gate', async ({ page }) => {
  test.setTimeout(300000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await enterAuthoring(page);

  const lines: string[] = [];
  const byType: Record<string, any> = {};
  let withMesh = 0;
  for (const [i, type] of TYPES.entries()) {
    const x = (i % 8) * 6, z = Math.floor(i / 8) * 6;
    const res = await page.evaluate(async (a) => {
      const ctx = (window as any).__OBS_CTX__;
      let id: any = null;
      try {
        id = await ctx.features.authoring.createElementByType(a.type, {
          point: [a.x, a.z], start: [a.x, a.z], end: [a.x + 3, a.z], polygon: [[a.x, a.z], [a.x + 3, a.z], [a.x + 3, a.z + 3], [a.x, a.z + 3]],
        });
      } catch (e) { return { created: false, error: String((e as Error).message || e) }; }
      if (!id) return { created: false, error: 'null' };
      const kernel = ctx.features.solidKernel;
      const meshes: any[] = [];
      ctx.world.scene.three.traverse((o: any) => { if (o.isMesh && o.userData?.elementId === id) meshes.push(o); });
      const counts: Record<string, number> = {};
      let volume = 0;
      for (const m of meshes) {
        m.updateMatrixWorld(true);
        const idx = m.geometry.getIndex()?.array ?? null;
        const g = kernel.gateSolid(kernel.threeGeometryToIndexedMesh(m.geometry.getAttribute('position').array, idx, m.matrixWorld.elements), id, {});
        volume += g.volume;
        for (const d of g.diagnostics) counts[d.code] = (counts[d.code] ?? 0) + 1;
      }
      return { created: true, meshes: meshes.length, volume, counts };
    }, { type, x, z });
    byType[type] = res;
    if (res.created && (res as any).meshes > 0) withMesh++;
    lines.push(res.created
      ? `${type}: meshes=${(res as any).meshes} volume=${(res as any).volume.toFixed(4)} diagnostics=${JSON.stringify((res as any).counts)}`
      : `${type}: NOT CREATED (${(res as any).error})`);
  }
  console.log('SWEEP-TYPES\n' + lines.join('\n'));
  expect(withMesh, 'at least the core types must produce meshes').toBeGreaterThan(10);
  // The default wall is the most-used element in the app: three layers, each a clean solid, real volume.
  const wall = byType.wall;
  expect(wall?.created, 'default wall created').toBe(true);
  expect(wall.meshes, 'default wall renders its three layers').toBeGreaterThanOrEqual(3);
  expect(wall.counts, 'default wall diagnostics').toEqual({});
  expect(wall.volume, 'default wall has real volume (3 m long)').toBeGreaterThan(0.5);
  // Floors, roofs and ceilings are created from a polygon: they must exist, be clean and have volume.
  for (const t of ['slab', 'roof']) {
    expect(byType[t]?.created, `${t} created from a polygon`).toBe(true);
    expect(byType[t].meshes, `${t} has a mesh`).toBeGreaterThan(0);
    expect(byType[t].counts, `${t} diagnostics`).toEqual({});
    expect(byType[t].volume, `${t} volume`).toBeGreaterThan(0.5);
  }
  expect(errors, errors.join('\n')).toEqual([]);
});

// A door and a window hosted on the default three-layer wall: the cut must go through every layer (wall volume
// drops by about the opening volume) and the cut layers plus the door/window parts are reported through the
// real gate (SWEEP-HOSTED). Diagnostics are reported; the volume drop and mesh counts are asserted.
test('hosted door and window cut all three wall layers', async ({ page }) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await enterAuthoring(page);

  const probe = (id: string) => page.evaluate((elementId) => {
    const ctx = (window as any).__OBS_CTX__;
    const kernel = ctx.features.solidKernel;
    const meshes: any[] = [];
    ctx.world.scene.three.traverse((o: any) => { if (o.isMesh && o.userData?.elementId === elementId) meshes.push(o); });
    const counts: Record<string, number> = {};
    let volume = 0;
    for (const m of meshes) {
      m.updateMatrixWorld(true);
      const idx = m.geometry.getIndex()?.array ?? null;
      const g = kernel.gateSolid(kernel.threeGeometryToIndexedMesh(m.geometry.getAttribute('position').array, idx, m.matrixWorld.elements), elementId, {});
      volume += g.volume;
      for (const d of g.diagnostics) counts[d.code] = (counts[d.code] ?? 0) + 1;
    }
    const cutFailed = meshes.map((m: any) => m.userData?.cutFailedOpenings).filter(Boolean);
    const notes = meshes.map((m: any) => m.userData?.combinedCutNote).filter(Boolean);
    return { meshes: meshes.length, volume, counts, cutFailed, notes, parts: meshes.map((m: any) => `${(m.parent?.name || m.name || 'mesh')}:${m.geometry.getAttribute('position').count}v`) };
  }, id);

  const wallId = await page.evaluate(async () => (window as any).__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [6, 0] }));
  expect(wallId, 'wall created').toBeTruthy();
  const before = await probe(wallId);
  expect(before.meshes, 'uncut wall has its three layers').toBeGreaterThanOrEqual(3);

  const lines: string[] = [`wall uncut: meshes=${before.meshes} volume=${before.volume.toFixed(4)} diagnostics=${JSON.stringify(before.counts)}`];
  for (const [kind, offset] of [['door', 1.5], ['window', 4.2]] as const) {
    const id = await page.evaluate(async (a) => (window as any).__OBS_CTX__.features.authoring.createElementByType(a.kind, { offsetAlongHost: a.offset }, a.hostId), { kind, offset, hostId: wallId });
    expect(id, `${kind} created on the wall`).toBeTruthy();
    await expect.poll(async () => (await probe(id)).meshes, { timeout: 20000, message: `${kind} has meshes` }).toBeGreaterThan(0);
    const r = await probe(id);
    lines.push(`${kind}: meshes=${r.meshes} volume=${r.volume.toFixed(4)} diagnostics=${JSON.stringify(r.counts)}`);
  }
  // The wall rebuild is async: wait until its volume stops changing, then report how much the openings removed.
  let last = -1;
  await expect.poll(async () => { const v = (await probe(wallId)).volume; const stable = Math.abs(v - last) < 1e-9; last = v; return stable; }, { timeout: 30000, intervals: [800] }).toBe(true);
  const hosted = await page.evaluate((hostId) => {
    const ctx = (window as any).__OBS_CTX__;
    return ctx.features.authoring.getElements().filter((e: any) => e.hostId === hostId || e.id === hostId)
      .map((e: any) => ({ type: e.type, hostId: e.hostId, params: e.params, layers: e.properties?.layers }));
  }, wallId);
  lines.push('elements=' + JSON.stringify(hosted));
  const quarantined = await page.evaluate(() => (window as any).__OBS_CTX__.features.solidKernel.listQuarantinedSolids()
    .map((q: any) => ({ id: q.id, volume: q.volume, diagnostics: q.diagnostics })));
  lines.push('quarantined=' + JSON.stringify(quarantined));
  const after = await probe(wallId);
  lines.push(`wall cut: meshes=${after.meshes} volume=${after.volume.toFixed(4)} removed=${(before.volume - after.volume).toFixed(4)} cutFailed=${JSON.stringify(after.cutFailed)} notes=${JSON.stringify(after.notes).slice(0, 1500)} diagnostics=${JSON.stringify(after.counts)} parts=${after.parts.join(',')}`);
  console.log('SWEEP-HOSTED\n' + lines.join('\n'));
  // A 0.9 x 2.1 door and a window (>= 1 m2) through a 0.255 m wall remove roughly 0.7-0.9 m3; the old swapped
  // hole box removed only 0.14. Bound it from both sides so neither under- nor over-cutting passes.
  expect(before.volume - after.volume, 'door and window remove their opening volume from all layers').toBeGreaterThan(0.6);
  expect(before.volume - after.volume, 'cut stays inside the openings').toBeLessThan(1.1);
  expect(after.cutFailed, 'no opening is flagged FAILED TO CUT on any layer').toEqual([]);
  expect(after.meshes, 'cut wall still renders its three layers').toBeGreaterThanOrEqual(3);
  expect(errors, errors.join('\n')).toEqual([]);
});
