/** The control case: a file that opens on a sheet, then the FIRST Model activation.
 *  Usage: node .firstmodel.mjs <url> <file.dxf> <tag> */
import { chromium } from "playwright";
const [url, file, tag] = process.argv.slice(2);
const T = () => new Date().toISOString().slice(11, 19);
const log = (...a) => console.log(`${T()} ` + a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
const b = await chromium.launch({ args: ["--use-gl=swiftshader"] });
const ctx = await b.newContext({ viewport: { width: 1200, height: 800 } });
const p = await ctx.newPage();
await p.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
await p.waitForFunction(() => document.documentElement.getAttribute("data-obs-home") === "ready", null, { timeout: 60000 });
await p.locator("#obs-hero-2d").click({ timeout: 30000 });
await p.waitForFunction(() => !!window.__OBS_CTX__?.features?.cadRun, null, { timeout: 30000 });
await p.waitForTimeout(500);
const hist = () => p.evaluate(() => [...document.querySelectorAll("[data-r=cmdhist]")].map((e) => e.innerText || "").join("\n")).catch(() => "");
const view = () => p.evaluate(() => {
  const t = document.body.innerText || "";
  const zoom = (t.match(/(\d+(?:\.\d+)?)\s*%/g) || []).slice(-1)[0] || "";
  const tabs = [...document.querySelectorAll("[data-r=tabs] *")].map((e) => ((String(e.className || "").includes("on") ? "*" : "") + (e.innerText || "").trim())).filter((s) => s !== "");
  return { zoom, tabs };
});
await p.locator('input[type=file][accept*=".sv$"]').first().setInputFiles(file);
for (let i = 0; i < 200; i++) { await p.waitForTimeout(300); if (/Loaded:/.test(await hist())) break; }
await p.waitForTimeout(1500);
log("as opened", JSON.stringify(await view()));
await p.screenshot({ path: `/downloads/firstmodel-${tag}-1-opened.png` }).catch(() => {});
await p.locator("[data-r=tabs]").getByText("Model", { exact: true }).last().click({ timeout: 10000 }).catch(() => log("Model click failed"));
await p.waitForTimeout(2500);
log("after FIRST Model", JSON.stringify(await view()));
await p.screenshot({ path: `/downloads/firstmodel-${tag}-2-model.png` }).catch(() => {});
await b.close();
