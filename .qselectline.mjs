/** QSELECT locked-count proof: open the drawing, switch to Layout1, type QSELECT ALL, and read
 *  the command line it reports.  Usage: node .qselectline.mjs <url> <file.dxf> <tag> */
import { chromium } from "playwright";
const [url, file, tag] = process.argv.slice(2);
const T = () => new Date().toISOString().slice(11, 19);
const log = (...a) => console.log(`${T()} ` + a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
const b = await chromium.launch({ args: ["--use-gl=swiftshader"] });
const ctx = await b.newContext({ viewport: { width: 1200, height: 800 } });
const p = await ctx.newPage();
p.on("pageerror", (e) => log("PAGEERROR", String(e).slice(0, 160)));
await p.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
await p.waitForFunction(() => document.documentElement.getAttribute("data-obs-home") === "ready", null, { timeout: 60000 });
await p.locator("#obs-hero-2d").click({ timeout: 30000 });
await p.waitForFunction(() => !!window.__OBS_CTX__?.features?.cadRun, null, { timeout: 30000 });
await p.waitForTimeout(500);
const hist = () => p.evaluate(() => [...document.querySelectorAll("[data-r=cmdhist]")].map((e) => e.innerText || "").join("\n")).catch(() => "");
const tabsState = () => p.evaluate(() => [...document.querySelectorAll("[data-r=tabs] *")].map((e) => ({ t: (e.innerText || "").trim(), cls: String(e.className || "").slice(0, 12) })).filter((o) => o.t));
await p.locator('input[type=file][accept*=".sv$"]').first().setInputFiles(file);
for (let i = 0; i < 150; i++) { await p.waitForTimeout(700); if (/Loaded:/.test(await hist())) break; }
log("LOADED", JSON.stringify(((await hist()).split("\n").filter((l) => /Loaded:/.test(l)).slice(-1)[0] || "").slice(0, 150)));
await p.locator("[data-r=tabs]").getByText("Layout1", { exact: true }).last().click({ timeout: 10000 }).catch((e) => log("LAYOUT1 CLICK FAILED", String(e).slice(0, 120)));
await p.waitForTimeout(2500);
log("TABS", JSON.stringify(await tabsState()));
const before = (await hist()).split("\n").length;
const cmd = p.locator("[data-r=cmd]:visible").first();
await cmd.fill("QSELECT ALL"); await cmd.press("Enter");
await p.waitForTimeout(4000);
const lines = (await hist()).split("\n");
log("NEW LINES", JSON.stringify(lines.slice(Math.max(0, before - 2)).slice(-8)));
await p.screenshot({ path: `/downloads/qselectline-${tag}.png` }).catch(() => {});
log("SHOT", `/downloads/qselectline-${tag}.png`);
await b.close();
