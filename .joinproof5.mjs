import { chromium } from "playwright";
const [url, tag] = process.argv.slice(2);
const T = () => new Date().toISOString().slice(11, 19);
const log = (...a) => console.log(`${T()} ` + a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
const b = await chromium.launch({ args: ["--use-gl=swiftshader"] });
const ctx = await b.newContext({ viewport: { width: 1200, height: 800 } });
const p = await ctx.newPage();
p.on("pageerror", (e) => log("PAGEERROR", String(e).slice(0, 160)));
const body = async () => (await p.evaluate(() => document.body.innerText || "")).split("\n").map((s) => s.trim()).filter(Boolean);
await p.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
await p.waitForFunction(() => document.documentElement.getAttribute("data-obs-home") === "ready", null, { timeout: 60000 });
await p.locator("#obs-hero-3d").click({ timeout: 30000 });
await p.waitForTimeout(3000);
// 1. his path into the wall tool
await p.getByRole("button", { name: "Architecture", exact: true }).first().click({ timeout: 15000 });
await p.waitForTimeout(700);
await p.getByRole("button", { name: /^Wall$/ }).first().click({ timeout: 8000 });
await p.waitForTimeout(700);
const box = await p.locator("canvas").first().boundingBox();
const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
for (const [x, y] of [[cx - 60, cy + 30], [cx + 60, cy + 30], [cx + 60, cy - 90]]) { await p.mouse.click(x, y); await p.waitForTimeout(500); }
await p.keyboard.press("Enter"); await p.waitForTimeout(1000);
await p.keyboard.press("Escape"); await p.waitForTimeout(700);
// 2. the plan view of the same model
await p.locator("text=2D DOCS").first().click({ timeout: 8000 });
await p.waitForTimeout(3000);
log("plan", (await body()).filter((l) => /authored|zoom \d+%/.test(l)).join(" | "));
// 3. select the wall whose end makes the corner (the plan draws the L at an angle, so try the points on the leg)
let picked = null;
for (const [x, y] of [[740, 605], [760, 580], [720, 630], [780, 555], [700, 660], [800, 530]]) {
  await p.mouse.click(x, y); await p.waitForTimeout(900);
  const hit = (await body()).filter((l) => /^Wall \d+$/.test(l));
  log("pick", x, y, JSON.stringify(hit));
  if (hit.length) { picked = [x, y]; break; }
}
log("picked", JSON.stringify(picked));
log("sel", JSON.stringify((await body()).filter((l) => /Wall \d|selected|Join|Disjoin/i.test(l)).slice(0, 8)));
// 4. the Join control in Properties
const sel = p.locator("[data-s=wallJoinStatusElement]").first();
let n = await sel.count().catch(() => 0);
log("join field count (plan)", n);
if (!n) {
  // fall back to the 3D workspace palette, then come back for the frames
  await p.locator("text=3D MODEL").first().click({ timeout: 8000 }).catch(() => log("3d toggle failed"));
  await p.waitForTimeout(2500);
  await p.mouse.click(cx, cy + 30); await p.waitForTimeout(1300);
  log("sel3d", JSON.stringify((await body()).filter((l) => /Wall \d|selected|Join|Disjoin/i.test(l)).slice(0, 8)));
  n = await p.locator("[data-s=wallJoinStatusElement]").first().count().catch(() => 0);
  log("join field count (3d)", n);
}
if (!n) {
  log("NO-JOIN-FIELD", JSON.stringify((await body()).filter((l) => /join/i.test(l)).slice(0, 6)));
  await p.screenshot({ path: `/downloads/jp5-${tag}-nojoin.png` });
  await b.close();
  process.exit(0);
}
// 4b. make the selected wall thick enough that a half-thickness mitre is legible on screen
const widthSet = process.env.JP_WIDTH ? await p.evaluate(() => {
  const labels = [...document.querySelectorAll("*")].filter((e) => !e.children.length && /^Width \(m\)$/.test((e.textContent || "").trim()));
  const lab = labels[0]; let n = lab && lab.parentElement;
  for (let i = 0; i < 4 && n; i++, n = n.parentElement) {
    const inp = n.querySelector("input[type=number]");
    if (inp) {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
      setter.call(inp, "1.0");
      inp.dispatchEvent(new Event("input", { bubbles: true }));
      inp.dispatchEvent(new Event("change", { bubbles: true }));
      inp.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      return "set";
    }
  }
  return "no width input";
}) : "skipped";
log("width", widthSet);
await p.waitForTimeout(1500);
// 5. back to the plan and zoom onto the corner
await p.locator("text=2D DOCS").first().click({ timeout: 8000 }).catch(() => {});
await p.waitForTimeout(2500);
const corner = [840, 480];
await p.mouse.move(corner[0], corner[1]);
for (let i = 0; i < 11; i++) { await p.mouse.wheel(0, -120); await p.waitForTimeout(150); }
await p.waitForTimeout(1200);
await p.mouse.move(corner[0] + 260, corner[1] - 210);
await p.waitForTimeout(600);
log("zoom", (await body()).filter((l) => /zoom \d+%/.test(l)).join(" | "));
const clip = { x: 820, y: 300, width: 380, height: 340 };
await p.screenshot({ path: `/downloads/jp5-${tag}-base.png` });
await p.screenshot({ path: `/downloads/jp5-${tag}-base-clip.png`, clip });
const s2 = p.locator("[data-s=wallJoinStatusElement]").first();
for (const v of ["allow", "disallow", "butt", "chamfer", "extended"]) {
  await s2.selectOption(v, { timeout: 5000 }).catch((e) => log("select failed", v, String(e).slice(0, 70)));
  await p.waitForTimeout(1200);
  // the floor plan draws a snapshot of the model: regenerate it after the change
  await p.getByRole("button", { name: /Regenerate/i }).first().click({ timeout: 6000 }).catch(() => log("regen missing"));
  await p.waitForTimeout(1600);
  log("now", v, await s2.inputValue().catch(() => "?"));
  await p.screenshot({ path: `/downloads/jp5-${tag}-${v}.png` });
  await p.screenshot({ path: `/downloads/jp5-${tag}-${v}-clip.png`, clip });
}
// phase 2: a wall drawn into a Butt corner - which behaviour wins
if ((process.argv[4] || "") === "phase2") {
  await s2.selectOption("butt", { timeout: 5000 }).catch(() => log("butt select failed"));
  await p.waitForTimeout(1200);
  await p.mouse.click(897, 787); await p.waitForTimeout(600); log("3d toggle clicked");
  await p.waitForTimeout(2500);
  await p.getByRole("button", { name: "Architecture", exact: true }).first().click({ timeout: 15000 });
  await p.waitForTimeout(700);
  await p.getByRole("button", { name: /^Wall$/ }).first().click({ timeout: 8000 });
  await p.waitForTimeout(700);
  await p.mouse.click(cx + 60, cy + 30); await p.waitForTimeout(500);
  await p.mouse.click(cx + 160, cy + 30); await p.waitForTimeout(500);
  await p.keyboard.press("Enter"); await p.waitForTimeout(1000);
  await p.keyboard.press("Escape"); await p.waitForTimeout(700);
  await p.mouse.click(956, 787); await p.waitForTimeout(2500);
  await p.mouse.move(corner[0], corner[1]);
  for (let i = 0; i < 11; i++) { await p.mouse.wheel(0, -120); await p.waitForTimeout(150); }
  await p.waitForTimeout(1200);
  await p.mouse.move(corner[0] + 260, corner[1] - 210);
  await p.waitForTimeout(600);
  await p.screenshot({ path: `/downloads/jp5-${tag}-into-butt.png` });
  await p.screenshot({ path: `/downloads/jp5-${tag}-into-butt-clip.png`, clip });
  log("phase2 shot");
}
log("done");
await b.close();
