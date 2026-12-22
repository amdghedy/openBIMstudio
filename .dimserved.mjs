import { chromium } from "playwright";
const url = process.argv[2];
const b = await chromium.launch({ args: ["--use-gl=swiftshader"] });
const p = await b.newPage({ viewport: { width: 1500, height: 950 } });
const errs = [];
p.on("pageerror", (e) => errs.push(String(e).slice(0, 200)));
await p.goto(url, { waitUntil: "domcontentloaded", timeout: 120000 });
await p.waitForFunction(() => document.documentElement.getAttribute("data-obs-home") === "ready", null, { timeout: 120000 });
await p.locator("#obs-hero-3d").click({ timeout: 60000 });
await p.waitForFunction(() => !!window.__OBS_CTX__, null, { timeout: 60000 });
// palette -> Drawing Editor
const palette = p.locator("#obs-command-palette");
const input = palette.locator("input");
for (let i = 0; i < 8; i++) {
  if (!(await palette.isVisible())) await p.keyboard.press("Control+p");
  await p.waitForTimeout(400);
  if (await palette.isVisible()) { await input.fill(""); await input.pressSequentially("Drawing Editor"); break; }
}
await p.waitForTimeout(900);
await p.keyboard.press("Enter");
await p.waitForTimeout(6000);
const shell = await p.locator(".obs-cad-shell, .obs-cad-viewer").first().isVisible().catch(() => false);
const cmd = p.locator("[data-r=cmd]:visible").first();
await cmd.waitFor({ state: "visible", timeout: 60000 });

const accessors = await p.evaluate(() => {
  const f = window.__OBS_CTX__?.features || {};
  return { cadRun: typeof f.cadRun, cadDxfText: typeof f.cadDxfText };
});

const type = async (line) => { await cmd.fill(line); await cmd.press("Enter"); await p.waitForTimeout(350); };
const dxf = () => p.evaluate(() => {
  const f = window.__OBS_CTX__?.features;
  if (typeof f?.cadDxfText !== "function") return "__NO_ACCESSOR__";
  const r = f.cadDxfText();
  return typeof r === "string" ? r : (r && (r.text || r.dxf)) || "";
});
const hist = () => p.locator("[data-r=cmdhist]").first().innerText().catch(() => "");

const out = { accessors, shell, steps: [] };
if (accessors.cadDxfText !== "function" || accessors.cadRun !== "function") {
  out.fatal = "accessor missing; not trusting any result";
  console.log(JSON.stringify(out, null, 1));
  await b.close();
  process.exit(0);
}

await type("DIMLINEAR"); await type("0,0"); await type("100,0"); await type("50,10");
await type("QSELECT ALL");
let d = await dxf();
out.steps.push({ step: "after DIMLINEAR", has2x100: d.includes("2x100"), hasDim: /DIMENSION|TEXT/.test(d), len: d.length });

await type("DIMEDIT N 2x100");
await p.waitForTimeout(1200);
d = await dxf();
out.steps.push({ step: "DIMEDIT N 2x100", has2x100: d.includes("2x100"), log: /DIMEDIT: text of 1 dimension\(s\) set to "2x100"/.test(await hist()) });
await p.screenshot({ path: "/downloads/dimedit-served-override.png" });

await type("DIMEDIT R 30");
await p.waitForTimeout(1200);
d = await dxf();
out.steps.push({ step: "DIMEDIT R 30", rotation30: d.includes("\n50\n30\n"), has2x100: d.includes("2x100") });

await type("DIMEDIT H");
await p.waitForTimeout(1200);
d = await dxf();
out.steps.push({ step: "DIMEDIT H", has2x100: d.includes("2x100"), rotation30: d.includes("\n50\n30\n"), measurement: /\b100\b/.test(d) });

await type("QSELECT ALL");
await type("DIMTEDIT L");
await p.waitForTimeout(1200);
const h = await hist();
out.steps.push({ step: "DIMTEDIT L", logMatch: /DIMTEDIT: text of 1 dimension\(s\) set left\./.test(h) });

out.tail = h.split("\n").filter(Boolean).slice(-14);
out.errs = errs.slice(0, 5);
await p.screenshot({ path: "/downloads/dimedit-served.png" });
console.log(JSON.stringify(out, null, 1));
await b.close();
