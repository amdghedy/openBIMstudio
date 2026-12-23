/** Framing proof for the Model tab on a real saved file.
 *
 *  Opens the file through the drawing editor, clicks the Model tab the way a user does,
 *  and records what the view actually shows: a screenshot, the coordinate at the middle of
 *  the canvas, and the zoom percentage the status bar reports. A drawing that lands as a
 *  blob at a 500,000 mm scale bar reads as a tiny zoom percentage with the plan as a dot;
 *  a framed drawing has the plan filling the canvas.
 *
 *  Usage: node .modelframe.mjs <url> <dxf> <shot.png>
 */
import { chromium } from "playwright";
const url = process.argv[2];
const file = process.argv[3];
const shot = process.argv[4] || "/downloads/model-frame.png";
const T = () => new Date().toISOString().slice(11, 19);
const log = (...a) => console.log(`${T()} ` + a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));

const b = await chromium.launch({ args: ["--use-gl=swiftshader"] });
const ctx = await b.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true });
const p = await ctx.newPage();
p.on("crash", () => log("PAGE CRASHED"));
p.on("pageerror", (e) => log("PAGEERROR", String(e).slice(0, 160)));
await p.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
await p.waitForFunction(() => document.documentElement.getAttribute("data-obs-home") === "ready", null, { timeout: 60000 });
await p.locator("#obs-hero-2d").click({ timeout: 30000 });
await p.waitForFunction(() => !!window.__OBS_CTX__?.features?.cadRun, null, { timeout: 30000 });
await p.waitForTimeout(500);
const hist = () => p.evaluate(() => [...document.querySelectorAll("[data-r=cmdhist]")].map((e) => e.innerText || "").join("\n")).catch(() => "");

const t0 = Date.now();
await p.locator('input[type=file][accept*=".sv$"]').first().setInputFiles(file);
let loaded = false;
for (let i = 0; i < 120; i++) {
  await p.waitForTimeout(600);
  if (/Loaded:/.test(await hist())) { loaded = true; break; }
}
log("reopened:", loaded, ((Date.now() - t0) / 1000).toFixed(1) + "s");
log("LOADED LINE", JSON.stringify((await hist()).split("\n").filter((l) => /Loaded:/.test(l)).slice(-1)[0] || ""));
log("TABS", JSON.stringify(await p.evaluate(() => [...document.querySelectorAll("[data-r=tabs] *")].map((e) => (e.innerText || "").trim()).filter(Boolean).slice(0, 16))));

const readView = async (label) => {
  const box = await p.locator("canvas").first().boundingBox();
  if (box) { await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await p.waitForTimeout(250); }
  const coords = await p.locator("[data-s=coords]").first().innerText().catch(() => "");
  const status = await p.evaluate(() => {
    const t = document.body.innerText || "";
    const zoom = (t.match(/(\d+(?:\.\d+)?)\s*%/) || [])[1] || "";
    const bar = (t.match(/(\d+(?:\.\d+)?)\s*mm\b/) || [])[0] || "";
    return { zoom, bar };
  });
  log(`VIEW ${label}`, JSON.stringify({ coords, ...status }));
};

await readView("as-opened");

try {
  const modelTab = p.locator("[data-r=tabs]").getByText("Model", { exact: true }).last();
  await modelTab.click({ timeout: 10000 });
  await p.waitForTimeout(2500);
  log("CLICKED Model");
} catch (e) { log("MODEL TAB CLICK FAILED", String(e).slice(0, 140)); }
await readView("model");
// The view span in world units, from the coordinate readout at the canvas edges: that is the
// number that separates "framed" (about the declared 420 m) from "blob" (the 972 m geometry box).
const cbox = await p.locator("canvas").first().boundingBox();
log("CANVAS BOX", JSON.stringify(cbox));
const coordAt = async (x, y) => {
  await p.mouse.move(x, y); await p.waitForTimeout(260);
  // The cursor readout is whichever visible element shows four-decimal world coords.
  const t = await p.evaluate(() => {
    const re = /^-?\d+\.\d{4},\s*-?\d+\.\d{4}/;
    for (const e of document.querySelectorAll("body *")) {
      if (e.children.length) continue;
      const s = (e.textContent || "").trim();
      if (!re.test(s)) continue;
      const r = e.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight) return s;
    }
    return "";
  }).catch(() => "");
  const m = t.split(",").map((v) => parseFloat(v));
  return { x: m[0], y: m[1], raw: t };
};
if (cbox) {
  const midY = cbox.y + cbox.height / 2;
  const left = await coordAt(cbox.x + 6, midY);
  const right = await coordAt(cbox.x + cbox.width - 6, midY);
  const top = await coordAt(cbox.x + cbox.width / 2, cbox.y + 6);
  const bottom = await coordAt(cbox.x + cbox.width / 2, cbox.y + cbox.height - 6);
  log("SPAN", JSON.stringify({ width_mm: Math.round(Math.abs(right.x - left.x)), height_mm: Math.round(Math.abs(bottom.y - top.y)), left, right, top, bottom }));
}
await p.screenshot({ path: shot }).catch(() => {});
log("SHOT", shot);
await b.close();
