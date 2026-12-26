/** Open a drawing from the landing screen's own file input (#obs-2d-file), then sample the view. */
import { chromium } from "playwright";
const [url, file, tag] = process.argv.slice(2);
const T = () => new Date().toISOString().slice(11, 19);
const log = (...a) => console.log(`${T()} ` + a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
const b = await chromium.launch({ args: ["--use-gl=swiftshader"] });
const ctx = await b.newContext({ viewport: { width: 1200, height: 800 } });
const p = await ctx.newPage();
await p.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
await p.waitForFunction(() => document.documentElement.getAttribute("data-obs-home") === "ready", null, { timeout: 60000 });
const hist = () => p.evaluate(() => [...document.querySelectorAll("[data-r=cmdhist]")].map((e) => e.innerText || "").join("\n")).catch(() => "");
const view = () => p.evaluate(() => {
  const t = document.body.innerText || "";
  const zoom = (t.match(/(\d+(?:\.\d+)?)\s*%/g) || []).slice(-1)[0] || "";
  const tabs = [...document.querySelectorAll("[data-r=tabs] *")].map((e) => ((String(e.className || "").includes("on") ? "*" : "") + (e.innerText || "").trim())).filter((s) => s !== "");
  return { zoom, tabs };
});
const t0 = Date.now();
await p.locator("#obs-2d-file").setInputFiles(file);
for (let i = 0; i < 200; i++) { await p.waitForTimeout(300); if (/Loaded:/.test(await hist())) break; }
log("loaded after", ((Date.now() - t0) / 1000).toFixed(1) + "s");
for (const ms of [100, 900, 5000]) { await p.waitForTimeout(ms); log(`t+${ms}`, JSON.stringify(await view())); }
log("LINES", JSON.stringify((await hist()).split("\n").slice(-6)));
await p.screenshot({ path: `/downloads/homefile-${tag}.png` }).catch(() => {});
log("SHOT", `/downloads/homefile-${tag}.png`);
await b.close();
