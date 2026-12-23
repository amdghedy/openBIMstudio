/** Sample the view right after a file opens, then after a tab round trip.
 *  Usage: node .opentimeline.mjs <url> <file.dxf> <tag> */
import { chromium } from "playwright";
const [url, file, tag] = process.argv.slice(2);
const T = () => new Date().toISOString().slice(11, 19);
const log = (...a) => console.log(`${T()} ` + a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
const b = await chromium.launch({ args: ["--use-gl=swiftshader"] });
const ctx = await b.newContext({ viewport: { width: 1200, height: 800 } });
const p = await ctx.newPage();
await p.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
await p.waitForFunction(() => document.documentElement.getAttribute("data-obs-home") === "ready", null, { timeout: 60000 });
await p.locator("#obs-hero-2d").click({ timeout: 30000 });
await p.waitForFunction(() => !!window.__OBS_CTX__?.features?.cadRun, null, { timeout: 30000 });
await p.waitForTimeout(500);
const hist = () => p.evaluate(() => [...document.querySelectorAll("[data-r=cmdhist]")].map((e) => e.innerText || "").join("\n")).catch(() => "");
const view = () => p.evaluate(() => {
  const t = document.body.innerText || "";
  const bars = [...t.matchAll(/(\d{3,7})\s*mm\b/g)].map((m) => m[1]);
  const zoom = (t.match(/(\d+(?:\.\d+)?)\s*%/g) || []).slice(-1)[0] || "";
  const tabs = [...document.querySelectorAll("[data-r=tabs] *")].map((e) => ((String(e.className || "").includes("on") ? "*" : "") + (e.innerText || "").trim())).filter((s) => s !== "");
  return { zoom, bars, tabs };
});
await p.locator('input[type=file][accept*=".sv$"]').first().setInputFiles(file);
const t0 = Date.now();
for (let i = 0; i < 200; i++) { await p.waitForTimeout(300); if (/Loaded:/.test(await hist())) break; }
log("loaded after", ((Date.now() - t0) / 1000).toFixed(1) + "s");
for (const ms of [100, 400, 1200, 3000, 6000]) {
  await p.waitForTimeout(ms);
  log(`t+${ms}ms`, JSON.stringify(await view()));
}
// tab round trip
await p.locator("[data-r=tabs]").getByText("Layout1", { exact: true }).last().click({ timeout: 10000 }).catch(() => log("L1 click failed"));
await p.waitForTimeout(2500);
log("after Layout1", JSON.stringify(await view()));
await p.locator("[data-r=tabs]").getByText("Model", { exact: true }).last().click({ timeout: 10000 }).catch(() => log("Model click failed"));
await p.waitForTimeout(2500);
log("after back to Model", JSON.stringify(await view()));
log("LINES", JSON.stringify((await hist()).split("\n").slice(-10)));
await p.screenshot({ path: `/downloads/timeline-${tag}.png` }).catch(() => {});
log("SHOT", `/downloads/timeline-${tag}.png`);
await b.close();
