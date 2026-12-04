/**
 * Build-agnostic box-selection probe (works on pre-cache AND cached builds).
 * Boots the app, creates 480 authored walls through the real
 * createElementByType path, then times queryAuthored and commit x5.
 * Run: node bench/probe-boxselect.mjs  (expects a vite preview on :4173)
 */
import { chromium } from "@playwright/test";

const BASE = "http://127.0.0.1:4173";
const browser = await chromium.launch({
  args: ["--use-gl=swiftshader", "--enable-precise-memory-info", "--js-flags=--expose-gc", "--disable-dev-shm-usage"],
});
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.locator("canvas").first().waitFor({ state: "visible", timeout: 60000 });
  try {
    await page.locator("#obs-hero-3d").click({ timeout: 15000 });
    await page.locator(".obs-home.is-open").waitFor({ state: "detached", timeout: 15000 });
  } catch { /* already entered */ }
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.authoring, null, { timeout: 30000 });

  const created = await page.evaluate(async () => {
    const auth = window.__OBS_CTX__.features.authoring;
    let ok = 0;
    for (let i = 0; i < 480; i++) {
      const gx = (i % 20) * 8, gz = Math.floor(i / 20) * 8;
      const id = await auth.createElementByType("wall", {
        start: [gx, gz], end: [gx + 6, gz], height: 3, thickness: 0.255, elevation: 0,
      });
      if (id) ok++;
    }
    return ok;
  });

  const res = await page.evaluate(async (n) => {
    const ctx = window.__OBS_CTX__;
    const cam = ctx.world.camera.three;
    cam.position.set(80, 130, 280);
    cam.lookAt(80, 0, 92);
    cam.updateMatrixWorld(true);
    const bs = ctx.features.boxSelection;
    const rect = { x1: 150, y1: 120, x2: 1450, y2: 780 };
    const q = [], c = [];
    let hits = -1, sel = -1;
    for (let r = 0; r < n; r++) {
      const t0 = performance.now();
      hits = bs.queryAuthored(rect, "crossing").length;
      q.push(Math.round((performance.now() - t0) * 10) / 10);
    }
    for (let r = 0; r < n; r++) {
      const t0 = performance.now();
      await bs.commit(rect, "crossing", "replace");
      c.push(Math.round((performance.now() - t0) * 10) / 10);
      sel = ctx.features.authoring.getSelectedIds().length;
    }
    return { q, c, hits, sel, stats: ctx.features.authoring.getWorldBoxCacheStats?.() ?? null };
  }, 5);
  console.log(JSON.stringify({ created, ...res }));
} finally {
  await browser.close();
}
