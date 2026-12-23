import { chromium } from "playwright";
const [url, tag] = process.argv.slice(2);
const T = () => new Date().toISOString().slice(11, 19);
const log = (...a) => console.log(`${T()} ` + a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
const b = await chromium.launch({ args: ["--use-gl=swiftshader"] });
const ctx = await b.newContext({ viewport: { width: 1200, height: 800 } });
const p = await ctx.newPage();
p.on("pageerror", (e) => log("PAGEERROR", String(e).slice(0, 160)));
await p.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
await p.waitForFunction(() => document.documentElement.getAttribute("data-obs-home") === "ready", null, { timeout: 60000 });
await p.locator("#obs-hero-3d").click({ timeout: 30000 });
await p.waitForTimeout(3000);
// his path into the wall tool: Architecture tab, Wall button, three picks, Enter
await p.getByRole("button", { name: "Architecture", exact: true }).first().click({ timeout: 15000 });
await p.waitForTimeout(700);
await p.getByRole("button", { name: /^Wall$/ }).first().click({ timeout: 8000 });
await p.waitForTimeout(700);
const box = await p.locator("canvas").first().boundingBox();
const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
for (const [x, y] of [[cx - 60, cy + 30], [cx + 60, cy + 30], [cx + 60, cy - 90]]) { await p.mouse.click(x, y); await p.waitForTimeout(500); }
await p.keyboard.press("Enter"); await p.waitForTimeout(1000);
await p.keyboard.press("Escape"); await p.waitForTimeout(700);
// the plan view of the same model
await p.locator("text=2D DOCS").first().click({ timeout: 8000 });
await p.waitForTimeout(3000);
const stat = async () => (await p.evaluate(() => document.body.innerText || "")).split("\n").map((s) => s.trim()).filter((l) => /authored|zoom \d+%/.test(l)).join(" | ");
log("plan", await stat());
// zoom window through the command line, around the corner
await p.locator("input").last().click({ timeout: 5000 }).catch(() => log("no cmd input"));
await p.keyboard.type("Z"); await p.keyboard.press("Enter"); await p.waitForTimeout(900);
log("after Z", JSON.stringify((await p.evaluate(() => document.body.innerText || "")).split("\n").map((s) => s.trim()).filter((l) => /command|zoom|window|corner|first|second/i.test(l)).slice(-5)));
const corner = [840, 480];
await p.mouse.click(corner[0] - 40, corner[1] - 40); await p.waitForTimeout(700);
await p.mouse.click(corner[0] + 40, corner[1] + 40); await p.waitForTimeout(700);
await p.keyboard.press("Enter"); await p.waitForTimeout(1500);
log("after window", await stat());
await p.mouse.move(cx + 320, cy - 250);
await p.waitForTimeout(700);
await p.screenshot({ path: `/downloads/jp4-${tag}-corner.png` });
// select the horizontal wall and look for the Join control in Properties
await p.mouse.click(700, 560); await p.waitForTimeout(1200);
const sel = p.locator("[data-s=wallJoinStatusElement]").first();
const n = await sel.count().catch(() => 0);
log("join field count", n);
if (n) {
  log("current", await sel.inputValue().catch(() => "?"));
  for (const v of ["allow", "disallow", "butt", "chamfer", "extended"]) {
    await sel.selectOption(v, { timeout: 5000 }).catch((e) => log("select failed", v, String(e).slice(0, 70)));
    await p.waitForTimeout(1300);
    log("now", v, await sel.inputValue().catch(() => "?"));
    await p.screenshot({ path: `/downloads/jp4-${tag}-${v}.png` });
  }
} else {
  log("NO-JOIN-FIELD", JSON.stringify((await p.evaluate(() => document.body.innerText || "")).split("\n").map((s) => s.trim()).filter((l) => /join|wall \d/i.test(l)).slice(0, 6)));
  await p.screenshot({ path: `/downloads/jp4-${tag}-nojoin.png` });
}
await b.close();
