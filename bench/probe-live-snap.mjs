/* Live snapping cost in the deployed CAD editor.
 *
 * Opens the Drawing Editor, imports a generated drawing (20,000 lines plus long walls
 * and big polylines so every index level is in play), turns object snap on, starts LINE,
 * picks a first point and then times a burst of pointermove events. Each move runs the
 * editor's real handler, which is where findSnap lives, so the number is what a user's
 * crosshair pays per move while drawing.
 *
 * Usage: BASE=https://openbimstudio.amdghedy.workers.dev/ node bench/probe-live-snap.mjs
 */
import { chromium } from "@playwright/test";

const BASE = process.env.BASE || "https://openbimstudio.amdghedy.workers.dev/";
const MOVES = Number(process.env.MOVES || 200);

const D = (...a) => a.join("\n") + "\n";
function bigDxf(n) {
  const parts = [D(0, "SECTION", 2, "ENTITIES")];
  for (let i = 0; i < n; i++) {
    const gx = (i % 141) * 4.2, gy = Math.floor(i / 141) * 4.2;
    if (i % 10 === 0) parts.push(D(0, "LINE", 8, "W", 10, gx.toFixed(3), 20, gy.toFixed(3), 11, (gx + 40).toFixed(3), 21, (gy + 3).toFixed(3)));
    else if (i % 10 === 5) {
      // a 12-gon "block outline": closed polyline
      const pts = Array.from({ length: 12 }, (_, k) => [(gx + Math.cos((k / 12) * Math.PI * 2) * 6).toFixed(3), (gy + Math.sin((k / 12) * Math.PI * 2) * 6).toFixed(3)]);
      parts.push(D(0, "LWPOLYLINE", 8, "P", 90, 12, 70, 1, ...pts.flatMap(([x, y]) => [10, x, 20, y])));
    } else parts.push(D(0, "LINE", 8, "0", 10, gx.toFixed(3), 20, gy.toFixed(3), 11, (gx + 3.8).toFixed(3), 21, (gy + 2.2).toFixed(3)));
  }
  parts.push(D(0, "ENDSEC", 0, "EOF"));
  return parts.join("");
}

const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--disable-dev-shm-usage"] });
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const errs = [];
  page.on("pageerror", (e) => errs.push(String(e && e.message || e)));
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.locator("#obs-hero-3d").click({ timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__, null, { timeout: 60000 });
  // command palette -> Drawing Editor
  const palette = page.locator("#obs-command-palette");
  const input = palette.locator("input");
  for (let i = 0; i < 8; i++) {
    if (!(await palette.isVisible())) await page.keyboard.press("Control+p");
    await page.waitForTimeout(300);
    if (await palette.isVisible()) break;
  }
  await input.fill("");
  await input.pressSequentially("Drawing Editor");
  await page.keyboard.press("Enter");
  await page.locator("[data-r=cv]").first().waitFor({ state: "visible", timeout: 60000 });
  const cmd = page.locator("[data-r=cmd]").first();
  const run = async (c) => { await cmd.fill(c); await cmd.press("Enter"); };

  const dxf = bigDxf(20000);
  await page.locator("[data-r=importfile]").first().setInputFiles({ name: "big.dxf", mimeType: "text/plain", buffer: Buffer.from(dxf) });
  await page.waitForTimeout(1500);
  await run("CENSUS");
  const hist = await page.locator("[data-r=cmdhist]").first().innerText();
  const census = (hist.split("\n").filter((l) => l.includes("CENSUS:"))).pop() || "";
  await run("ZOOM E");
  await page.waitForTimeout(800);

  const snapBtn = page.locator("[data-s=snap]").first();
  const setSnap = async (on) => {
    const active = await snapBtn.evaluate((el) => el.classList.contains("active"));
    if (active !== on) await snapBtn.click();
  };
  const box = await page.locator("[data-r=cv]").first().boundingBox();
  const burst = () => page.evaluate(({ box, MOVES }) => {
    const cv = document.querySelector("[data-r=cv]");
    const out = [];
    for (let i = 0; i < MOVES; i++) {
      const x = box.x + 60 + ((i * 37) % Math.max(1, box.width - 120));
      const y = box.y + 60 + ((i * 61) % Math.max(1, box.height - 120));
      const ev = new PointerEvent("pointermove", { clientX: x, clientY: y, bubbles: true, cancelable: true, pointerId: 1, isPrimary: true, pointerType: "mouse", buttons: 0 });
      const t0 = performance.now();
      cv.dispatchEvent(ev);
      out.push(performance.now() - t0);
    }
    return out;
  }, { box, MOVES });
  const stat = (t) => { const s = t.slice().sort((a, b) => a - b); const q = (p) => +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(3); return { p50: q(0.5), p95: q(0.95), mean: +(t.reduce((a, b) => a + b, 0) / t.length).toFixed(3) }; };

  // Idle hover, object snap OFF: repaint + hover only.
  await setSnap(false);
  const idle = stat(await burst());

  // Drawing a LINE with object snap ON: the same moves, plus the snap pass with an anchor.
  await setSnap(true);
  await run("LINE");
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.waitForTimeout(300);
  const drawing = stat(await burst());
  await page.keyboard.press("Escape");
  console.log(JSON.stringify({
    base: BASE, census, moves: MOVES,
    idleHover: idle, drawingWithSnap: drawing,
    snapCostPerMoveP50: +(drawing.p50 - idle.p50).toFixed(3),
    snapCostPerMoveMean: +(drawing.mean - idle.mean).toFixed(3),
    errs: errs.slice(0, 3),
  }));
} finally { await browser.close(); }
