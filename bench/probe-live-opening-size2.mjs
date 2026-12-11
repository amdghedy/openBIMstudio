// #497 live check (panel-aware): the Floor Plan Opening tool's type-defaults
// panel must show 0.9 / 2.1, editing Width there must change the placed
// opening's width, and the placed opening must carry that width.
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

const PANEL = `(() => {
  const span = [...document.querySelectorAll('span')].filter((s) => s.children.length === 0 && /type defaults/i.test(s.textContent || '')).pop();
  if (!span) return null;
  let box = span.parentElement;
  for (let i = 0; i < 6 && box && box.querySelectorAll('input').length < 2; i++) box = box.parentElement;
  return box;
})()`;

const panelRows = () => page.evaluate(`(() => {
  const box = ${PANEL};
  if (!box) return null;
  return { header: (box.innerText || '').split('\\n')[0],
    rows: [...box.querySelectorAll('input')].map((i) => ({ row: (i.parentElement?.parentElement?.innerText || '').replace(/\\n/g, ' ').trim().slice(0, 40), value: i.value })) };
})()`);

const setField = (rowStart, value) => page.evaluate(([rs, val]) => {
  const span = [...document.querySelectorAll('span')].filter((s) => s.children.length === 0 && /type defaults/i.test(s.textContent || '')).pop();
  if (!span) return { ok: false, why: 'no panel' };
  let box = span.parentElement;
  for (let i = 0; i < 6 && box && box.querySelectorAll('input').length < 2; i++) box = box.parentElement;
  const inp = [...box.querySelectorAll('input')].find((i) => (i.parentElement?.parentElement?.innerText || '').trim().startsWith(rs));
  if (!inp) return { ok: false, why: `no field ${rs}` };
  inp.focus();
  inp.value = val;
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  inp.dispatchEvent(new Event('change', { bubbles: true }));
  inp.blur();
  return { ok: true, value: inp.value };
}, [rowStart, value]);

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
  await page.evaluate(() => (window).__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [30, 0], height: 3, thickness: 0.2 }));
  await page.waitForTimeout(1200);
  await page.evaluate(() => (window).__OBS_CTX__.features.planView.toggle());
  await page.waitForTimeout(3500);
  await page.evaluate(() => {
    const tab = document.querySelector('[data-tab="architecture"]');
    if (tab) tab.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const btn = [...document.querySelectorAll('button')].find((x) => /^Opening$/i.test((x.textContent || '').trim()));
    if (btn) btn.click();
  });
  await page.waitForTimeout(1800);
  r.panelSeeded = await panelRows();
  r.widthEdit = await setField('Width', '1.5');
  await page.waitForTimeout(900);
  r.panelAfterEdit = await panelRows();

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
    await page.mouse.click(target.x, target.y);
    await page.waitForTimeout(3000);
  }
  r.elements = await page.evaluate(() => ((window).__OBS_CTX__?.features?.authoring?.getElements?.() ?? [])
    .map((e) => ({ type: e.type, hostId: e.hostId ?? null, width: e.params?.width, height: e.params?.height, off: e.params?.offsetAlongHost })));
  r.toasts = await page.evaluate(() => (window).__PROBE_TOASTS__.slice(-8));
  await page.screenshot({ path: '/downloads/opening-size-after.png', timeout: 20000 }).catch(() => {});
} catch (e) { r.error = String(e); }
finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
