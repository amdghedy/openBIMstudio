/** Save-from-Model proof, one phase per process (the 52 MB drawing is too big to reopen in the
 *  same page on a 2 GB box).
 *    node .sfm.mjs <url> save <in.dxf> <out.dxf> <tag>   -> open, click Model, QSAVE
 *    node .sfm.mjs <url> reopen <file.dxf> <tag>          -> open, report the tab it lands on
 */
import { chromium } from "playwright";
import fs from "node:fs";
const [url, phase, a, b, c] = process.argv.slice(2);
const T = () => new Date().toISOString().slice(11, 19);
const log = (...x) => console.log(`${T()} ` + x.map((v) => (typeof v === "string" ? v : JSON.stringify(v))).join(" "));
const br = await chromium.launch({ args: ["--use-gl=swiftshader"] });
const ctx = await br.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true });
const p = await ctx.newPage();
p.on("pageerror", (e) => log("PAGEERROR", String(e).slice(0, 160)));
await p.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
await p.waitForFunction(() => document.documentElement.getAttribute("data-obs-home") === "ready", null, { timeout: 60000 });
await p.locator("#obs-hero-2d").click({ timeout: 30000 });
await p.waitForFunction(() => !!window.__OBS_CTX__?.features?.cadRun, null, { timeout: 30000 });
await p.waitForTimeout(500);
const hist = () => p.evaluate(() => [...document.querySelectorAll("[data-r=cmdhist]")].map((e) => e.innerText || "").join("\n")).catch(() => "");
const tabsState = () => p.evaluate(() => [...document.querySelectorAll("[data-r=tabs] *")].map((e) => ({ t: (e.innerText || "").trim(), cls: String(e.className || "").slice(0, 12) })).filter((o) => o.t));
const picker = p.locator('input[type=file][accept*=".sv$"]').first();
const open = async (f, label) => {
  await picker.setInputFiles(f);
  for (let i = 0; i < 150; i++) { await p.waitForTimeout(700); if (/Loaded:/.test(await hist())) break; }
  log(label, JSON.stringify(((await hist()).split("\n").filter((l) => /Loaded:/.test(l)).slice(-1)[0] || "").slice(0, 150)));
};
if (phase === "save") {
  await open(a, "LOADED");
  log("TABS as-opened", JSON.stringify(await tabsState()));
  await p.locator("[data-r=tabs]").getByText("Model", { exact: true }).last().click({ timeout: 10000 }).catch((e) => log("MODEL CLICK FAILED", String(e).slice(0, 120)));
  await p.waitForTimeout(2000);
  log("TABS on Model", JSON.stringify(await tabsState()));
  await p.screenshot({ path: `/downloads/sfm-${c}-1-model.png` }).catch(() => {});
  const cmd = p.locator("[data-r=cmd]:visible").first();
  const dl = p.waitForEvent("download", { timeout: 90000 }).then((d) => d).catch(() => null);
  await cmd.fill("QSAVE"); await cmd.press("Enter");
  const d = await dl;
  if (d) { await d.saveAs(b).catch((e) => log("saveAs failed", String(e).slice(0, 100))); log("DOWNLOAD", d.suggestedFilename(), fs.existsSync(b) ? fs.statSync(b).size + " bytes" : "missing"); }
  else log("NO DOWNLOAD");
  log("SAVE LINES", JSON.stringify((await hist()).split("\n").filter((l) => /Saved|saved|WARNING/i.test(l)).slice(-3)));
} else {
  await open(a, "LOADED");
  log("TABS reopened", JSON.stringify(await tabsState()));
  await p.screenshot({ path: `/downloads/sfm-${b}-2-reopened.png` }).catch(() => {});
}
await br.close();
