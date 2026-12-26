import { chromium } from "playwright";
const url = process.argv[2];
const file = "/downloads/rcp-qsave-fixed.dxf";
const T = () => new Date().toISOString().slice(11, 19);
const log = (...a) => console.log(`${T()} ` + a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
const b = await chromium.launch({ args: ["--use-gl=swiftshader"] });
const ctx = await b.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true });
const p = await ctx.newPage();
p.on("crash", () => log("PAGE CRASHED"));
await p.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
await p.waitForFunction(() => document.documentElement.getAttribute("data-obs-home") === "ready", null, { timeout: 60000 });
await p.locator("#obs-hero-2d").click({ timeout: 30000 });
await p.waitForFunction(() => !!window.__OBS_CTX__?.features?.cadRun, null, { timeout: 30000 });
await p.waitForTimeout(500);
const t0 = Date.now();
await p.locator('input[type=file][accept*=".sv$"]').first().setInputFiles(file);
const hist = () => p.evaluate(() => [...document.querySelectorAll("[data-r=cmdhist]")].map((e) => e.innerText || "").join("\n")).catch(() => "");
let loaded = false;
for (let i = 0; i < 100; i++) {
  await p.waitForTimeout(700);
  const h = await hist();
  if (/Loaded:/.test(h)) { loaded = true; break; }
}
log("reimported:", loaded, ((Date.now() - t0) / 1000).toFixed(1) + "s");
log("LOADED LINE", JSON.stringify((await hist()).split("\n").filter((l) => /Loaded:/.test(l)).slice(-1)[0] || ""));
await p.screenshot({ path: "/downloads/qsave-reimport.png" }).catch(() => {});
await b.close();
