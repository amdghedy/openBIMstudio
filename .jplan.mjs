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
const A = [cx - 60, cy + 30], C = [cx + 60, cy + 30], B = [cx + 60, cy - 90];
for (const [x, y] of [A, C, B]) { await p.mouse.click(x, y); await p.waitForTimeout(500); }
await p.keyboard.press("Enter"); await p.waitForTimeout(1000);
await p.keyboard.press("Escape"); await p.waitForTimeout(700);
// plan view through the view cube's TOP face
const cube = await p.evaluate(() => {
  const els = [...document.querySelectorAll("*")].filter((e) => !e.children.length && (e.textContent || "").trim() === "TOP");
  return els.map((e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), w: Math.round(r.width) }; });
});
log("TOP els", JSON.stringify(cube));
if (cube.length) { await p.mouse.click(cube[0].x, cube[0].y); await p.waitForTimeout(1800); }
const nums = () => p.evaluate(() => [...document.querySelectorAll("input[type=number]")].filter((i) => i.offsetParent !== null).map((i) => i.value));
const setThick = async (v) => { const inp = p.locator("input[type=number]").first(); await inp.click({ timeout: 5000 }); await inp.fill(String(v)); await inp.press("Enter"); await p.waitForTimeout(1200); };
await p.mouse.click(cx, cy + 30); await p.waitForTimeout(1000);
log("A nums", JSON.stringify(await nums()));
if ((await nums()).length) { await setThick(1.0); log("A after", JSON.stringify(await nums())); }
await p.mouse.click(cx + 60, cy - 40); await p.waitForTimeout(1000);
log("B nums", JSON.stringify(await nums()));
if ((await nums()).length) { await setThick(1.0); log("B after", JSON.stringify(await nums())); }
await p.mouse.click(cx, cy + 30); await p.waitForTimeout(1200);
await p.getByRole("button", { name: /Properties/ }).first().click({ timeout: 8000 }).catch(() => log("props click failed"));
await p.waitForTimeout(1200);
await p.mouse.move(cx + 340, cy - 250);
await p.waitForTimeout(900);
await p.screenshot({ path: `/downloads/jplan-${tag}-full.png` });
log("sel", await p.evaluate(() => (document.body.innerText || "").match(/(\d+) selected/)?.[1] || "?"));
await b.close();
