import { chromium } from "playwright";
import fs from "node:fs";
const url = process.argv[2];
const b = await chromium.launch({ args: ["--use-gl=swiftshader"] });
const p = await b.newPage({ viewport: { width: 1400, height: 900 } });
const errs = [];
p.on("pageerror", (e) => errs.push(String(e).slice(0, 160)));
await p.addInitScript(() => {
  const orig = HTMLInputElement.prototype.click;
  window.__lastInput = null;
  HTMLInputElement.prototype.click = function () {
    if (this.type === "file") { window.__lastInput = this; return; }
    return orig.call(this);
  };
});
await p.goto(url, { waitUntil: "domcontentloaded", timeout: 120000 });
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
await p.waitForTimeout(6000);
const cmd = p.locator("[data-r=cmd]:visible").first();
await cmd.waitFor({ state: "visible", timeout: 60000 });
const hist = () => p.locator("[data-r=cmdhist]").first().innerText().catch(() => "");
const type = async (line) => { await cmd.fill(line); await cmd.press("Enter"); await p.waitForTimeout(300); };
const canvasPixels = () => p.evaluate(() => {
  const all = [...document.querySelectorAll("canvas")];
  const c = all.sort((a, b) => b.width * b.height - a.width * a.height)[0];
  return c ? c.toDataURL().length + ":" + c.toDataURL().slice(-120) : "no-canvas";
});
// open the repro DXF through the editor's own input
await p.evaluate(async (b64) => {
  const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const inp = document.querySelector('input[data-r=importfile]');
  const dt = new DataTransfer();
  dt.items.add(new File([bin], "raster-real-big.dxf"));
  inp.files = dt.files;
  inp.dispatchEvent(new Event("change", { bubbles: true }));
}, fs.readFileSync("/downloads/raster-real-big.dxf").toString("base64"));
await p.waitForTimeout(9000);
await p.mouse.move(20, 500);
await p.waitForTimeout(800);
const out = { hist: (await hist()).split("\n").filter(Boolean).slice(-8) };
await type("IMAGELIST");
await type("ZOOM E");
await p.waitForTimeout(1200);
await p.mouse.move(20, 500);
const before = await canvasPixels();
await p.screenshot({ path: "/downloads/raster-big-before.png" });
// attach 1.png through IMAGEATTACH's own picker
await p.evaluate(() => window.__OBS_CTX__.features.cadRun("IMAGEATTACH"));
await p.waitForTimeout(700);
await p.evaluate(async (b64) => {
  const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const inp = window.__lastInput;
  const dt = new DataTransfer();
  dt.items.add(new File([bin], "1.png", { type: "image/png" }));
  inp.files = dt.files;
  inp.dispatchEvent(new Event("change"));
}, fs.readFileSync("/downloads/1.png").toString("base64"));
await p.waitForTimeout(3500);
await p.mouse.move(20, 500);
await p.waitForTimeout(600);
const after = await canvasPixels();
await p.screenshot({ path: "/downloads/raster-big-after.png" });
await type("IMAGELIST");
out.attachLog = (await hist()).split("\n").filter(Boolean).slice(-6);
out.pixelsChanged = before !== after;
out.before = before.slice(0, 24);
out.after = after.slice(0, 24);
out.errs = errs.slice(0, 4);
console.log(JSON.stringify(out, null, 1));
await b.close();
