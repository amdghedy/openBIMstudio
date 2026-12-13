import { test, expect } from '@playwright/test';

// The Project Center covers the whole viewport, so the shell behind it cannot
// be seen. It must not be reachable either: a QA sweep clicked the invisible
// copy of the language button (the first "EN" in the accessibility tree), the
// overlay swallowed the click, and the report read as "the globe menu does not
// switch the language". The shell is inert while the landing screen is open,
// and the landing screen's own globe is the one that works.
test('the shell behind the landing screen is inert and the landing globe still switches the language', async ({ page }) => {
  // Booting the editor behind the landing screen is the slow part here.
  test.setTimeout(180000);
  await page.goto('/');
  await expect(page.locator('.obs-home.is-open')).toBeVisible({ timeout: 60000 });

  const app = page.locator('#app');
  await expect(app).toHaveAttribute('inert', '');
  await expect(app).toHaveAttribute('aria-hidden', 'true');

  // The shell mounts later in the boot chain than the landing screen, so wait
  // for its globe to exist: the point is that it is inert from the moment it
  // appears, not only for the ones that happened to exist already.
  await expect(page.locator('#app .obs-lang__btn')).toHaveCount(1, { timeout: 60000 });

  // The invisible shell globe is inside the inert subtree, so nothing that
  // walks the accessibility tree or clicks a stale ref can reach it.
  const shellGlobeInert = await page.evaluate(() => {
    const btn = document.querySelector('#app .obs-lang__btn');
    if (!btn) return 'no-shell-globe';
    return !!btn.closest('[inert]');
  });
  expect(shellGlobeInert, 'the shell language button must sit inside the inert shell').toBe(true);

  // The landing screen's own globe is outside the shell and still works.
  const homeGlobe = page.locator('.obs-home .obs-lang');
  await homeGlobe.locator('.obs-lang__btn').click();
  await expect(homeGlobe).toHaveClass(/is-open/);
  await homeGlobe.locator('.obs-lang__item[data-lang="xx-PS"]').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'xx-PS', { timeout: 20000 });

  // Back to English so the rest of the run is not in pseudo mode.
  await homeGlobe.locator('.obs-lang__btn').click();
  await homeGlobe.locator('.obs-lang__item[data-lang="en"]').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en', { timeout: 20000 });

  // Leaving the screen hands the shell back. Entering the 3D workspace is the
  // click a person makes here; a click taken mid-boot is queued by the screen
  // itself, so wait for its ready marker first.
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 120000 });
  await page.locator('#obs-hero-3d').click();
  await expect(page.locator('.obs-home')).not.toHaveClass(/is-open/, { timeout: 90000 });
  await expect(app).not.toHaveAttribute('inert', '');
  await expect(app).not.toHaveAttribute('aria-hidden', 'true');
  expect(await page.evaluate(() => !!document.querySelector('#app .obs-lang__btn')?.closest('[inert]'))).toBe(false);
});

// A click aimed at the covered shell globe must not reach it: the overlay owns
// the pixels, and the shell menu stays shut.
test('a click where the covered shell globe sits does not open its menu', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.obs-home.is-open')).toBeVisible({ timeout: 60000 });

  await expect(page.locator('#app .obs-lang__btn')).toHaveCount(1, { timeout: 60000 });
  const point = await page.evaluate(() => {
    const btn = document.querySelector('#app .obs-lang__btn');
    if (!btn) return null;
    const r = btn.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  });
  expect(point, 'the shell globe exists in the DOM').not.toBeNull();

  await page.mouse.click(point!.x, point!.y);
  await page.waitForTimeout(300);
  const shellOpen = await page.evaluate(() =>
    !!document.querySelector('#app .obs-lang.is-open'));
  expect(shellOpen, 'the covered shell menu must not open').toBe(false);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});

