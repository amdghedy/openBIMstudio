import { chromium } from "playwright";
import fs from "node:fs";

const url = process.argv[2] || "https://openbimstudio.amdghedy.workers.dev/";
const file = "/downloads/rcp_mezz-e502861a.dwg";
const log = (...a) => { const s = a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "); console.log(s); fs.appendFileSync("/tmp/qsave.log", s + "\n"); };
fs.writeFileSync("/tmp/qsave.log", "");

const b = await chromium.launch({ args: ["--use-gl=swiftshader", "--js-flags=--expose-gc"] });
const ctx = await b.newContext({ viewport: { width: 1500, height: 950 }, acceptDownloads: true });
const p = await ctx.newPage();
const errs = [];
p.on("pageerror", (e) => { errs.push(String(e).slice(0, 300)); log("PAGEERROR", String(e).slice(0, 300)); });
p.on("crash", () => log("PAGE CRASHED"));
p.on("console", (m) => { if (m.type() === "error") log("CONSOLE", m.text().slice(0, 200)); });

await p.addInitScript(() => {
  const orig = HTMLInputElement.prototype.click;
  window.__lastInput = null;
  HTMLInputElement.prototype.click = function () {
    if (this.type === "file") { window.__lastInput = this; return; }
    return orig.call(this);
  };
});
const mem = async (tag) => {
  const m = await p.evaluate(() => {
    const x = performance.memory || {};
    return { used: x.usedJSHeapSize, total: x.totalJSHeapSize, limit: x.jsHeapSizeLimit };
  }).catch(() => null);
  log("MEM", tag, m ? `${(m.used / 1048576).toFixed(0)}/${(m.total / 1048576).toFixed(0)} of ${(m.limit / 1048576).toFixed(0)} MB` : "unavailable");
};

await p.goto(url, { waitUntil: "domcontentloaded", timeout: 120000 });
await p.waitForFunction(() => document.documentElement.getAttribute("data-obs-home") === "ready", null, { timeout: 120000 });
await p.locator("#obs-hero-3d").click({ timeout: 60000 });
await p.waitForFunction(() => !!window.__OBS_CTX__, null, { timeout: 60000 });
const palette = p.locator("#obs-command-palette"), pinput = palette.locator("input");
for (let i = 0; i < 8; i++) {
  if (!(await palette.isVisible())) await p.keyboard.press("Control+p");
  await p.waitForTimeout(400);
  if (await palette.isVisible()) { await pinput.fill(""); await pinput.pressSequentially("Drawing Editor"); break; }
}
await p.waitForTimeout(900);
await p.keyboard.press("Enter");
await p.waitForTimeout(6000);
const cmd = p.locator("[data-r=cmd]:visible").first();
await cmd.waitFor({ state: "visible", timeout: 60000 });
const hist = () => p.locator("[data-r=cmdhist]").first().innerText().catch(() => "");
const type = async (line, wait = 340) => { await cmd.fill(line); await cmd.press("Enter"); await p.waitForTimeout(wait); };
await mem("editor open");

// open the real 16 MB DWG through the app's own hidden picker
const pickers = await p.locator('input[type=file]').count();
log("file inputs:", pickers);
const t0 = Date.now();
await p.locator('input[type=file]').first().setInputFiles(file);
for (let i = 0; i < 80; i++) {
  await p.waitForTimeout(1000);
  const h = await hist();
  if (/Saved|entities|opened|imported|read\b/i.test(h)) { log("import after", ((Date.now() - t0) / 1000).toFixed(1), "s"); break; }
  if (i === 79) log("import wait exhausted");
}
log("HIST after open:", (await hist()).slice(-700));
await mem("after import");
const count = await p.evaluate(() => { const f = window.__OBS_CTX__.features; return typeof f.cadDxfText === "function"; });
log("cadDxfText present:", count);

// Phase A: the writer alone, on the main thread
const written = await p.evaluate(() => {
  const t = performance.now();
  try {
    const r = window.__OBS_CTX__.features.cadDxfText();
    const text = typeof r === "string" ? r : r && r.text;
    return { ok: true, ms: Math.round(performance.now() - t), chars: text ? text.length : 0, entities: r && r.entities };
  } catch (e) { return { ok: false, err: String(e).slice(0, 300), ms: Math.round(performance.now() - t) }; }
}).catch((e) => ({ crashed: true, err: String(e).slice(0, 200) }));
log("PHASE A cadDxfText:", written);
await mem("after cadDxfText");

// Phase B: the real QSAVE, watching for a download
const dl = p.waitForEvent("download", { timeout: 60000 }).then((d) => d).catch(() => null);
await type("QSAVE", 500);
const download = await dl;
if (download) {
  const path = "/downloads/rcp-qsave-served.dxf";
  await download.saveAs(path).catch((e) => log("saveAs failed", String(e).slice(0, 120)));
  log("DOWNLOAD", download.suggestedFilename(), fs.existsSync(path) ? fs.statSync(path).size : "missing");
} else log("NO DOWNLOAD");
await mem("after qsave");
log("HIST after qsave:", (await hist()).slice(-500));
await p.screenshot({ path: "/downloads/qsave-served.png" }).catch(() => log("screenshot failed"));
log("ERRORS", errs.slice(0, 6));
await b.close();
