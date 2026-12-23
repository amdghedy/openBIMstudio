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
await p.mouse.click(cx - 140, cy + 50); await p.waitForTimeout(400);
await p.mouse.click(cx + 110, cy + 50); await p.waitForTimeout(400);
await p.mouse.click(cx + 110, cy - 140); await p.waitForTimeout(400);
await p.keyboard.press("Enter");
await p.waitForTimeout(1200);
await p.keyboard.press("Escape");
await p.waitForTimeout(600);
const status = () => p.evaluate(() => {
  const t = document.body.innerText || "";
  const m = t.match(/Objects\s+(\d+)/);
  const sel = [...document.querySelectorAll("select")].filter((s) => s.offsetParent !== null).map((s, i) => ({ i, opts: [...s.options].map((o) => o.value) })).filter((s) => s.opts.includes("chamfer"));
  return { objects: m ? m[1] : "", joinSelects: sel.length };
});
log("after draw", JSON.stringify(await status()));
await p.keyboard.press("Control+a");
await p.waitForTimeout(800);
log("after ctrl+a", JSON.stringify(await status()));
await p.screenshot({ path: `/downloads/wj3d-${tag}-0-selected.png` }).catch(() => {});
const sel = p.locator("select").filter({ has: p.locator("option[value=chamfer]") });
const n = await sel.count();
log("chamfer selects", n);
for (let i = 0; i < n; i++) log("select", i, "visible", await sel.nth(i).isVisible().catch(() => false));
for (const v of ["allow", "disallow", "butt", "chamfer", "extended"]) {
  let done = false;
  for (let i = 0; i < n && !done; i++) {
    if (!(await sel.nth(i).isVisible().catch(() => false))) continue;
    try { await sel.nth(i).selectOption(v, { timeout: 3000 }); done = true; } catch { /* next */ }
  }
  await p.waitForTimeout(1000);
  await p.screenshot({ path: `/downloads/wj3d-${tag}-${v}.png` }).catch(() => {});
  log("set", v, done ? "ok" : "NO VISIBLE SELECT");
}
await b.close();
