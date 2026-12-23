import { chromium } from "playwright";
import fs from "node:fs";
const url = process.argv[2];
const file = "/downloads/NEW_LAYOUT_CRVAN22-d3445af8.dwg";
const T = () => new Date().toISOString().slice(11, 19);
const log = (...a) => console.log(`${T()} ` + a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
const b = await chromium.launch({ args: ["--use-gl=swiftshader"] });
const ctx = await b.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true });
const p = await ctx.newPage();
p.on("pageerror", (e) => log("PAGEERROR", String(e).slice(0, 200)));
p.on("crash", () => log("PAGE CRASHED"));
await p.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
await p.waitForFunction(() => document.documentElement.getAttribute("data-obs-home") === "ready", null, { timeout: 60000 });
await p.locator("#obs-hero-2d").click({ timeout: 30000 });
await p.waitForFunction(() => !!window.__OBS_CTX__?.features?.cadRun, null, { timeout: 30000 });
await p.waitForTimeout(500);
const picker = p.locator('input[type=file][accept*=".sv$"]');
const t0 = Date.now();
await picker.first().setInputFiles(file);
const hist = () => p.evaluate(() => [...document.querySelectorAll("[data-r=cmdhist]")].map((e) => e.innerText || "").join("\n")).catch(() => "");
let loaded = false;
for (let i = 0; i < 70; i++) {
  await p.waitForTimeout(700);
  const h = await hist();
  if (/Loaded:/.test(h)) { loaded = true; log("import done", ((Date.now() - t0) / 1000).toFixed(1), "s"); break; }
}
log("loaded:", loaded);
const line = (await hist()).split("\n").filter((l) => /Loaded:/.test(l)).slice(-1)[0] || "";
log("LOADED LINE", JSON.stringify(line.slice(0, 160)));
const cmd = p.locator("[data-r=cmd]:visible").first();
const dl = p.waitForEvent("download", { timeout: 40000 }).then((d) => d).catch(() => null);
await cmd.fill("QSAVE"); await cmd.press("Enter");
log("QSAVE sent at", ((Date.now() - t0) / 1000).toFixed(1), "s");
const d = await dl;
if (d) {
  const path = "/downloads/midsize-qsave.dxf";
  await d.saveAs(path).catch((e) => log("saveAs failed", String(e).slice(0, 100)));
  log("DOWNLOAD", d.suggestedFilename(), fs.existsSync(path) ? fs.statSync(path).size + " bytes" : "missing");
} else log("NO DOWNLOAD");
const after = (await hist()).split("\n").filter((l) => /Saved|WARNING/.test(l)).slice(-3);
log("SAVE LINES", JSON.stringify(after));
await p.screenshot({ path: "/downloads/qsave-fixed.png" }).catch(() => {});
await b.close();
