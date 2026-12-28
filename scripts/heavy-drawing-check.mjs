#!/usr/bin/env node
/**
 * Does a 15 MB drawing open in the browser, on this machine?
 *
 * Generates the weight with scripts/make-heavy-dwg.mjs (nothing of anyone's),
 * opens it through the app's own 2D file input against a running build, and
 * reports whether the tab survived and how long the read took.
 *
 *   node scripts/heavy-drawing-check.mjs [--url http://127.0.0.1:3000]
 *
 * Exits 1 when the page crashes or the drawing never reaches a non-zero object
 * count, so a CI job can gate on it. The memory ceiling this measures is the
 * machine's, which is the point: a 2 GB box dies where an 8 GB runner may not.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";
import { chromium } from "playwright";

const root = path.join(path.dirname(new URL(import.meta.url).pathname), "..");
const argv = process.argv.slice(2);
const urlArg = (() => { const i = argv.indexOf("--url"); return i >= 0 ? argv[i + 1] : "http://127.0.0.1:3000"; })();

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "heavy-check-"));
const dwg = path.join(tmp, "heavy.dwg");
console.log("[heavy] generating…");
execSync(`node scripts/make-heavy-dwg.mjs --out ${dwg}`, { cwd: root, stdio: "inherit" });
const mb = +(fs.statSync(dwg).size / 1048576).toFixed(1);
console.log(`[heavy] file ${mb} MB`);

const browser = await chromium.launch({ args: ["--disable-dev-shm-usage"] });
const page = await (await browser.newContext({ viewport: { width: 1600, height: 900 } })).newPage();
let crashed = false;
page.on("crash", () => { crashed = true; });
const t0 = Date.now();
let result = { mb, crashed: false, objects: 0, seconds: 0 };
try {
  await page.goto(urlArg, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForFunction(() => document.documentElement.getAttribute("data-obs-home") === "ready", null, { timeout: 60000 });
  await page.setInputFiles("#obs-2d-file", dwg);
  for (let i = 0; i < 90; i++) {
    await page.waitForTimeout(2000);
    if (crashed) break;
    const seen = await page.evaluate(() => (document.body.innerText.match(/Objects\s+([\d,]+)/) || [])[1] || "0").catch(() => "0");
    result.objects = Number(String(seen).replace(/,/g, "")) || 0;
    if (result.objects > 0) break;
  }
} catch (e) {
  console.log("[heavy] failed:", String(e).slice(0, 120));
}
result.crashed = crashed;
result.seconds = +((Date.now() - t0) / 1000).toFixed(1);
await browser.close().catch(() => {});
console.log("[heavy] result", JSON.stringify(result));
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(result.crashed || !result.objects ? 1 : 0);
