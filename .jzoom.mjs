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
await p.getByRole("button", { name: /^Wall$/ }).first().click({ timeout: 8000 });
await p.waitForTimeout(700);
const box = await p.locator("canvas").first().boundingBox();
const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
const A = [cx - 140, cy + 50], C = [cx + 110, cy + 50], B = [cx + 110, cy - 140];
for (const [x, y] of [A, C, B]) { await p.mouse.click(x, y); await p.waitForTimeout(450); }
await p.keyboard.press("Enter"); await p.waitForTimeout(1000);
await p.keyboard.press("Escape"); await p.waitForTimeout(700);
await p.mouse.click(cx - 60, cy + 50); await p.waitForTimeout(1000);
await p.getByRole("button", { name: /Properties/ }).first().click({ timeout: 8000 }).catch(() => log("props click failed"));
await p.waitForTimeout(1500);
const panel = (await p.evaluate(() => document.body.innerText || "")).split("\n").map((s) => s.trim()).filter(Boolean);
log("PANEL", JSON.stringify(panel.slice(0, 40)));
await p.screenshot({ path: `/downloads/jz-${tag}-0.png` });
await p.mouse.move(C[0], C[1]);
let steps = 0;
for (const target of [3, 6, 9, 12]) {
  while (steps < target) { await p.mouse.wheel(0, -120); await p.waitForTimeout(150); steps++; }
  await p.waitForTimeout(900);
  await p.mouse.move(C[0] + 300, C[1] - 200);
  await p.waitForTimeout(400);
  await p.screenshot({ path: `/downloads/jz-${tag}-${target}.png` });
  await p.mouse.move(C[0], C[1]);
  log("shot steps", target);
}
await b.close();