// Dispatch at first paint of the landing, before the real boot-ready signal.
// This exercises the landing listener rather than calling the importer API.
test('an IFC drop on the landing is acknowledged and imports once when ready', async ({ page }) => {
  test.setTimeout(180000);
  const { readFileSync } = await import('node:fs');
  const fixture = readFileSync(new URL('../fixtures/ifc-corpus/generated-small.ifc', import.meta.url), 'utf8');
  await page.addInitScript((text) => {
    const watch = new MutationObserver(() => {
      const landing = document.querySelector('.obs-home.is-open');
      if (!landing) return;
      watch.disconnect();
      const root = document.documentElement;
      root.dataset.testDropBootState = root.dataset.obsHome ?? 'starting';
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([text], 'landing-test.ifc'));
      const drag = new DragEvent('dragover', { dataTransfer, bubbles: true, cancelable: true });
      landing.dispatchEvent(drag);
      root.dataset.testDragAccepted = String(drag.defaultPrevented);
      const drop = new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true });
      landing.dispatchEvent(drop);
      root.dataset.testDropAccepted = String(drop.defaultPrevented);
      const status = landing.querySelector<HTMLElement>('[data-home-import-status]');
      root.dataset.testDropStatus = status && !status.hidden ? status.innerText : '';
    });
    watch.observe(document, { childList: true, subtree: true });
  }, fixture);
  await page.goto('/');
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-test-drop-boot-state', 'starting');
  await expect(root).toHaveAttribute('data-test-drag-accepted', 'true');
  await expect(root).toHaveAttribute('data-test-drop-accepted', 'true');
  await expect(root).toHaveAttribute('data-test-drop-status', /landing-test\.ifc/);
  await expect(page.locator('.obs-home')).not.toHaveClass(/is-open/, { timeout: 90000 });
  const panel = page.locator('[data-tool-window="import"]');
  await expect(panel).toBeVisible();
  await expect(panel.locator('[data-uid]')).toHaveCount(1);
  await expect(panel.locator('[data-uid]')).toContainText('landing-test.ifc');
  await expect.poll(() => page.evaluate(() =>
    (window as any).__OBS_CTX__?.features?.importer?.listRegisteredModels().length ?? 0,
  ), { timeout: 90000 }).toBe(1);
  // Federation initializes independently of the landing ready marker. It
  // must not replace the fixture's original colors with the Other tint.
  await expect.poll(() => page.evaluate(() =>
    !!(window as any).__OBS_CTX__?.features?.federationPanel,
  ), { timeout: 90000 }).toBe(true);
  await expect.poll(() => page.evaluate(() => {
    const model = [...(window as any).__OBS_CTX__.fragments.list.values()][0];
    const colors = new Set<string>();
    model.object.traverse((obj: any) => {
      if (!obj.isMesh || !obj.visible) return;
      for (const material of Array.isArray(obj.material) ? obj.material : [obj.material]) {
        if (material?.color) colors.add(material.color.getHexString());
      }
    });
    return [...colors].sort();
  }), { timeout: 30000 }).toEqual(expect.arrayContaining(['d8d4c6', '8a6b49']));
});

test('the wrapped Arabic plan toolbar leaves Close clickable at 1280px', async ({ page }) => {
  test.setTimeout(150000);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.addInitScript(() => localStorage.setItem('obs.locale', 'ar'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 90000 });
  await page.locator('#obs-hero-3d').click();
  await expect(page.locator('.obs-home.is-open')).toHaveCount(0);
  await page.getByRole('button', { name: 'ملف', exact: true }).click();
  await page.getByRole('button', { name: 'مسقط أفقي', exact: true }).click();
  const plan = page.locator('.obs-plan-overlay');
  await expect(plan).toBeVisible();
  await page.getByRole('button', { name: 'معماري', exact: true }).click();
  await page.locator('.obs-ribbon__strip').getByRole('button', { name: 'جدار', exact: true }).click();
  const header = plan.locator(':scope > div').first();
  const close = header.getByRole('button', { name: /إغلاق/ });
  await expect(close).toBeInViewport();
  const fits = await header.evaluate((el) => el.scrollWidth <= el.clientWidth);
  expect(fits).toBe(true);
  await close.click({ timeout: 5000 });
  await expect(plan).toBeHidden();
});
