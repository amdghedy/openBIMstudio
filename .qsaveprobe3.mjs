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
await p.goto(url, { waitUntil: "domcontentloaded", timeout: 90000 });
await p.waitForFunction(() => document.documentElement.getAttribute("data-obs-home") === "ready", null, { timeout: 90000 });
await p.locator("#obs-hero-2d").click({ timeout: 30000 });
await p.waitForFunction(() => !!window.__OBS_CTX__ && !!window.__OBS_CTX__.features.cadRun, null, { timeout: 60000 });
const cmd = p.locator("[data-r=cmd]:visible").first();
await cmd.waitFor({ state: "visible", timeout: 60000 });
const hist = () => p.locator("[data-r=cmdhist]").first().innerText().catch(() => "");
const picker = p.locator('input[type=file][accept*=".dwg"]');
log("dwg pickers", await picker.count());
await mem("editor open");
const t0 = Date.now();
await picker.first().setInputFiles(file);
log("file set", ((Date.now() - t0) / 1000).toFixed(1), "s");
let imported = false;
for (let i = 0; i < 70; i++) {
  await p.waitForTimeout(1000);
  const tail = (await hist()).slice(-260);
  if (i % 10 === 9) { await mem(`import+${i}s`); log("hist", JSON.stringify(tail.slice(-120))); }
  if (/entities|layers|sheet|Imported|read |opened/i.test(tail) && !/Reading|Importing|Parsing|Opening/i.test(tail)) { imported = true; log("import done after", ((Date.now() - t0) / 1000).toFixed(1), "s"); break; }
}
log("imported:", imported, "HIST", JSON.stringify((await hist()).slice(-500)));
await mem("after import");
const a = await p.evaluate(() => {
  const f = window.__OBS_CTX__.features;
  const t = performance.now();
  try { const r = f.cadDxfText(); const s = typeof r === "string" ? r : r && r.text; return { ok: true, ms: Math.round(performance.now() - t), chars: s ? s.length : 0, entities: r && r.entities }; }
  catch (e) { return { ok: false, err: String(e).slice(0, 200) }; }
}).catch((e) => ({ threw: String(e).slice(0, 140) }));
log("PHASE A cadDxfText", a);
await mem("after cadDxfText");
await b.close();
