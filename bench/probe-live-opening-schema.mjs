// #495 live check: an opening element must expose editable properties (it used
// to say "No schema for opening"). Places an opening from the Floor Plan,
// selects it, reads the properties panel, edits Width, and checks the element.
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

const footer = () => page.evaluate(() => (document.body.innerText.match(/(\d+) authored[^\n]*/) || [null, null])[0]);

// client pixel for a world point, by inverting the plan's own clientToWorld
const pixelFor = (wx, wz) => page.evaluate(([x, z]) => {
  const pv = (window).__OBS_CTX__.features.planView;
  const a = pv.clientToWorld(400, 300);
  const b = pv.clientToWorld(800, 600);
  if (!a || !b) return null;
  const ax = a.x ?? a.worldX, az = a.z ?? a.worldZ, bx = b.x ?? b.worldX, bz = b.z ?? b.worldZ;
  if (![ax, az, bx, bz].every((v) => Number.isFinite(v))) return null;
  return { x: Math.round(400 + ((x - ax) * 400) / (bx - ax)), y: Math.round(300 + ((z - az) * 300) / (bz - az)) };
}, [wx, wz]);

// every labelled control in the plan properties panel
const panelFields = () => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('input, select')) {
    const row = el.closest('div');
    const label = (row?.parentElement?.textContent || row?.textContent || '').trim().slice(0, 60);
    out.push({ tag: el.tagName.toLowerCase(), type: el.type, value: el.value, label });
  }
  return out;
});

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
  if (await inp.count()) { await inp.fill('opening schema probe'); await page.keyboard.press('Enter'); }
  await page.waitForTimeout(3500);

  await page.evaluate(() => (window).__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [30, 0], height: 3, thickness: 0.2 }));
  await page.waitForTimeout(1200);

  await page.evaluate(() => (window).__OBS_CTX__.features.planView.toggle());
  await page.waitForTimeout(3500);

  // Architecture -> Opening (arms the 2D tool), then click the wall at mid-span
  await page.evaluate(() => {
    const tab = document.querySelector('[data-tab="architecture"]');
    if (tab) tab.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const btn = [...document.querySelectorAll('button')].find((x) => /^Opening$/i.test((x.textContent || '').trim()));
    if (btn) btn.click();
  });
  await page.waitForTimeout(1200);
  const p = await pixelFor(15, 0);
  r.clickTarget = p;
  if (p) { await page.mouse.click(p.x, p.y); await page.waitForTimeout(2500); }
  r.footerAfterPlace = await footer();

  // select the opening: Select tool, click the same point, then Tab-cycle the
  // candidates at that point until the panel shows the opening schema.
  await page.evaluate(() => (window).__OBS_CTX__.features.planView.setTool('select'));
  await page.waitForTimeout(600);
  if (p) { await page.mouse.click(p.x, p.y); await page.waitForTimeout(1500); }
  const readPanel = () => page.evaluate(() => {
    const t = document.body.innerText;
    return { openingUse: /Opening use/.test(t), noSchema: /No schema for opening/i.test(t) };
  });
  // With the Opening tool armed and nothing selected, the panel shows the
  // type defaults for the tool - the exact state that used to read
  // "No schema for opening".
  r.panel = await page.evaluate(() => {
    const t = document.body.innerText;
    const head = (t.match(/Opening[^\n]{0,40}\(type defaults\)/) || [null])[0];
    return {
      header: head,
      noSchema: /No schema for opening/i.test(t),
      labels: ["Width", "Height", "Sill height", "Offset along wall", "Opening use"].filter((l) => new RegExp(l, "i").test(t)),
      typeDefaults: (t.match(/[^\n]{0,60}\(type defaults\)/) || [null])[0],
      head: t.slice(0, 400),
    };
  });

  // Edit Width in the type-defaults panel, then place: the new opening must
  // come in at that width.
  r.edit = await page.evaluate(() => {
    const label = [...document.querySelectorAll('div')].find((d) => d.children.length === 0 && (d.textContent || '').trim() === 'Width');
    if (!label) return { found: false };
    const row = label.parentElement;
    const input = row ? row.querySelector('input') : null;
    if (!input) return { found: false, reason: 'no input in the Width row' };
    input.focus();
    input.value = '1.5';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    input.blur();
    return { found: true, now: input.value };
  });
  await page.waitForTimeout(1200);
  const p2 = await pixelFor(15, 0);
  if (p2) { await page.mouse.click(p2.x, p2.y); await page.waitForTimeout(2500); }
  r.footerAfterEdit = await footer();
  r.elements = await page.evaluate(() => ((window).__OBS_CTX__?.features?.authoring?.getElements?.() ?? [])
    .map((e) => ({ type: e.type, w: e.params?.width, h: e.params?.height, off: e.params?.offsetAlongHost, hostId: e.hostId ?? null })));
  r.footerAfterEdit = await footer();
  r.toasts = await page.evaluate(() => (window).__PROBE_TOASTS__.slice(-10));
  await page.screenshot({ path: '/downloads/opening-schema.png', timeout: 20000 }).catch(() => {});
} catch (e) {
  r.error = String(e);
} finally {
  console.log(JSON.stringify(r, null, 2));
  await b.close();
}
