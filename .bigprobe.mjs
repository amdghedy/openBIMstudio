import { chromium } from "playwright";
import fs from "node:fs";
const b = await chromium.launch({ args: ["--use-gl=swiftshader", "--js-flags=--max-old-space-size=8192", "--disable-dev-shm-usage", "--disable-gpu"] });
const p = await b.newPage({ viewport: { width: 1100, height: 700 } });
p.on("crash", () => console.log("PAGE CRASH"));
await p.goto(process.argv[2], { waitUntil: "domcontentloaded", timeout: 120000 });
await p.waitForFunction(() => document.documentElement.getAttribute("data-obs-home") === "ready", null, { timeout: 120000 });
await p.locator("#obs-hero-3d").click({ timeout: 60000 });
await p.waitForFunction(() => !!window.__OBS_CTX__, null, { timeout: 60000 });
const palette = p.locator("#obs-command-palette"), input = palette.locator("input");
for (let i = 0; i < 8; i++) {
  if (!(await palette.isVisible())) await p.keyboard.press("Control+p");
  await p.waitForTimeout(400);
  if (await palette.isVisible()) { await input.fill(""); await input.pressSequentially("Drawing Editor"); break; }
}
await p.waitForTimeout(900);
await p.keyboard.press("Enter");
await p.waitForTimeout(5000);
await p.locator("[data-r=cmd]:visible").first().waitFor({ state: "visible", timeout: 60000 });
const b64 = fs.readFileSync("/downloads/rcp_mezz-e502861a.dwg").toString("base64");
await p.evaluate(async (b64) => {
  const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const inp = document.querySelector('input[data-r=importfile]');
  const dt = new DataTransfer();
  dt.items.add(new File([bin], "rcp.dwg"));
  inp.files = dt.files;
  inp.dispatchEvent(new Event("change", { bubbles: true }));
}, b64);
await p.waitForTimeout(100000);
const out = {};
out.props = await p.locator("[data-r=props]").innerText().then((t) => t.split("\n").filter(Boolean).slice(0, 14)).catch(() => "no-props");
out.histTail = await p.locator("[data-r=cmdhist]").first().innerText().then((t) => t.split("\n").filter(Boolean).slice(-6)).catch(() => "no-hist");
out.imageList = await p.evaluate(() => { try { return window.__OBS_CTX__.features.cadRun("IMAGELIST"); } catch (e) { return "err " + e; } });
await p.waitForTimeout(2000);
out.imageListLog = await p.locator("[data-r=cmdhist]").first().innerText().then((t) => t.split("\n").filter(Boolean).slice(-3)).catch(() => "no-hist");
await p.screenshot({ path: "/downloads/rcp-real-open.png" });
console.log(JSON.stringify(out, null, 1));
await b.close();
