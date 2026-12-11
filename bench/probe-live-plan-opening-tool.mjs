// #493 live check: with the Floor Plan open, Architecture -> Opening arms the
// 2D opening tool; clicking a wall in the plan authors a hosted opening there.
// Reads the authored element, the plan footer and the drawn hole.
import { chromium } from '@playwright/test';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 900 } });
const r = { base: BASE, toasts: [] };

await page.addInitScript(() => {
  (window).__PROBE_TOASTS__ = [];
  window.addEventListener('obs-toast', (e) => {
    try { (window).__PROBE_TOASTS__.push(String(e.detail?.message ?? e.detail ?? '')); } catch { /* */ }
  });
});

// plan SVG geometry: the wall's longest horizontal line, in page pixels
const wallPixel = () => page.evaluate(() => {
  const svgs = [...document.querySelectorAll('svg')];
  const svg = svgs.sort((a, b) => b.querySelectorAll('line').length - a.querySelectorAll('line').length)[0];
  if (!svg) return null;
  const rect = svg.getBoundingClientRect();
  const lines = [...svg.querySelectorAll('line')]
    .map((l) => ({ x1: +l.getAttribute('x1'), y1: +l.getAttribute('y1'), x2: +l.getAttribute('x2'), y2: +l.getAttribute('y2') }))
    .filter((l) => Number.isFinite(l.x1) && Math.abs(l.y1 - l.y2) < 0.75 && Math.abs(l.x2 - l.x1) > 2);
  if (!lines.length) return null;
  const longest = lines.sort((a, b) => Math.abs(b.x2 - b.x1) - Math.abs(a.x2 - a.x1))[0];
  return { x: rect.x + (longest.x1 + longest.x2) / 2, y: rect.y + longest.y1, span: Math.abs(longest.x2 - longest.x1) };
});

const footer = () => page.evaluate(() => (document.body.innerText.match(/(\d+) authored[^\n]*/) || [null, null])[0]);

try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.authoring, null, { timeout: 90000 });
  await page.waitForTimeout(2500);

  await page.evaluate(() => (window).__OBS_CTX__.features.commandPalette.open());
  await page.waitForTimeout(400);
  await page.keyboard.type('New project', { delay: 25 });
  await page.waitForTimeout(500);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(900);
  const inp = page.locator('.obs-form-modal input').first();
  if (await inp.count()) { await inp.fill('plan opening tool probe'); await page.keyboard.press('Enter'); }
  await page.waitForTimeout(3500);

  r.wallId = await page.evaluate(() => (window).__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [30, 0], height: 3, thickness: 0.2 }));
  await page.waitForTimeout(1200);

  // open the plan, largest sheet scale, zoom on the wall
  await page.evaluate(() => (window).__OBS_CTX__.features.planView.toggle());
  await page.waitForTimeout(3500);
  r.scale = await page.evaluate(() => {
    const sel = [...document.querySelectorAll('select')].find((s) => [...s.options].some((o) => /1\s*:\s*\d/.test(o.textContent || '')));
    if (!sel) return null;
    const opts = [...sel.options].filter((o) => /1\s*:\s*\d/.test(o.textContent || ''));
    opts.sort((a, b) => parseFloat((a.textContent || '').split(':')[1]) - parseFloat((b.textContent || '').split(':')[1]));
    if (!opts.length) return null;
    sel.value = opts[0].value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return opts[0].textContent.trim();
  });
  await page.waitForTimeout(2000);
  let wp = await wallPixel();
  if (wp) {
    await page.mouse.move(wp.x, wp.y);
    for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, -300); await page.waitForTimeout(200); }
    await page.waitForTimeout(1000);
  }
  wp = await wallPixel();
  r.wallPixel = wp;
  r.footerBefore = await footer();
  // Precise click target: the plan exposes clientToWorld, so invert it to get
  // the pixel for world (15, 0) — the wall midpoint — instead of guessing
  // from the drawn lines (at fit-all zoom one pixel is about a metre).
  r.mapping = await page.evaluate(() => {
    const pv = (window).__OBS_CTX__.features.planView;
    const a = pv.clientToWorld(400, 300);
    const b = pv.clientToWorld(800, 600);
    return a && b ? { a, b } : null;
  });
  if (r.mapping) {
    const { a, b } = r.mapping;
    const ax = a.x ?? a.worldX, az = a.z ?? a.worldZ;
    const bx = b.x ?? b.worldX, bz = b.z ?? b.worldZ;
    if ([ax, az, bx, bz].every((v) => Number.isFinite(v)) && Math.abs(bx - ax) > 1e-6 && Math.abs(bz - az) > 1e-6) {
      const cx = 400 + ((15 - ax) * 400) / (bx - ax);
      const cy = 300 + ((0 - az) * 300) / (bz - az);
      r.clickTarget = { cx: Math.round(cx), cy: Math.round(cy), worldAtTarget: await page.evaluate(([x, y]) => (window).__OBS_CTX__.features.planView.clientToWorld(x, y), [Math.round(cx), Math.round(cy)]) };
      wp = { x: Math.round(cx), y: Math.round(cy) };
    }
  }

  // real UI: Architecture tab -> "Opening" (exactly; not "Hosted Opening")
  r.clicked = await page.evaluate(() => {
    const tab = document.querySelector('[data-tab="architecture"]');
    if (tab) tab.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const btns = [...document.querySelectorAll('button')].filter((b) => /^Opening$/i.test((b.textContent || '').trim()));
    if (!btns.length) return { found: false, tab: !!tab };
    btns[0].click();
    return { found: true, tab: !!tab, title: btns[0].title };
  });
  await page.waitForTimeout(1500);
  r.dialogOpen = await page.evaluate(() => !!document.querySelector('.obs-form-modal'));
  r.toolHint = await page.evaluate(() => {
    const el = [...document.querySelectorAll('*')].find((e) => /click ON a wall/i.test(e.textContent || '') && e.children.length === 0);
    return el ? el.textContent.trim().slice(0, 120) : null;
  });
  r.toastAfterArm = (await page.evaluate(() => (window).__PROBE_TOASTS__.slice(-5)));

  // click the wall in the plan
  if (wp) {
    await page.mouse.click(wp.x, wp.y);
    await page.waitForTimeout(2500);
  }
  r.clickedAt = wp;
  r.elements = await page.evaluate(() => ((window).__OBS_CTX__?.features?.authoring?.getElements?.() ?? [])
    .map((e) => ({ type: e.type, hostId: e.hostId ?? null, w: e.params?.width, off: e.params?.offsetAlongHost })));
  r.footerAfter = await footer();
  r.toasts = await page.evaluate(() => (window).__PROBE_TOASTS__.slice(-10));
  await page.screenshot({ path: '/downloads/plan-opening-tool.png', timeout: 20000 }).catch(() => {});
} catch (e) {
  r.error = String(e);
} finally {
  console.log(JSON.stringify(r, null, 2));
  await b.close();
}
