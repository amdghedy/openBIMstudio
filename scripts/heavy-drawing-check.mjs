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

// Baseline on the same machine: the same engine reading the same file in Node.
// Browser time divided by this is the ratio that says whether the cost is the
// worker round-trip and the frame, or work done per entity after the read.
let nodeRead = null;
try {
  const tmpBuild = fs.mkdtempSync(path.join(os.tmpdir(), "heavy-engine-"));
  execSync(`npx tsc src/modules/drawings/acad-engine.ts --outDir ${tmpBuild} --module commonjs --target es2020 --skipLibCheck --esModuleInterop`, { cwd: root, stdio: "pipe" });
  const find = (d, name) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, f.name);
      if (f.isDirectory()) { const r = find(p, name); if (r) return r; } else if (f.name === name) return p;
    }
  };
  const { createRequire } = await import("node:module");
  const acad = createRequire(import.meta.url)(find(tmpBuild, "acad-engine.js"));
  const wasm = fs.readFileSync(path.join(root, "public", "cad-engine", "obim-cad-engine.wasm"));
  await acad.setAcadEngineForTests(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength));
  const bytes = new Uint8Array(fs.readFileSync(dwg));
  const t = Date.now();
  const r = await acad.parseWithAcadEngine(bytes, path.basename(dwg), {});
  nodeRead = { ms: Date.now() - t, entities: r?.doc?.entities?.length ?? null };
  console.log("[heavy] node read", JSON.stringify(nodeRead));
  fs.rmSync(tmpBuild, { recursive: true, force: true });
} catch (e) {
  console.log("[heavy] node read failed:", String(e).slice(0, 160));
}

const browser = await chromium.launch({ args: ["--disable-dev-shm-usage"] });
const page = await (await browser.newContext({ viewport: { width: 1600, height: 900 } })).newPage();
let crashed = false;
const timings = [];
page.on("crash", () => { crashed = true; });
page.on("console", (m) => { const t = m.text(); if (t.startsWith("[cad-timing]")) timings.push(t); });
const t0 = Date.now();
let result = { mb, crashed: false, objects: 0, seconds: 0 };
try {
  await page.goto(urlArg, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForFunction(() => document.documentElement.getAttribute("data-obs-home") === "ready", null, { timeout: 60000 });
  await page.setInputFiles("#obs-2d-file", dwg);
  // Readiness comes from the app itself: it logs "[cad-timing] first frame" once
  // the drawing is parsed, its scene built and a frame painted. Scraping an
  // "Objects N" label out of the page never worked for a CAD drawing - that
  // counter is the BIM model count, so a drawing that opened reported 0.
  for (let i = 0; i < 90; i++) {
    await page.waitForTimeout(2000);
    if (crashed) break;
    if (timings.some((t) => t.startsWith("[cad-timing] first frame"))) break;
  }
  const ready = timings.find((t) => t.startsWith("[cad-timing] document ready")) || "";
  result.objects = Number((ready.match(/\((\d+) entities\)/) || [])[1] || 0);
} catch (e) {
  console.log("[heavy] failed:", String(e).slice(0, 120));
}
result.crashed = crashed;
result.seconds = +((Date.now() - t0) / 1000).toFixed(1);
await browser.close().catch(() => {});
result.nodeRead = nodeRead;
result.phases = timings;
console.log("[heavy] result", JSON.stringify(result));
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(result.crashed || !result.objects ? 1 : 0);
