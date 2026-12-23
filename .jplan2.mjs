import { chromium } from "playwright";
const [url, tag] = process.argv.slice(2);
const log = (...a) => console.log(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
const b = await chromium.launch({ args: ["--use-gl=swiftshader"] });
const ctx = await b.newContext({ viewport: { width: 1200, height: 800 } });
const p = await ctx.newPage();
await p.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
await p.waitForFunction(() => document.documentElement.getAttribute("data-obs-home") === "ready", null, { timeout: 60000 });
await p.locator("#obs-hero-3d").click({ timeout: 30000 });
await p.waitForTimeout(3000);
await p.getByRole("button", { name: "Architecture", exact: true }).first().click({ timeout: 15000 });
await p.waitForTimeout(700);
await p.getByRole("button", { name: /^Wall$/ }).first().click({ timeout: 8000 });
await p.waitForTimeout(700);
const box = await p.locator("canvas").first().boundingBox();
const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
for (const [x, y] of [[cx - 60, cy + 30], [cx + 60, cy + 30], [cx + 60, cy - 90]]) { await p.mouse.click(x, y); await p.waitForTimeout(500); }
await p.keyboard.press("Enter"); await p.waitForTimeout(1000);
await p.keyboard.press("Escape"); await p.waitForTimeout(700);
await p.locator("text=2D DOCS").first().click({ timeout: 8000 });
await p.waitForTimeout(3000);
// command line: try a zoom command
const cmd = p.locator("input").last();
await cmd.click({ timeout: 5000 }).catch(() => log("no cmd input"));
await p.keyboard.type("Z");
await p.keyboard.press("Enter");
await p.waitForTimeout(1200);
const hist = await p.evaluate(() => [...document.querySelectorAll("[data-r=cmdhist], .obs-cmdhist, #obs-cmdhist")].map((e) => (e.innerText || "").slice(-300)).join("\n"));
log("HIST", JSON.stringify(hist.slice(-300)));
const lines = (await p.evaluate(() => document.body.innerText || "")).split("\n").map((s) => s.trim()).filter((l) => /zoom|window|command|extents|factor|scale/i.test(l));
log("LINES", JSON.stringify(lines.slice(-8)));
// wheel zoom on the corner of the L
const corner = [840, 480];
await p.mouse.move(corner[0], corner[1]);
for (let i = 0; i < 8; i++) { await p.mouse.wheel(0, -120); await p.waitForTimeout(150); }
await p.waitForTimeout(1000);
await p.mouse.move(corner[0] + 200, corner[1] - 150);
await p.waitForTimeout(500);
await p.screenshot({ path: `/downloads/jplan2-${tag}-zoom.png` });
log("zoom line", JSON.stringify((await p.evaluate(() => document.body.innerText || "")).split("\n").map((s) => s.trim()).filter((l) => /zoom \d+%/.test(l))));
await b.close();
