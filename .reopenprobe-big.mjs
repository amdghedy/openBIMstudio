import { chromium } from "playwright";
const url = process.argv[2];
const file = process.argv[3];
const shot = process.argv[4] || "/downloads/reopen-served.png";
const T = () => new Date().toISOString().slice(11, 19);
const log = (...a) => console.log(`${T()} ` + a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
const b = await chromium.launch({ args: ["--use-gl=swiftshader","--js-flags=--max-old-space-size=3072","--disable-dev-shm-usage"] });
const ctx = await b.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true });
const p = await ctx.newPage();
p.on("crash", () => log("PAGE CRASHED"));
p.on("pageerror", (e) => log("PAGEERROR", String(e).slice(0, 160)));
await p.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
await p.waitForFunction(() => document.documentElement.getAttribute("data-obs-home") === "ready", null, { timeout: 60000 });
await p.locator("#obs-hero-2d").click({ timeout: 30000 });
await p.waitForFunction(() => !!window.__OBS_CTX__?.features?.cadRun, null, { timeout: 30000 });
await p.waitForTimeout(500);
const hist = () => p.evaluate(() => [...document.querySelectorAll("[data-r=cmdhist]")].map((e) => e.innerText || "").join("\n")).catch(() => "");
const t0 = Date.now();
await p.locator('input[type=file][accept*=".sv$"]').first().setInputFiles(file);
let loaded = false;
for (let i = 0; i < 120; i++) {
  await p.waitForTimeout(600);
  const h = await hist();
  if (/Loaded:/.test(h)) { loaded = true; break; }
}
log("reopened:", loaded, ((Date.now() - t0) / 1000).toFixed(1) + "s");
log("LOADED LINE", JSON.stringify((await hist()).split("\n").filter((l) => /Loaded:/.test(l)).slice(-1)[0] || ""));
const cmd = p.locator("[data-r=cmd]:visible").first();
await cmd.fill("QSELECT ALL"); await cmd.press("Enter");
await p.waitForTimeout(1500);
const props = await p.locator("[data-r=props]").first().innerText().catch(() => "");
log("SELECTION PANEL", JSON.stringify(props.slice(0, 300)));
log("HIST TAIL", JSON.stringify((await hist()).split("\n").slice(-6)));
await p.screenshot({ path: shot }).catch(() => {});
await b.close();
