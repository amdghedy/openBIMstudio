import { chromium } from "playwright";
import fs from "node:fs";
const url = process.argv[2];
const file = "/downloads/rcp_mezz-e502861a.dwg";
const T = () => new Date().toISOString().slice(11, 19);
const log = (...a) => { const s = `${T()} ` + a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "); console.log(s); };
const b = await chromium.launch({ args: ["--use-gl=swiftshader"] });
const ctx = await b.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true });
const p = await ctx.newPage();
p.on("pageerror", (e) => log("PAGEERROR", String(e).slice(0, 200)));
p.on("crash", () => log("PAGE CRASHED"));
const mem = async (tag) => {
  const m = await p.evaluate(() => { const x = performance.memory || {}; return { u: x.usedJSHeapSize, t: x.totalJSHeapSize, l: x.jsHeapSizeLimit }; }).catch(() => null);
  log("MEM", tag, m ? `${(m.u / 1048576).toFixed(0)}/${(m.t / 1048576).toFixed(0)} of ${(m.l / 1048576).toFixed(0)} MB` : "unavailable");
};
await p.goto(url, { waitUntil: "domcontentloaded", timeout: 90000 });
await p.waitForFunction(() => document.documentElement.getAttribute("data-obs-home") === "ready", null, { timeout: 90000 });
await p.locator("#obs-hero-2d").click({ timeout: 30000 });
await p.waitForFunction(() => !!window.__OBS_CTX__ && !!window.__OBS_CTX__.features.cadRun, null, { timeout: 60000 });
const cmd = p.locator("[data-r=cmd]:visible").first();
await cmd.waitFor({ state: "visible", timeout: 60000 });
const hist = () => p.locator("[data-r=cmdhist]").first().innerText().catch(() => "");
const type = async (line, wait = 340) => { await cmd.fill(line); await cmd.press("Enter"); await p.waitForTimeout(wait); };
await mem("editor open");
log("inputs", await p.locator("input[type=file]").count());
const t0 = Date.now();
await p.locator("input[type=file]").first().setInputFiles(file);
let imported = false;
for (let i = 0; i < 60; i++) {
  await p.waitForTimeout(1000);
  const h = await hist();
  const tail = h.slice(-300);
  if (i % 5 === 4) log("wait", i, JSON.stringify(tail.slice(-160)));
  if (/entities|layers|sheet|imported|read /i.test(tail) && !/Reading|Importing|Parsing/i.test(tail)) { imported = true; log("import done after", ((Date.now() - t0) / 1000).toFixed(1), "s"); break; }
}
log("imported:", imported);
log("HIST", JSON.stringify((await hist()).slice(-600)));
await mem("after import");
const a = await p.evaluate(() => {
  const f = window.__OBS_CTX__.features;
  const t = performance.now();
  try { const r = f.cadDxfText(); const s = typeof r === "string" ? r : r && r.text; return { ok: true, ms: Math.round(performance.now() - t), chars: s ? s.length : 0 }; }
  catch (e) { return { ok: false, err: String(e).slice(0, 200) }; }
}).catch((e) => ({ threw: String(e).slice(0, 120) }));
log("PHASE A cadDxfText", a);
await mem("after cadDxfText");
const dl = p.waitForEvent("download", { timeout: 90000 }).then((d) => d).catch(() => null);
await type("QSAVE", 500);
log("QSAVE sent");
const d = await dl;
if (d) { const path = "/downloads/rcp-qsave-served.dxf"; await d.saveAs(path).catch(() => {}); log("DOWNLOAD", d.suggestedFilename(), fs.existsSync(path) ? fs.statSync(path).size : "missing"); }
else log("NO DOWNLOAD");
await mem("after qsave");
log("HIST2", JSON.stringify((await hist()).slice(-400)));
await p.screenshot({ path: "/downloads/qsave-served.png" }).catch(() => log("no screenshot"));
await b.close();
