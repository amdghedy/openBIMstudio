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
const type = async (line) => { await cmd.fill(line); await cmd.press("Enter"); await p.waitForTimeout(320); };
const run = (line) => p.evaluate((l) => window.__OBS_CTX__.features.cadRun(l), line);

// screen <-> world from the status-bar readout
const canvasBox = async () => {
  const box = await p.evaluate(() => {
    const all = [...document.querySelectorAll("canvas")];
    const c = all.sort((a, b) => b.width * b.height - a.width * a.height)[0];
    const r = c.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });
  return box;
};
const readCoords = async () => {
  const t = await p.locator("[data-s=coords]").first().innerText();
  const [x, y] = t.split(",").slice(0, 2).map((s) => parseFloat(s));
  return { x, y };
};
const box = await canvasBox();
const calibrate = async () => {
  const midY = box.y + box.height / 2, midX = box.x + box.width / 2;
  await p.mouse.move(box.x + box.width * 0.25, midY); await p.waitForTimeout(150); const w1 = await readCoords();
  await p.mouse.move(box.x + box.width * 0.75, midY); await p.waitForTimeout(150); const w2 = await readCoords();
  await p.mouse.move(midX, box.y + box.height * 0.25); await p.waitForTimeout(150); const w3 = await readCoords();
  await p.mouse.move(midX, box.y + box.height * 0.75); await p.waitForTimeout(150); const w4 = await readCoords();
  const px1 = box.x + box.width * 0.25, px2 = box.x + box.width * 0.75;
  const py1 = box.y + box.height * 0.25, py2 = box.y + box.height * 0.75;
  const sx = (w2.x - w1.x) / (px2 - px1), sy = (w4.y - w3.y) / (py2 - py1);
  return { sx, ox: w1.x - sx * px1, sy, oy: w3.y - sy * py1 };
};
const map = await calibrate();
const clickWorld = async (wx, wy) => {
  await p.mouse.click((wx - map.ox) / map.sx, (wy - map.oy) / map.sy);
  await p.waitForTimeout(320);
};
const objects = async () => {
  const t = await p.locator("[data-r=props]").innerText().catch(() => "");
  const m = /Objects\s*\n?\s*(\d+)/.exec(t);
  return m ? Number(m[1]) : null;
};

const out = { steps: [] };
const check = (name, re) => async () => {
  const h = await hist();
  out.steps.push({ name, ok: re.test(h) });
};
// SETVAR
await type("SETVAR");
let h = await hist();
out.setvarList = { count: /SETVAR: (\d+) system variables/.exec(h)?.[1], hasClayer: /CLAYER = "0"/.test(h), hasOsmode: /OSMODE = \d+/.test(h) };
await type("SETVAR CLAYER");
await check("SETVAR CLAYER reads", /CLAYER = "0"/)();
await type("SETVAR CLAYER NOPE");
await check("unknown layer refused", /SETVAR CLAYER: there is no layer "NOPE"/)();
await type("SETVAR OSMODE 39");
await type("SETVAR OSMODE");
await check("OSMODE round-trips 39", /SETVAR: OSMODE = 39/)();
await type("SETVAR OSMODE 1024");
await check("unused bits reported", /1024 mean nothing|1024 means nothing/)();
await type("SETVAR OSMODE 0");

// draw the geometry first, then fit and recalibrate before any object pick
await type("CIRCLE");
await type("200,0");
await type("30");
await type("RECTANG");
await type("0,0");
await type("100,50");
await type("LINE");
await type("0,100");
await type("100,100");
await p.keyboard.press("Escape");
await type("LINE");
await type("0,120");
await type("100,140");
await p.keyboard.press("Escape");
await type("ZOOM E");
await p.waitForTimeout(1200);
const map2 = await calibrate();
const clickWorld2 = async (wx, wy) => {
  await p.mouse.click((wx - map2.ox) / map2.sx, (wy - map2.oy) / map2.sy);
  await p.waitForTimeout(320);
};
out.entitiesDrawn = await objects();

// MEASUREGEOM Distance
await type("MEASUREGEOM D");
await type("0,0");
await type("100,0");
await check("Distance = 100", /Distance = 100(\.00)?/)();

// MEASUREGEOM Radius on the circle
await type("MEASUREGEOM R");
await clickWorld2(230, 0);
await check("Radius 30 / Diameter 60", /Radius = 30(\.00)?.*Diameter = 60(\.00)?/)();

// MEASUREGEOM Area > Object on the rectangle
await type("MEASUREGEOM AR O");
await clickWorld2(50, 0);
await check("Area 5000 / Perimeter 300", /Area = 5000(\.00)?.*Perimeter = 300(\.00)?/)();

// MEASUREGEOM Angle > Line on the two lines
await type("MEASUREGEOM A LINE");
await clickWorld2(50, 100);
await clickWorld2(50, 130);
await check("angle between the two lines", /Angle = \d+\.\d\d°/)();

// extrude the rectangle and measure its volume
await p.keyboard.press("Escape");
await clickWorld2(50, 0);
const before = await objects();
await type("EXTRUDE 20");
await type("MEASUREGEOM V");
await clickWorld2(50, 0);
await check("Volume = 100000", /Volume = 100000(\.000)?/);
const after = await objects();
out.entityCount = { before, after };

// nothing a measurement touched
await p.keyboard.press("Escape");
await type("QSELECT ALL");
const all = await hist();
out.selected = /(\d+) object\(s\) selected/.exec(all.split("QSELECT ALL").pop() || "")?.[1];
out.tail = (await hist()).split("\n").filter(Boolean).slice(-16);
out.errs = errs.slice(0, 5);
await p.screenshot({ path: "/downloads/measuregeom-served-3.png" });
console.log(JSON.stringify(out, null, 1));
await b.close();
