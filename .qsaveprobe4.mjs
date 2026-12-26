import { chromium } from "playwright";
import fs from "node:fs";
const url = process.argv[2];
const file = "/downloads/rcp_mezz-e502861a.dwg";
const T = () => new Date().toISOString().slice(11, 19);
const log = (...a) => console.log(`${T()} ` + a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
const b = await chromium.launch({ args: ["--use-gl=swiftshader"] });
const ctx = await b.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true });
const p = await ctx.newPage();
p.on("pageerror", (e) => log("PAGEERROR", String(e).slice(0, 200)));
p.on("crash", () => log("PAGE CRASHED"));
const mem = async (tag) => {
  const m = await p.evaluate(() => { const x = performance.memory || {}; return { u: x.usedJSHeapSize, t: x.totalJSHeapSize, l: x.jsHeapSizeLimit }; }).catch(() => null);
  log("MEM", tag, m ? `${(m.u / 1048576).toFixed(0)}/${(m.t / 1048576).toFixed(0)} of ${(m.l / 1048576).toFixed(0)} MB` : "unavailable");
};
const ents = () => p.evaluate(() => { const f = window.__OBS_CTX__?.features; if (!f || typeof f.cadDxfText !== "function") return -1; try { const r = f.cadDxfText(); return r ? r.entities : -2; } catch { return -3; } }).catch(() => -9);
await p.goto(url, { waitUntil: "domcontentloaded", timeout: 90000 });
await p.waitForFunction(() => document.documentElement.getAttribute("data-obs-home") === "ready", null, { timeout: 90000 });
await p.locator("#obs-hero-2d").click({ timeout: 30000 });
await p.waitForFunction(() => !!window.__OBS_CTX__?.features?.cadRun, null, { timeout: 60000 });
await p.waitForTimeout(800);
const picker = p.locator('input[type=file][accept*=".sv$"]');
log("picker count", await picker.count());
await mem("editor open");
const t0 = Date.now();
await picker.first().setInputFiles(file);
let n = 0, last = -1;
for (let i = 0; i < 55; i++) {
  await p.waitForTimeout(1500);
  n = await ents();
  if (n > 0) { log("import done", ((Date.now() - t0) / 1000).toFixed(1), "s entities", n); break; }
  if (i % 8 === 7) log("poll", i, "entities", n, "t", ((Date.now() - t0) / 1000).toFixed(0) + "s");
}
if (!(n > 0)) { log("IMPORT DID NOT COMPLETE entities=", n); await b.close(); process.exit(2); }
await mem("after import");
const a = await p.evaluate(() => {
  const t = performance.now();
  try { const r = window.__OBS_CTX__.features.cadDxfText(); return { ok: true, ms: Math.round(performance.now() - t), chars: r.text.length, entities: r.entities }; }
  catch (e) { return { ok: false, err: String(e).slice(0, 200) }; }
}).catch((e) => ({ threw: String(e).slice(0, 140) }));
log("PHASE A cadDxfText", a);
await mem("after cadDxfText");
const cmd = p.locator("[data-r=cmd]:visible").first();
const dl = p.waitForEvent("download", { timeout: 45000 }).then((d) => d).catch(() => null);
await cmd.fill("QSAVE"); await cmd.press("Enter");
log("QSAVE sent", ((Date.now() - t0) / 1000).toFixed(1) + "s from file set");
const d = await dl;
if (d) { const path = "/downloads/rcp-qsave-served.dxf"; await d.saveAs(path).catch(() => {}); log("DOWNLOAD", d.suggestedFilename(), fs.existsSync(path) ? fs.statSync(path).size : "missing"); }
else log("NO DOWNLOAD");
await mem("after qsave");
await p.screenshot({ path: "/downloads/qsave-served.png" }).catch(() => log("no screenshot"));
await b.close();
