import { chromium } from "playwright";
const [url, tag] = process.argv.slice(2);
const T = () => new Date().toISOString().slice(11, 19);
const log = (...a) => console.log(`${T()} ` + a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
const b = await chromium.launch({ args: ["--use-gl=swiftshader"] });
const ctx = await b.newContext({ viewport: { width: 1200, height: 800 } });
const p = await ctx.newPage();
p.on("pageerror", (e) => log("PAGEERROR", String(e).slice(0, 160)));
const body = async () => (await p.evaluate(() => document.body.innerText || "")).split("\n").map((s) => s.trim()).filter(Boolean);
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
await p.keyboard.press("Escape"); await p.waitForTimeout(800);
let sel = null;
for (const [x, y] of [[cx + 60, cy - 40], [cx + 60, cy - 70], [cx + 60, cy - 100], [cx + 61, cy - 55]]) {
  await p.mouse.click(x, y); await p.waitForTimeout(900);
  const hit = (await body()).filter((l) => /^Wall \d+$/.test(l));
  log("pick", x, y, JSON.stringify(hit));
  if (hit.length) { sel = hit[0]; break; }
}
log("selected", sel);
const js = p.locator("[data-s=wallJoinStatusElement]").first();
log("join fields (3d)", await js.count().catch(() => 0));
if (await js.count()) {
  await js.selectOption("butt", { timeout: 5000 }).catch((e) => log("butt failed", String(e).slice(0, 60)));
  await p.waitForTimeout(1200);
  log("now", await js.inputValue().catch(() => "?"));
}
await p.getByRole("button", { name: "Architecture", exact: true }).first().click({ timeout: 15000 });
await p.waitForTimeout(700);
await p.getByRole("button", { name: /^Wall$/ }).first().click({ timeout: 8000 });
await p.waitForTimeout(700);
await p.mouse.click(cx + 60, cy + 30); await p.waitForTimeout(600);
await p.mouse.click(cx + 170, cy + 30); await p.waitForTimeout(600);
await p.keyboard.press("Enter"); await p.waitForTimeout(1000);
await p.keyboard.press("Escape"); await p.waitForTimeout(800);
await p.locator("text=2D DOCS").first().click({ timeout: 8000 }).catch(() => log("2d toggle failed"));
await p.waitForTimeout(3000);
log("plan", (await body()).filter((l) => /authored|zoom \d+%/.test(l)).join(" | "));
for (const [x, y] of [[790, 530], [800, 545], [780, 520], [810, 555]]) {
  await p.mouse.click(x, y); await p.waitForTimeout(900);
  const hit = (await body()).filter((l) => /^Wall \d+$/.test(l));
  if (hit.length) { log("plan selected", hit[0], x, y); break; }
}
log("plan join", await p.locator("[data-s=wallJoinStatusElement]").first().inputValue().catch(() => "none"));
await p.screenshot({ path: `/downloads/jp6-${tag}-wide.png` });
await p.mouse.move(840, 480);
for (let i = 0; i < 11; i++) { await p.mouse.wheel(0, -120); await p.waitForTimeout(150); }
await p.waitForTimeout(1200);
await p.mouse.move(1100, 250);
await p.waitForTimeout(600);
log("zoom", (await body()).filter((l) => /zoom \d+%/.test(l)).join(" | "));
await p.screenshot({ path: `/downloads/jp6-${tag}-full.png` });
await b.close();
