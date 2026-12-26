/** What a file opens on: tab strip, zoom, scale bar, and the command lines the open wrote.
 *  Usage: node .openview.mjs <url> <file.dxf> <tag> */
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
await p.locator('input[type=file][accept*=".sv$"]').first().setInputFiles(file);
for (let i = 0; i < 150; i++) { await p.waitForTimeout(700); if (/Loaded:/.test(await hist())) break; }
await p.waitForTimeout(2500);
const tabs = await p.evaluate(() => [...document.querySelectorAll("[data-r=tabs] *")].map((e) => ({ t: (e.innerText || "").trim(), on: String(e.className || "").includes("on") })).filter((o) => o.t));
const st = await p.evaluate(() => {
  const t = document.body.innerText || "";
  return { zoom: (t.match(/(\d+(?:\.\d+)?)\s*%/) || [])[1] || "", bar: (t.match(/(\d+(?:\.\d+)?)\s*mm\b/) || [])[0] || "" };
});
log("TABS", JSON.stringify(tabs));
log("VIEW", JSON.stringify(st));
log("LINES", JSON.stringify((await hist()).split("\n").slice(-8)));
await p.screenshot({ path: `/downloads/openview-${tag}.png` }).catch(() => {});
log("SHOT", `/downloads/openview-${tag}.png`);
await b.close();
