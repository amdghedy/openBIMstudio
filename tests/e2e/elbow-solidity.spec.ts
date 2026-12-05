import { test, expect, type Page } from '@playwright/test';

// Real-browser sweep: build one elbow of each MEP kind and run the REAL validation gate on the mesh the
// renderer actually holds. Every elbow kind must be clean: round ones since #458 capped the tube, rectangular ones since the loft's cap winding was fixed.
// Run: npx playwright test tests/e2e/elbow-solidity.spec.ts --project=chromium

async function enterAuthoring(page: Page): Promise<void> {
  await page.goto('/');
  const card = page.locator('.obs-workspace-card[data-workspace="authoring"]');
  await expect(card).toBeVisible({ timeout: 90000 });
  await card.click();
  await expect(page.locator('.obs-home.is-open')).toHaveCount(0, { timeout: 15000 });
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 90000 });
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__?.features?.authoring?.createElementByType), { timeout: 30000 }).toBe(true);
}

const KINDS: Array<{ parentType: string; round: boolean; thickness: number; height: number }> = [
  { parentType: 'pipe', round: true, thickness: 0.2, height: 0.2 },
  { parentType: 'conduit', round: true, thickness: 0.1, height: 0.1 },
  { parentType: 'duct', round: false, thickness: 0.4, height: 0.3 },
  { parentType: 'cable-tray', round: false, thickness: 0.3, height: 0.1 },
];

test('every elbow kind is watertight with consistent winding', async ({ page }) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await enterAuthoring(page);

  // The authoring-core boot step registers the kernel after the workspace opens; wait for it and, if it never
  // shows up, fail with the feature keys that do exist instead of a bare TypeError.
  await expect.poll(
    () => page.evaluate(() => typeof (window as any).__OBS_CTX__?.features?.solidKernel?.gateSolid === 'function'
      ? 'ready'
      : 'missing; kernel-like features: ' + Object.keys((window as any).__OBS_CTX__?.features ?? {}).filter((k) => /solid|kernel|geom/i.test(k)).join(',')),
    { timeout: 60000, message: 'ctx.features.solidKernel.gateSolid is registered' },
  ).toBe('ready');

  const lines: string[] = [];
  for (const [i, k] of KINDS.entries()) {
    const id = await page.evaluate(async (a) => (window as any).__OBS_CTX__.features.authoring.createElementByType('fitting', {
      point: [a.x, 0], height: a.height, thickness: a.thickness, parentType: a.parentType, fittingKind: 'elbow', angleIn: 0, angleOut: Math.PI / 2,
    }), { ...k, x: i * 3 });
    expect(id, `${k.parentType} elbow created`).toBeTruthy();
    // Positive control: the mesh must be findable in the scene, else the check below would pass vacuously.
    const probe = (elementId: string) => {
      const ctx = (window as any).__OBS_CTX__;
      const kernel = ctx.features.solidKernel;
      let found: any = null;
      ctx.world.scene.three.traverse((o: any) => { if (!found && o.isMesh && o.userData?.elementId === elementId) found = o; });
      if (!found) return null;
      found.updateMatrixWorld(true);
      const idx = found.geometry.getIndex()?.array ?? null;
      const g = kernel.gateSolid(kernel.threeGeometryToIndexedMesh(found.geometry.getAttribute('position').array, idx, found.matrixWorld.elements), elementId, {});
      const counts: Record<string, number> = {};
      for (const d of g.diagnostics) counts[d.code] = (counts[d.code] ?? 0) + 1;
      return { verdict: g.verdict as string, volume: g.volume as number, counts };
    };
    // Positive control: the mesh must be found in the scene, else the checks below would pass vacuously.
    await expect.poll(() => page.evaluate(probe, id), { timeout: 20000, message: `${k.parentType} elbow mesh found in scene` }).not.toBeNull();
    const verdict = (await page.evaluate(probe, id))!;
    lines.push(`${k.parentType} elbow: verdict=${verdict.verdict} volume=${verdict.volume.toFixed(5)} diagnostics=${JSON.stringify(verdict.counts)}`);
    // Round: capped tube (#458). Rectangular: loft cap winding fixed with loftRingsToMesh. Every kind must be clean.
    expect(verdict.counts, `${k.parentType} elbow diagnostics`).toEqual({});
    expect(verdict.volume, `${k.parentType} elbow volume`).toBeGreaterThan(0);
  }
  console.log('SWEEP-ELBOWS\n' + lines.join('\n'));
  expect(errors, errors.join('\n')).toEqual([]);
});

