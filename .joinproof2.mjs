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
const txt = async () => (await p.evaluate(() => document.body.innerText || "")).split("\n").map((s) => s.trim()).filter(Boolean);
log("DRAWN", JSON.stringify((await txt()).filter((l) => /wall|object|element|select/i.test(l)).slice(0, 8)));
await p.getByRole("button", { name: "Modify", exact: true }).first().click({ timeout: 8000 }).catch(() => log("modify click failed"));
await p.waitForTimeout(500);
await p.mouse.click(cx - 60, cy + 50); await p.waitForTimeout(1000);
log("AFTER-CLICK", JSON.stringify((await txt()).filter((l) => /select|wall|join/i.test(l)).slice(0, 8)));
await p.getByRole("button", { name: /Properties/ }).first().click({ timeout: 8000 }).catch(() => log("props click failed"));
await p.waitForTimeout(1500);
await p.mouse.move(C[0], C[1]);
for (let i = 0; i < 12; i++) { await p.mouse.wheel(0, -120); await p.waitForTimeout(120); }
await p.waitForTimeout(1200);
const clip = { x: Math.max(0, C[0] - 260), y: Math.max(0, C[1] - 210), width: 520, height: 420 };
await p.screenshot({ path: `/downloads/jp2-${tag}-zoom.png` }).catch(() => {});
await p.screenshot({ path: `/downloads/jp2-${tag}-corner-base.png`, clip }).catch(() => {});
const sel = p.locator("[data-s=wallJoinStatusElement]").first();
const n = await sel.count().catch(() => 0);
log("join field count", n);
if (!n) log("JOIN-SELECTS", JSON.stringify(await p.evaluate(() => [...document.querySelectorAll("select")].filter((s) => s.offsetParent !== null).map((s) => ({ n: s.getAttribute("data-s") || "", o: [...s.options].map((o) => o.value) })).filter((s) => s.o.some((o) => /chamfer|extended/i.test(o))))));
else log("current", await sel.inputValue().catch(() => "?"));
for (const v of ["allow", "disallow", "butt", "chamfer", "extended"]) {
  if (n) {
    await sel.selectOption(v, { timeout: 5000 }).catch((e) => log("select failed", v, String(e).slice(0, 80)));
    await p.waitForTimeout(1400);
    log("now", v, await sel.inputValue().catch(() => "?"));
  }
  await p.screenshot({ path: `/downloads/jp2-${tag}-corner-${v}.png`, clip }).catch(() => {});
  log("shot", v);
}
await b.close();
