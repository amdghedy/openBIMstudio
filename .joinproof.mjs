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
await p.mouse.click(cx - 160, cy + 60); await p.waitForTimeout(400);
await p.mouse.click(cx + 120, cy + 60); await p.waitForTimeout(400);
await p.mouse.click(cx + 120, cy - 150); await p.waitForTimeout(400);
await p.keyboard.press("Enter"); await p.waitForTimeout(1000);
await p.keyboard.press("Escape"); await p.waitForTimeout(600);
await p.mouse.click(cx - 40, cy + 60); await p.waitForTimeout(1000);
await p.getByRole("button", { name: /Properties/ }).first().click({ timeout: 8000 }).catch(() => log("properties button not found"));
await p.waitForTimeout(1200);
const sel = p.locator("[data-s=wallJoinStatusElement]").first();
const n = await sel.count().catch(() => 0);
log("join field count", n);
if (!n) {
  const visible = await p.evaluate(() => [...document.querySelectorAll("select")].filter((s) => s.offsetParent !== null).map((s) => [...s.options].map((o) => o.value)).filter((o) => o.includes("chamfer")));
  log("visible join selects", JSON.stringify(visible));
}
for (const v of ["allow", "disallow", "butt", "chamfer", "extended"]) {
  if (n) {
    await sel.selectOption(v, { timeout: 5000 }).catch((e) => log("select failed", v, String(e).slice(0, 80)));
    await p.waitForTimeout(1200);
  }
  await p.screenshot({ path: `/downloads/joinproof-${tag}-${v}.png` }).catch(() => {});
  log("shot", v);
}
await b.close();