// Non-elbow fittings (tee, cross, wye, cap, transition, union) are groups of several meshes; the app's own gate
// validates each mesh of an element, so this does too. Reported in a SWEEP-FITTINGS block (not yet asserted clean):
// the positive control is that every fitting produced at least one mesh.
test('every other fitting kind is reported through the real validation gate', async ({ page }) => {
  test.setTimeout(240000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await enterAuthoring(page);
  await expect.poll(
    () => page.evaluate(() => typeof (window as any).__OBS_CTX__?.features?.solidKernel?.gateSolid === 'function'),
    { timeout: 60000, message: 'ctx.features.solidKernel.gateSolid is registered' },
  ).toBe(true);

  const combos: Array<{ kind: string; parentType: string; thickness: number; height: number }> = [];
  for (const kind of ['tee', 'cross', 'wye', 'cap', 'transition', 'union']) {
    combos.push({ kind, parentType: 'pipe', thickness: 0.2, height: 0.2 });
    combos.push({ kind, parentType: 'duct', thickness: 0.4, height: 0.3 });
  }
  const lines: string[] = [];
  const volumes: Record<string, number> = {};
  for (const [i, c] of combos.entries()) {
    const id = await page.evaluate(async (a) => (window as any).__OBS_CTX__.features.authoring.createElementByType('fitting', {
      point: [a.x, 0], height: a.height, thickness: a.thickness, parentType: a.parentType, fittingKind: a.kind, angleIn: 0, angleOut: Math.PI / 2,
    }), { ...c, x: i * 3 });
    expect(id, `${c.parentType} ${c.kind} created`).toBeTruthy();
    const probe = (elementId: string) => {
      const ctx = (window as any).__OBS_CTX__;
      const kernel = ctx.features.solidKernel;
      const meshes: any[] = [];
      ctx.world.scene.three.traverse((o: any) => { if (o.isMesh && o.userData?.elementId === elementId) meshes.push(o); });
      if (!meshes.length) return null;
      const counts: Record<string, number> = {};
      let volume = 0;
      for (const m of meshes) {
        m.updateMatrixWorld(true);
        const idx = m.geometry.getIndex()?.array ?? null;
        const g = kernel.gateSolid(kernel.threeGeometryToIndexedMesh(m.geometry.getAttribute('position').array, idx, m.matrixWorld.elements), elementId, {});
        volume += g.volume;
        for (const d of g.diagnostics) counts[d.code] = (counts[d.code] ?? 0) + 1;
      }
      return { meshes: meshes.length, volume, counts };
    };
    await expect.poll(() => page.evaluate(probe, id), { timeout: 20000, message: `${c.parentType} ${c.kind} has a mesh in the scene` }).not.toBeNull();
    const r = (await page.evaluate(probe, id))!;
    lines.push(`${c.parentType} ${c.kind}: meshes=${r.meshes} volume=${r.volume.toFixed(5)} diagnostics=${JSON.stringify(r.counts)}`);
    expect(r.counts, `${c.parentType} ${c.kind} diagnostics`).toEqual({});
    expect(r.volume, `${c.parentType} ${c.kind} volume`).toBeGreaterThan(0);
    volumes[`${c.parentType} ${c.kind}`] = r.volume;
  }
  // A transition (reducer) and a union (coupling) are different parts; they used to be the same mesh.
  expect(volumes['pipe transition'], 'pipe transition differs from union').not.toBeCloseTo(volumes['pipe union'], 4);
  expect(volumes['duct transition'], 'duct transition differs from union').not.toBeCloseTo(volumes['duct union'], 4);
  console.log('SWEEP-FITTINGS\n' + lines.join('\n'));
  expect(errors, errors.join('\n')).toEqual([]);
});
