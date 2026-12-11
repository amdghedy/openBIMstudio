// #497 live check: the Floor Plan Opening tool's type-defaults panel must show
// the size the tool will actually place (0.9 x 2.1), editing Width there must
// change the placed opening, and the placed opening must carry that width.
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

// rows of the plan properties panel: [label, input value]
const panelRows = () => page.evaluate(() => {
  const hdr = [...document.querySelectorAll('div')].find((d) => d.children.length === 0 && /type defaults/i.test(d.textContent || ''));
  if (!hdr) return null;
  let box = hdr.parentElement;
  for (let i = 0; i < 3 && box?.parentElement; i++) box = box.parentElement;
  const rows = [...(box?.querySelectorAll('label') ?? [])].map((l) => {
    const inp = l.querySelector('input');
    return inp ? [((l.querySelector('span')?.textContent) || '').trim(), inp.value] : null;
  }).filter(Boolean);
  return { header: hdr.textContent.trim(), rows, text: (box?.innerText || '').slice(0, 600) };
});

const setPanelField = (label, value) => page.evaluate(([lab, val]) => {
  const hdr = [...document.querySelectorAll('div')].find((d) => d.children.length === 0 && /type defaults/i.test(d.textContent || ''));
  if (!hdr) return { ok: false, why: 'no panel' };
  let box = hdr.parentElement;
  for (let i = 0; i < 3 && box?.parentElement; i++) box = box.parentElement;
  const target = [...(box?.querySelectorAll('label') ?? [])].find((l) => ((l.querySelector('span')?.textContent) || '').trim() === lab);
  const inp = target?.querySelector('input');
  if (!inp) return { ok: false, why: `no field ${lab}` };
  inp.focus();
  inp.value = val;
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  inp.dispatchEvent(new Event('change', { bubbles: true }));
  inp.blur();
  return { ok: true, value: inp.value };
}, [label, value]);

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
  if (await inp.count()) { await inp.fill('opening size probe'); await page.keyboard.press('Enter'); }
  await page.waitForTimeout(3500);

  r.wallId = await page.evaluate(() => (window).__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [30, 0], height: 3, thickness: 0.2 }));
  await page.waitForTimeout(1200);
  await page.evaluate(() => (window).__OBS_CTX__.features.planView.toggle());
  await page.waitForTimeout(3500);

  // Architecture tab -> exactly "Opening"
  r.clicked = await page.evaluate(() => {
    const tab = document.querySelector('[data-tab="architecture"]');
    if (tab) tab.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const btns = [...document.querySelectorAll('button')].filter((x) => /^Opening$/i.test((x.textContent || '').trim()));
    if (!btns.length) return { found: false };
    btns[0].click();
    return { found: true };
  });
  await page.waitForTimeout(1800);
  r.panelSeeded = await panelRows();

  // edit Width in the panel
  r.widthEdit = await setPanelField('Width', '1.5');
  await page.waitForTimeout(800);
  r.panelAfterEdit = await panelRows();

  // pixel for world (15, 0) by inverting clientToWorld
  const mapping = await page.evaluate(() => {
    const pv = (window).__OBS_CTX__.features.planView;
    const a = pv.clientToWorld(400, 300), c = pv.clientToWorld(800, 600);
    return a && c ? { a, c } : null;
  });
  let target = null;
  if (mapping) {
    const { a, c } = mapping;
    const ax = a.x ?? a.worldX, az = a.z ?? a.worldZ, cx0 = c.x ?? c.worldX, cz = c.z ?? c.worldZ;
    if ([ax, az, cx0, cz].every(Number.isFinite) && Math.abs(cx0 - ax) > 1e-6 && Math.abs(cz - az) > 1e-6) {
      target = { x: Math.round(400 + ((15 - ax) * 400) / (cx0 - ax)), y: Math.round(300 + ((0 - az) * 300) / (cz - az)) };
    }
  }
  r.target = target;
  if (target) {
    r.worldAtTarget = await page.evaluate(([x, y]) => (window).__OBS_CTX__.features.planView.clientToWorld(x, y), [target.x, target.y]);
    await page.mouse.click(target.x, target.y);
    await page.waitForTimeout(3000);
  }
  r.elements = await page.evaluate(() => ((window).__OBS_CTX__?.features?.authoring?.getElements?.() ?? [])
    .map((e) => ({ type: e.type, hostId: e.hostId ?? null, width: e.params?.width, height: e.params?.height, off: e.params?.offsetAlongHost })));
  r.footer = await page.evaluate(() => (document.body.innerText.match(/\d+ authored[^\n]*/) || [null])[0]);
  r.toasts = await page.evaluate(() => (window).__PROBE_TOASTS__.slice(-8));
  await page.screenshot({ path: '/downloads/opening-size-after.png', timeout: 20000 }).catch(() => {});
} catch (e) { r.error = String(e); }
finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
