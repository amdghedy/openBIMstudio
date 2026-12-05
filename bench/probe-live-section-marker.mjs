// Phase 4 item 4 live check: does drawing a section line leave a marker in the
// plan? Opens the plan view, arms the Section Line tool the way the ribbon
// does, clicks two points, then reads the plan SVG for the marker label and
// screenshots it.
import { chromium } from '@playwright/test';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const OUT = process.env.OUT ?? '/downloads';
const r = { base: BASE };

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.fragments, null, { timeout: 90000 });

  // Open the plan view the way the ribbon does.
  r.planOpen = await page.evaluate(() => {
    const pv = (window).__OBS_CTX__?.features?.planView;
    pv?.toggle?.();
    return !!pv;
  });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${OUT}/section-1-plan.png`, timeout: 20000 }).catch(() => {});

  // Arm the tool the way a user does: Annotate tab -> Section Line, then two
  // clicks in the plan canvas.
  const tab = page.getByText('Annotate', { exact: true }).first();
  r.tabClicked = await tab.click({ timeout: 10000 }).then(() => true).catch(() => false);
  await page.waitForTimeout(1200);
  const btn = page.locator('button, [role="button"]').filter({ hasText: /^Section Line$/ }).first();
  r.buttonFound = await btn.count().then((n) => n > 0).catch(() => false);
  r.buttonClicked = r.buttonFound ? await btn.click({ timeout: 10000 }).then(() => true).catch(() => false) : false;
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/section-1-armed.png`, timeout: 20000 }).catch(() => {});

  const area = await page.evaluate(() => {
    // The plan canvas wrapper is the biggest visible element under the ribbon.
    const el = document.elementFromPoint(window.innerWidth * 0.45, window.innerHeight * 0.55);
    const b = el?.getBoundingClientRect();
    return b ? { x: b.x, y: b.y, w: b.width, h: b.height, tag: el.tagName } : null;
  });
  r.area = area;
  if (area) {
    const cx = area.x + area.w * 0.5;
    const cy = area.y + area.h * 0.5;
    for (const dx of [-160, 160]) {
      await page.mouse.move(cx + dx, cy);
      await page.mouse.down();
      await page.mouse.up();
      await page.waitForTimeout(500);
    }
    await page.waitForTimeout(2500);
  }

  r.result = await page.evaluate(() => {
    const texts = [...document.querySelectorAll('svg text')].map((t) => t.textContent?.trim()).filter(Boolean);
    const views = (() => {
      try { return (window).__OBS_CTX__?.features?.views?.list?.()?.map((v) => ({ id: v.id, kind: v.kind, name: v.name })) ?? null; } catch { return null; }
    })();
    return {
      svgTexts: texts.slice(0, 40),
      hasMarkerLabel: texts.includes('A'),
      sectionViews: views ? views.filter((v) => v.kind === 'section') : null,
    };
  });
  await page.screenshot({ path: `${OUT}/section-2-marker.png`, timeout: 20000 }).catch(() => {});
} catch (e) {
  r.error = String(e);
  await page.screenshot({ path: `${OUT}/section-error.png`, timeout: 20000 }).catch(() => {});
} finally {
  await browser.close();
}
console.log(JSON.stringify(r, null, 2));
