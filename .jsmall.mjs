import { chromium } from "playwright";
const [url, tag] = process.argv.slice(2);
const T = () => new Date().toISOString().slice(11, 19);
const log = (...a) => console.log(`${T()} ` + a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
const b = await chromium.launch({ args: ["--use-gl=swiftshader"] });
const ctx = await b.newContext({ viewport: { width: 1200, height: 800 } });
const p = await ctx.newPage();
await p.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
await p.waitForFunction(() => document.documentElement.getAttribute("data-obs-home") === "ready", null, { timeout: 60000 });
await p.locator("#obs-hero-3d").click({ timeout: 30000 });
await p.waitForTimeout(3000);
await p.getByRole("button", { name: "Architecture", exact: true }).first().click({ timeout: 15000 });
await p.waitForTimeout(700);
// plan view + closer drawing scale first
await p.locator("text=TOP").first().click({ timeout: 8000 }).catch(() => log("top failed"));
await p.waitForTimeout(1200);
const scale = p.locator("select").filter({ hasText: "1:20" }).first();
log("scale selects", await scale.count());
await scale.selectOption("1:20").catch(async () => {
  const opts = await p.evaluate(() => [...document.querySelectorAll("select")].map((s, i) => ({ i, o: [...s.options].map((o) => o.value), v: s.value })).filter((s) => s.o.some((o) => /1:20/.test(o))));
  log("SCALESEL", JSON.stringify(opts));
});
await p.waitForTimeout(1200);
await p.getByRole("button", { name: /^Wall$/ }).first().click({ timeout: 8000 });
await p.waitForTimeout(700);
const box = await p.locator("canvas").first().boundingBox();
const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
const A = [cx - 40, cy + 20], C = [cx + 40, cy + 20], B = [cx + 40, cy - 40];
for (const [x, y] of [A, C, B]) { await p.mouse.click(x, y); await p.waitForTimeout(500); }
await p.keyboard.press("Enter"); await p.waitForTimeout(1000);
await p.keyboard.press("Escape"); await p.waitForTimeout(700);
await p.mouse.click(cx - 5, cy + 20); await p.waitForTimeout(1200);
const lines = (await p.evaluate(() => document.body.innerText || "")).split("\n").map((s) => s.trim()).filter((l) => /^(Length|Width|Wall \d+|Thickness|Scale)/i.test(l) || /^[\d.]+ m$/.test(l));
log("PANEL", JSON.stringify(lines.slice(0, 12)));
await p.mouse.move(C[0], C[1]);
for (let i = 0; i < 4; i++) { await p.mouse.wheel(0, -120); await p.waitForTimeout(150); }
await p.mouse.move(C[0] + 250, C[1] - 180);
await p.waitForTimeout(800);
await p.screenshot({ path: `/downloads/js-${tag}-full.png` });
const clip = { x: Math.max(0, C[0] - 220), y: Math.max(0, C[1] - 180), width: 440, height: 360 };
await p.screenshot({ path: `/downloads/js-${tag}-corner.png`, clip });
log("done");
await b.close();
