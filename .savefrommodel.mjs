/** Save-from-Model proof: open a drawing, switch to Model, QSAVE, reopen the saved file,
 *  and report which tab it lands on.  Usage: node .savefrommodel.mjs <url> <in.dxf> <out.dxf> <tag> */
import { chromium } from "playwright";
import fs from "node:fs";
const [url, inFile, outFile, tag] = process.argv.slice(2);
const T = () => new Date().toISOString().slice(11, 19);
const log = (...a) => console.log(`${T()} ` + a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
const b = await chromium.launch({ args: ["--use-gl=swiftshader"] });
const ctx = await b.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true });
const p = await ctx.newPage();
p.on("pageerror", (e) => log("PAGEERROR", String(e).slice(0, 160)));
await p.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
await p.waitForFunction(() => document.documentElement.getAttribute("data-obs-home") === "ready", null, { timeout: 60000 });
await p.locator("#obs-hero-2d").click({ timeout: 30000 });
await p.waitForFunction(() => !!window.__OBS_CTX__?.features?.cadRun, null, { timeout: 30000 });
await p.waitForTimeout(500);
const hist = () => p.evaluate(() => [...document.querySelectorAll("[data-r=cmdhist]")].map((e) => e.innerText || "").join("\n")).catch(() => "");
const tabsState = () => p.evaluate(() => [...document.querySelectorAll("[data-r=tabs] *")].map((e) => ({ t: (e.innerText || "").trim(), cls: e.className && String(e.className).slice(0, 60), sel: e.getAttribute("aria-selected") })).filter((o) => o.t));
const picker = () => p.locator('input[type=file][accept*=".sv$"]').first();
await picker().setInputFiles(inFile);
for (let i = 0; i < 120; i++) { await p.waitForTimeout(700); if (/Loaded:/.test(await hist())) break; }
log("LOADED1", JSON.stringify(((await hist()).split("\n").filter((l) => /Loaded:/.test(l)).slice(-1)[0] || "").slice(0, 150)));
log("TABS1", JSON.stringify(await tabsState()));
const modelTab = p.locator("[data-r=tabs]").getByText("Model", { exact: true }).last();
await modelTab.click({ timeout: 10000 }).catch((e) => log("MODEL CLICK FAILED", String(e).slice(0, 120)));
await p.waitForTimeout(2000);
log("TABS2 after Model click", JSON.stringify(await tabsState()));
await p.screenshot({ path: `/downloads/savefrommodel-${tag}-1-model.png` }).catch(() => {});
const cmd = p.locator("[data-r=cmd]:visible").first();
const dl = p.waitForEvent("download", { timeout: 60000 }).then((d) => d).catch(() => null);
await cmd.fill("QSAVE"); await cmd.press("Enter");
const d = await dl;
if (d) { await d.saveAs(outFile).catch((e) => log("saveAs failed", String(e).slice(0, 100))); log("DOWNLOAD", d.suggestedFilename(), fs.existsSync(outFile) ? fs.statSync(outFile).size + " bytes" : "missing"); }
else log("NO DOWNLOAD");
log("SAVE LINES", JSON.stringify((await hist()).split("\n").filter((l) => /Saved|saved|WARNING|CLAYOUT/i.test(l)).slice(-4)));
await p.waitForTimeout(1200);
await picker().setInputFiles(outFile);
for (let i = 0; i < 120; i++) { await p.waitForTimeout(700); const h = await hist(); if ((h.match(/Loaded:/g) || []).length > 1) break; }
log("LOADED2", JSON.stringify(((await hist()).split("\n").filter((l) => /Loaded:/.test(l)).slice(-1)[0] || "").slice(0, 150)));
log("TABS3 after reopen", JSON.stringify(await tabsState()));
await p.screenshot({ path: `/downloads/savefrommodel-${tag}-2-reopened.png` }).catch(() => {});
await b.close();
