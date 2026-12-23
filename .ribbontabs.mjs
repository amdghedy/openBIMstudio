import { chromium } from "playwright";
const [url] = process.argv.slice(2);
const b = await chromium.launch({ args: ["--use-gl=swiftshader"] });
const ctx = await b.newContext({ viewport: { width: 1200, height: 800 } });
const p = await ctx.newPage();
await p.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
await p.waitForFunction(() => document.documentElement.getAttribute("data-obs-home") === "ready", null, { timeout: 60000 });
await p.locator("#obs-hero-2d").click({ timeout: 30000 });
await p.waitForTimeout(2500);
const info = await p.evaluate(() => {
  const tabs = [...document.querySelectorAll('[role=tab], [data-rtab], [data-tab]')].map((e) => ({ t: (e.innerText || '').trim().slice(0, 20), k: e.getAttribute('data-rtab') || e.getAttribute('data-tab') || '' }));
  const wallBtns = [...document.querySelectorAll('button, [role=button]')].filter((e) => /^(Wall|Architecture)$/i.test((e.innerText || '').trim())).map((e) => ({ t: (e.innerText || '').trim(), vis: e.offsetParent !== null, k: e.getAttribute('data-rb') || e.getAttribute('title') || '' }));
  return { tabs: tabs.slice(0, 30), wallBtns };
});
console.log(JSON.stringify(info, null, 1));
await b.close();
