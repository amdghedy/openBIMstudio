/** Draw a two-wall L, then list every Join control the UI offers and its options.
 *  Usage: node .joindropdown.mjs <url> <tag> */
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
await p.locator("#obs-hero-2d").click({ timeout: 30000 });
await p.waitForFunction(() => !!window.__OBS_CTX__?.features?.cadRun, null, { timeout: 30000 });
await p.waitForTimeout(1200);
const cmd = p.locator("[data-r=cmd]:visible").first();
const run = async (c) => { await cmd.fill(c); await cmd.press("Enter"); await p.waitForTimeout(400); };
const hist = () => p.evaluate(() => [...document.querySelectorAll("[data-r=cmdhist]")].map((e) => e.innerText || "").join("\n")).catch(() => "");
const box = await p.locator("canvas").first().boundingBox();
const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
// two walls forming an L, drawn on the model tab
await run("MODEL");
await run("WALL");
await p.mouse.click(cx - 150, cy);
await p.waitForTimeout(300);
await p.mouse.click(cx + 100, cy);
await p.waitForTimeout(300);
await p.mouse.click(cx + 100, cy - 150);
await p.waitForTimeout(300);
await p.keyboard.press("Enter");
await p.waitForTimeout(800);
await run("CENSUS");
log("CENSUS", JSON.stringify((await hist()).split("\n").filter((l) => /CENSUS|WALL/.test(l)).slice(-4)));
const selects = await p.evaluate(() => [...document.querySelectorAll("select")].map((s) => ({
  name: s.getAttribute("data-s") || s.name || s.id || "",
  opts: [...s.options].map((o) => `${o.value}=${o.textContent.trim()}`),
})).filter((s) => s.opts.some((o) => /join|butt|chamfer|extended/i.test(o))));
log("JOIN SELECTS", JSON.stringify(selects));
await p.screenshot({ path: `/downloads/join-${tag}.png` }).catch(() => {});
log("SHOT", `/downloads/join-${tag}.png`);
await b.close();
