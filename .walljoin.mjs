/** Draw a two-wall L with the ribbon Wall tool, then step the Join control through all five
 *  statuses and shoot the corner each time.
 *  Usage: node .walljoin.mjs <url> <tag> */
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
const hist = () => p.evaluate(() => [...document.querySelectorAll("[data-r=cmdhist]")].map((e) => e.innerText || "").join("\n")).catch(() => "");
const cmd = p.locator("[data-r=cmd]:visible").first();
const run = async (c) => { await cmd.fill(c); await cmd.press("Enter"); await p.waitForTimeout(500); };
await run("MODEL");
// Wall tool from the ribbon
await p.locator('[data-rtab=architecture]').first().click({ timeout: 15000 }).catch(() => log("no architecture tab"));
await p.waitForTimeout(600);
const wallBtn = p.getByRole("button", { name: /^Wall$/ }).first();
await wallBtn.click({ timeout: 15000 }).catch((e) => log("wall button failed", String(e).slice(0, 120)));
await p.waitForTimeout(600);
const box = await p.locator("canvas").first().boundingBox();
const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
await p.mouse.click(cx - 140, cy + 40); await p.waitForTimeout(350);
await p.mouse.click(cx + 110, cy + 40); await p.waitForTimeout(350);
await p.mouse.click(cx + 110, cy - 140); await p.waitForTimeout(350);
await p.keyboard.press("Enter");
await p.waitForTimeout(900);
await run("CENSUS");
log("HIST", JSON.stringify((await hist()).split("\n").slice(-6)));
const joinSel = p.locator("select").filter({ has: p.locator("option[value=chamfer]") }).first();
const n = await joinSel.count().catch(() => 0);
log("join selects with chamfer:", n);
if (n) {
  const opts = await joinSel.evaluate((s) => [...s.options].map((o) => o.value));
  log("OPTIONS", JSON.stringify(opts));
  for (const v of ["allow", "disallow", "butt", "chamfer", "extended"]) {
    await joinSel.selectOption(v).catch((e) => log("select failed", v, String(e).slice(0, 80)));
    await p.waitForTimeout(900);
    await p.screenshot({ path: `/downloads/walljoin-${tag}-${v}.png` }).catch(() => {});
    log("shot", v);
  }
}
await p.screenshot({ path: `/downloads/walljoin-${tag}.png` }).catch(() => {});
await b.close();
