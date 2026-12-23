/** 3D authoring workspace: find the Wall tool, draw an L, and find the Join control.
 *  Usage: node .join3d.mjs <url> <tag> */
import { chromium } from "playwright";
const [url, tag] = process.argv.slice(2);
const T = () => new Date().toISOString().slice(11, 19);
const log = (...a) => console.log(`${T()} ` + a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
const b = await chromium.launch({ args: ["--use-gl=swiftshader"] });
const ctx = await b.newContext({ viewport: { width: 1200, height: 800 } });
const p = await ctx.newPage();
p.on("pageerror", (e) => log("PAGEERROR", String(e).slice(0, 160)));
await p.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
await p.waitForFunction(() => document.documentElement.getAttribute("data-obs-home") === "ready", null, { timeout: 60000 });
await p.locator("#obs-hero-3d").click({ timeout: 30000 });
await p.waitForTimeout(3000);
const tabs = await p.evaluate(() => [...document.querySelectorAll("[data-rtab]")].map((e) => e.getAttribute("data-rtab")));
log("RTABS", JSON.stringify(tabs));
await p.locator('[data-rtab=architecture]').first().click({ timeout: 15000 }).catch((e) => log("arch click failed", String(e).slice(0, 100)));
await p.waitForTimeout(800);
const btns = await p.evaluate(() => [...document.querySelectorAll("button")].filter((e) => e.offsetParent !== null).map((e) => (e.innerText || "").trim()).filter((t) => t && t.length < 24).slice(0, 80));
log("VISIBLE BUTTONS", JSON.stringify(btns));
const selects = await p.evaluate(() => [...document.querySelectorAll("select")].filter((s) => s.offsetParent !== null).map((s) => ({ opts: [...s.options].map((o) => o.value) })).filter((s) => s.opts.includes("chamfer")));
log("VISIBLE JOIN SELECTS", JSON.stringify(selects));
await p.screenshot({ path: `/downloads/join3d-${tag}.png` }).catch(() => {});
log("SHOT", `/downloads/join3d-${tag}.png`);
await b.close();
