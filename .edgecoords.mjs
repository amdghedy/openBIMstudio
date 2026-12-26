import { chromium } from "playwright";
const url = process.argv[2], file = process.argv[3];
const T = () => new Date().toISOString().slice(11,19);
const log = (...a) => console.log(T()+" "+a.map(x=>typeof x==="string"?x:JSON.stringify(x)).join(" "));
const b = await chromium.launch({ args: ["--use-gl=swiftshader"] });
const ctx = await b.newContext({ viewport: { width: 1200, height: 800 } });
const p = await ctx.newPage();
await p.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
await p.waitForFunction(() => document.documentElement.getAttribute("data-obs-home") === "ready", null, { timeout: 60000 });
await p.locator("#obs-hero-2d").click({ timeout: 30000 });
await p.waitForFunction(() => !!window.__OBS_CTX__?.features?.cadRun, null, { timeout: 30000 });
await p.waitForTimeout(500);
const hist = () => p.evaluate(() => [...document.querySelectorAll("[data-r=cmdhist]")].map(e=>e.innerText||"").join("\n")).catch(()=>"");
await p.locator('input[type=file][accept*=".sv$"]').first().setInputFiles(file);
for (let i=0;i<120;i++){ await p.waitForTimeout(600); if (/Loaded:/.test(await hist())) break; }
const tabs = p.locator("[data-r=tabs]");
await tabs.getByText("Model", { exact: true }).last().click({ timeout: 10000 });
await p.waitForTimeout(2500);
const box = await p.locator("canvas").first().boundingBox();
log("CANVAS", JSON.stringify(box));
const readout = () => p.evaluate(() => {
  const re = /^-?\d+\.\d{4},\s*-?\d+\.\d{4}/;
  const out = [];
  for (const e of document.querySelectorAll("body *")) {
    if (e.children.length) continue;
    const s = (e.textContent||"").trim();
    if (!re.test(s)) continue;
    const r = e.getBoundingClientRect();
    if (r.width>0 && r.height>0 && r.top>=0 && r.bottom<=innerHeight) out.push({s, x:Math.round(r.x), y:Math.round(r.y)});
  }
  return out;
});
const at = async (x, y) => {
  await p.mouse.move(x, y); await p.waitForTimeout(450);
  await p.mouse.move(x+1, y); await p.waitForTimeout(350);
  return (await readout()).map(o=>o.s).join(" | ");
};
const midY = box.y + box.height*0.55;
for (const x of [box.x+4, box.x+box.width*0.25, box.x+box.width*0.5, box.x+box.width*0.75, box.x+box.width-4]) {
  log("X", Math.round(x), await at(x, midY));
}
const midX = box.x + box.width*0.5;
for (const y of [box.y+4, box.y+box.height-4]) {
  log("Y", Math.round(y), await at(midX, y));
}
await b.close();
