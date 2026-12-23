/** Open a drawing from the landing screen (not the drawing editor) and sample the view. */
import { chromium } from "playwright";
const [url, file, tag] = process.argv.slice(2);
const T = () => new Date().toISOString().slice(11, 19);
const log = (...a) => console.log(`${T()} ` + a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
const b = await chromium.launch({ args: ["--use-gl=swiftshader"] });
const ctx = await b.newContext({ viewport: { width: 1200, height: 800 } });
const p = await ctx.newPage();
await p.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
await p.waitForFunction(() => document.documentElement.getAttribute("data-obs-home") === "ready", null, { timeout: 60000 });
const inputs = await p.evaluate(() => [...document.querySelectorAll("input[type=file]")].map((e) => ({ accept: e.getAttribute("accept"), id: e.id, cls: String(e.className).slice(0, 40), hidden: e.offsetParent === null })));
log("HOME FILE INPUTS", JSON.stringify(inputs));
const buttons = await p.evaluate(() => [...document.querySelectorAll("button, [role=button], a")].map((e) => (e.innerText || "").trim()).filter((t) => t && t.length < 30).slice(0, 40));
log("HOME BUTTONS", JSON.stringify(buttons));
await b.close();
