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
await p.mouse.click(cx, cy + 30); await p.waitForTimeout(1200);
const dom = await p.evaluate(() => {
  const inputs = [...document.querySelectorAll("input")].filter((i) => i.offsetParent !== null).map((i) => ({ type: i.type, value: i.value, dataS: i.getAttribute("data-s"), name: i.name, ph: i.placeholder, cls: i.className.slice(0, 40) }));
  const labels = [...document.querySelectorAll("*")].filter((e) => !e.children.length && /thickness|width|join/i.test(e.textContent || "")).map((e) => ({ t: (e.textContent || "").trim().slice(0, 40), tag: e.tagName, dataS: e.getAttribute("data-s"), parentHtml: (e.parentElement?.outerHTML || "").slice(0, 220) }));
  return { inputs: inputs.slice(0, 20), labels: labels.slice(0, 8) };
});
log("INPUTS", JSON.stringify(dom.inputs));
log("LABELS", JSON.stringify(dom.labels));
log("2D-DOCS", JSON.stringify(await p.evaluate(() => [...document.querySelectorAll("button,div[role=button]")].filter((e) => /2D/i.test(e.textContent || "")).map((e) => (e.textContent || "").trim().slice(0, 20)).slice(0, 6))));
await b.close();
