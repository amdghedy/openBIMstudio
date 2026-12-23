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
const A = [cx - 60, cy + 30], C = [cx + 60, cy + 30], B = [cx + 60, cy - 90];
for (const [x, y] of [A, C, B]) { await p.mouse.click(x, y); await p.waitForTimeout(500); }
await p.keyboard.press("Enter"); await p.waitForTimeout(1000);
await p.keyboard.press("Escape"); await p.waitForTimeout(700);
await p.mouse.click(cx, cy + 30); await p.waitForTimeout(900);
await p.keyboard.down("Control");
await p.mouse.click(cx + 60, cy - 40); await p.waitForTimeout(900);
await p.keyboard.up("Control");
log("selected count", (await p.evaluate(() => (document.body.innerText || "").match(/(\d+) selected/)?.[1] || "?")));
const readThick = () => p.evaluate(() => {
  const labels = [...document.querySelectorAll("*")].filter((e) => !e.children.length && /^Thickness \(m\)$/.test((e.textContent || "").trim()));
  const lab = labels[0]; let n = lab && lab.parentElement;
  for (let i = 0; i < 4 && n; i++, n = n.parentElement) { const inp = n.querySelector("input"); if (inp) return inp.value; }
  return "?";
});
log("thickness before", await readThick());
await p.evaluate(() => {
  const labels = [...document.querySelectorAll("*")].filter((e) => !e.children.length && /^Thickness \(m\)$/.test((e.textContent || "").trim()));
  const lab = labels[0]; let n = lab && lab.parentElement;
  for (let i = 0; i < 4 && n; i++, n = n.parentElement) {
    const inp = n.querySelector("input");
    if (inp) {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
      setter.call(inp, "1.0");
      inp.dispatchEvent(new Event("input", { bubbles: true }));
      inp.dispatchEvent(new Event("change", { bubbles: true }));
      inp.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      return;
    }
  }
});
await p.waitForTimeout(1500);
log("thickness after", await readThick());
await p.mouse.move(cx + 320, cy - 260);
await p.waitForTimeout(800);
await p.screenshot({ path: `/downloads/jth-${tag}-full.png` });
log("done");
await b.close();
