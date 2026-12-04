import { test, expect, type Page } from '@playwright/test';

// Real-browser sweep: build one elbow of each MEP kind and run the REAL validation gate on the mesh the
// renderer actually holds. Round elbows (pipe, conduit) must be watertight since #458 capped the tube.
// Rectangular elbows (duct, cable tray) are reported (SWEEP block) so a regression or a gap is visible in CI logs.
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

test('round elbows are watertight; every elbow kind is reported', async ({ page }) => {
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
    if (k.round) {
      expect(verdict.counts['non-manifold-edge'] ?? 0, `${k.parentType} elbow has no boundary edges`).toBe(0);
      expect(verdict.volume, `${k.parentType} elbow volume`).toBeGreaterThan(0);
    }
  }
  console.log('SWEEP-ELBOWS\n' + lines.join('\n'));
  expect(errors, errors.join('\n')).toEqual([]);
});
