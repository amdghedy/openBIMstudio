import { chromium } from "@playwright/test";
const BASE = process.env.BASE || "https://openbimstudio.amdghedy.workers.dev/";
const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--disable-dev-shm-usage"] });
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.locator("canvas").first().waitFor({ state: "visible", timeout: 60000 });
  try { await page.locator("#obs-hero-3d").click({ timeout: 15000 }); await page.locator(".obs-home.is-open").waitFor({ state: "detached", timeout: 15000 }); } catch {}
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features, null, { timeout: 30000 });
  const info = await page.evaluate(() => {
    const ctx = window.__OBS_CTX__;
    const keys = Object.keys(ctx.features || {}).sort();
    const cadish = keys.filter((k) => /cad|draw|plan|view/i.test(k));
    const out = { keys, cadish, world: Object.keys(ctx.world || {}).slice(0, 20) };
    for (const k of cadish) {
      const v = ctx.features[k];
      out["api:" + k] = v && typeof v === "object" ? Object.keys(v).slice(0, 25) : typeof v;
    }
    return out;
  });
  console.log(JSON.stringify(info, null, 1));
} finally { await browser.close(); }
