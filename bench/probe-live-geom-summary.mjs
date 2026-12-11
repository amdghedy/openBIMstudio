// Live check for the Parametric Families geometry summary (#504): [data-geom]
// states the family's parts in words, before and after a void is sketched.
import { chromium } from '@playwright/test';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 900 } });
const r = { base: BASE };
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.paramFamilyPanel, null, { timeout: 90000 });
  await page.waitForTimeout(2500);
  r.before = await page.evaluate(async () => {
    const panel = (window).__OBS_CTX__.features.paramFamilyPanel;
    panel.open();
    await new Promise((res) => setTimeout(res, 500));
    const sel = document.querySelector('select[data-family]');
    if (!sel) return { ok: false, why: 'no family select' };
    const opt = [...sel.options].find((o) => o.value);
    sel.value = opt.value; sel.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((res) => setTimeout(res, 500));
    return { ok: true, familyId: sel.value, geom: document.querySelector('[data-geom]')?.textContent ?? null };
  });
  r.after = await page.evaluate(async () => {
    const sel = document.querySelector('select[data-family]');
    const familyId = sel.value;
    const sketchBtn = [...document.querySelectorAll('[data-act]')].find((x) => x.getAttribute('data-act') === 'sketch');
    if (!sketchBtn) return { ok: false, why: 'no sketch button' };
    sketchBtn.click();
    await new Promise((res) => setTimeout(res, 900));
    const editor = document.querySelector('[data-sketch-editor]');
    if (!editor) return { ok: false, why: 'editor did not open' };
    const vbox = editor.querySelector('[data-void]');
    if (vbox && !vbox.checked) { vbox.checked = true; vbox.dispatchEvent(new Event('change', { bubbles: true })); }
    const rectBtn = [...editor.querySelectorAll('[data-tool]')].find((x) => x.getAttribute('data-tool') === 'rect');
    if (rectBtn) rectBtn.click();
    const svg = editor.querySelector('svg[data-svg]');
    const box = svg.getBoundingClientRect();
    const at = ([wx, wy]) => ({ x: box.x + box.width / 2 + wx * 80, y: box.y + box.height / 2 - wy * 80 });
    for (const p of [[-0.15, -0.15], [0.15, 0.15]]) {
      const s = at(p);
      svg.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: s.x, clientY: s.y }));
      svg.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: s.x, clientY: s.y }));
      await new Promise((res) => setTimeout(res, 250));
    }
    const apply = [...editor.querySelectorAll('button')].find((x) => x.getAttribute('data-apply') !== null);
    if (apply) apply.click();
    await new Promise((res) => setTimeout(res, 1500));
    return { ok: true, familyId, geom: document.querySelector('[data-geom]')?.textContent ?? null, parts: (window).__OBS_CTX__.features.family.get(familyId)?.geometry?.parts?.map((p) => p.kind) ?? null };
  });
  await page.screenshot({ path: '/downloads/geom-summary.png', timeout: 20000 }).catch(() => {});
} catch (e) { r.error = String(e); }
finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
