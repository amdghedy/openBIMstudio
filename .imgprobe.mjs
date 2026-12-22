import { chromium } from "playwright";
import fs from "node:fs";
const b64 = fs.readFileSync("/downloads/rcp_mezz-e502861a.dwg").toString("base64");
const b = await chromium.launch({ args: ["--use-gl=swiftshader", "--js-flags=--max-old-space-size=4096", "--disable-dev-shm-usage"] });
const p = await b.newPage({ viewport: { width: 1500, height: 950 } });
const errs = [];
p.on("pageerror", (e) => errs.push(String(e).slice(0, 200)));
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
await p.waitForTimeout(6000);
await p.locator("[data-r=cmd]:visible").first().waitFor({ state: "visible", timeout: 60000 });

// Import the DWG through the editor's own file input.
await p.evaluate(async (b64) => {
  const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const inp = document.querySelector('input[data-r=importfile]');
  const dt = new DataTransfer();
  dt.items.add(new File([bin], "rcp.dwg"));
  inp.files = dt.files;
  inp.dispatchEvent(new Event("change", { bubbles: true }));
}, b64);
const hist = () => p.locator("[data-r=cmdhist]").first().innerText().catch(() => "");
let loaded = false;
for (let i = 0; i < 30; i++) {
  await p.waitForTimeout(3000);
  const h = await hist();
  if (/object|import|entities/i.test(h)) { loaded = true; if (i > 2) break; }
}
const out = { loaded, hist: (await hist()).split("\n").filter(Boolean).slice(-18) };
// Layout1
const tabs = await p.evaluate(() => [...document.querySelectorAll("*")].filter((e) => /^Layout1$/.test((e.textContent || "").trim()) && e.children.length === 0).length);
out.layoutTabCandidates = tabs;
await p.evaluate(() => {
  const el = [...document.querySelectorAll("*")].find((e) => /^Layout1$/.test((e.textContent || "").trim()) && e.children.length === 0);
  if (el) el.click();
});
await p.waitForTimeout(4000);
await p.evaluate(() => window.__OBS_CTX__?.features?.cadRun?.("IMAGELIST"));
await p.waitForTimeout(1500);
out.afterLayout = (await hist()).split("\n").filter(Boolean).slice(-12);
out.dxfImages = await p.evaluate(() => {
  const f = window.__OBS_CTX__?.features;
  if (typeof f?.cadDxfText !== "function") return "__NO_ACCESSOR__";
  const r = f.cadDxfText();
  const t = typeof r === "string" ? r : (r && (r.text || r.dxf)) || "";
  const lines = t.split(/\r?\n/).map((s) => s.trim());
  const found = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] === "IMAGE") {
      const g = {};
      for (let j = i + 1; j < Math.min(i + 120, lines.length) && lines[j] !== "0"; j += 2) {
        const code = lines[j], val = lines[j + 1];
        if (!/^\d+$/.test(code)) break;
        (g[code] ||= []).push(val);
      }
      found.push(g);
    }
  }
  return { count: found.length, images: found.slice(0, 6) };
});
out.errs = errs.slice(0, 4);
await p.screenshot({ path: "/downloads/imgprobe-local.png" });
console.log(JSON.stringify(out, null, 1));
await b.close();
