import { chromium } from "playwright";

const url = process.argv[2];
const b = await chromium.launch({ args: ["--use-gl=swiftshader"] });
const p = await b.newPage({ viewport: { width: 1500, height: 950 } });
const errs = [];
p.on("pageerror", (e) => errs.push(String(e).slice(0, 180)));
await p.goto(url, { waitUntil: "domcontentloaded", timeout: 120000 });
await p.waitForFunction(() => document.documentElement.getAttribute("data-obs-home") === "ready", null, { timeout: 120000 });
await p.locator("#obs-hero-3d").click({ timeout: 60000 });
await p.waitForFunction(() => !!window.__OBS_CTX__, null, { timeout: 60000 });
const palette = p.locator("#obs-command-palette"), pinput = palette.locator("input");
for (let i = 0; i < 8; i++) {
  if (!(await palette.isVisible())) await p.keyboard.press("Control+p");
  await p.waitForTimeout(400);
  if (await palette.isVisible()) { await pinput.fill(""); await pinput.pressSequentially("Drawing Editor"); break; }
}
await p.waitForTimeout(900);
await p.keyboard.press("Enter");
await p.waitForTimeout(6000);
const cmd = p.locator("[data-r=cmd]:visible").first();
await cmd.waitFor({ state: "visible", timeout: 60000 });
const hist = () => p.locator("[data-r=cmdhist]").first().innerText().catch(() => "");
const type = async (line) => { await cmd.fill(line); await cmd.press("Enter"); await p.waitForTimeout(330); };

// The dimension the sweep used: 0,0 to 200,0, dimension line at y -30.
await type("DIMLINEAR");
await type("0,0");
await type("200,0");
await type("100,-30");
await type("QSELECT ALL");

// Read the dimension's TEXT entity straight out of the exported DXF: position,
// rotation and alignment are what the served build actually holds.
const dimText = () => p.evaluate(() => {
  const f = window.__OBS_CTX__.features;
  if (typeof f.cadDxfText !== "function") return { error: "no cadDxfText" };
  const r = f.cadDxfText();
  const t = typeof r === "string" ? r : (r && (r.text || r.dxf)) || "";
  const lines = t.split(/\r?\n/).map((s) => s.trim());
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] !== "TEXT") continue;
    const g = {};
    for (let j = i + 1; j < Math.min(i + 80, lines.length) && lines[j] !== "0"; j += 2) {
      const code = lines[j];
      if (!/^\d+$/.test(code)) break;
      (g[code] ||= []).push(lines[j + 1]);
    }
    out.push({ value: (g[1] || [""])[0], x: Number((g[10] || ["NaN"])[0]), y: Number((g[20] || ["NaN"])[0]), rot: Number((g[50] || ["0"])[0]), h: Number((g[40] || ["0"])[0]), align: (g[72] || ["0"])[0] });
  }
  return out;
});


// fit the view and keep a screen<->world map so the proof frame shows the text
const canvasBox = async () => p.evaluate(() => {
  const all = [...document.querySelectorAll("canvas")];
  const c = all.sort((a, b) => b.width * b.height - a.width * a.height)[0];
  const r = c.getBoundingClientRect();
  return { x: r.x, y: r.y, width: r.width, height: r.height };
});
const readCoords = async () => {
  const t = await p.locator("[data-s=coords]").first().innerText();
  const [x, y] = t.split(",").slice(0, 2).map((v) => parseFloat(v));
  return { x, y };
};
const box = await canvasBox();
const midY = box.y + box.height / 2, midX = box.x + box.width / 2;
await p.mouse.move(box.x + box.width * 0.25, midY); await p.waitForTimeout(150); const w1 = await readCoords();
await p.mouse.move(box.x + box.width * 0.75, midY); await p.waitForTimeout(150); const w2 = await readCoords();
await p.mouse.move(midX, box.y + box.height * 0.25); await p.waitForTimeout(150); const w3 = await readCoords();
await p.mouse.move(midX, box.y + box.height * 0.75); await p.waitForTimeout(150); const w4 = await readCoords();
const sx = (w2.x - w1.x) / (box.x + box.width * 0.75 - (box.x + box.width * 0.25));
const sy = (w4.y - w3.y) / (box.y + box.height * 0.75 - (box.y + box.height * 0.25));
const map = { sx, ox: w1.x - sx * (box.x + box.width * 0.25), sy, oy: w3.y - sy * (box.y + box.height * 0.25) };
const clickWorld = async (wx, wy) => { await p.mouse.click((wx - map.ox) / map.sx, (wy - map.oy) / map.sy); await p.waitForTimeout(300); };

const out = { steps: [] };
const snap = async (label) => {
  const texts = await dimText();
  out.steps.push({ label, texts });
};
await snap("home");
for (const [opt, label] of [["L", "left"], ["C", "centre"], ["R", "right"]]) {
  await type("QSELECT ALL");
  await type(`DIMTEDIT ${opt}`);
  await p.waitForTimeout(900);
  await snap(`DIMTEDIT ${opt}`);
  out.steps[out.steps.length - 1].log = /DIMTEDIT: text of 1 dimension\(s\)/.test(await hist());
}

// DIMEDIT R 30: the rotated text must clear the dimension line.
await type("QSELECT ALL");
await type("DIMEDIT R 30");
await p.waitForTimeout(900);
await snap("DIMEDIT R 30");
await type("ZOOM E");
await p.waitForTimeout(800);
await type("ZOOM W");
await clickWorld(140, -45);
await clickWorld(260, -18);
await p.waitForTimeout(900);
await p.screenshot({ path: "/downloads/dimtext-rotated-served.png" });

out.tail = (await hist()).split("\n").filter(Boolean).slice(-10);
out.errs = errs.slice(0, 4);
await p.screenshot({ path: "/downloads/dimtext-ends-served.png" });
console.log(JSON.stringify(out, null, 1));
await b.close();
