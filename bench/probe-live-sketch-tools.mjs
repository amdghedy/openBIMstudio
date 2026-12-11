// Live check for the family sketch tools:
//  - void (#502): the editor offers "Void (cuts the family)", and Apply writes a
//    void part into the family geometry beside its solids.
//  - arc (#503): the Tool row offers Arc, and a three-click sector Apply writes
//    an extrusion with an arc profile plus radius / start / end parameters.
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

const sketch = (tool, pts, { void: isVoid } = {}) => page.evaluate(async ([toolName, points, wantVoid]) => {
  const panel = (window).__OBS_CTX__.features.paramFamilyPanel;
  panel.open();
  await new Promise((res) => setTimeout(res, 500));
  const sel = document.querySelector('select[data-family]');
  if (!sel) return { ok: false, why: 'no family select' };
  const opt = [...sel.options].find((o) => o.value) ?? null;
  if (!opt) return { ok: false, why: 'no family to sketch into' };
  sel.value = opt.value;
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise((res) => setTimeout(res, 400));
  const familyId = sel.value;
  const before = (window).__OBS_CTX__.features.family.get(familyId);
  const sketchBtn = [...document.querySelectorAll('[data-act]')].find((x) => x.getAttribute('data-act') === 'sketch');
  if (!sketchBtn) return { ok: false, why: 'no sketch button' };
  sketchBtn.click();
  await new Promise((res) => setTimeout(res, 900));
  const editor = document.querySelector('[data-sketch-editor]');
  if (!editor) return { ok: false, why: 'editor did not open' };
  const hasVoidBox = !!editor.querySelector('[data-void]');
  const hasArcTool = !!editor.querySelector('[data-tool="arc"]');
  const toolBtn = [...editor.querySelectorAll('[data-tool]')].find((x) => x.getAttribute('data-tool') === toolName);
  if (!toolBtn) return { ok: false, why: `no tool ${toolName}`, hasVoidBox, hasArcTool };
  toolBtn.click();
  const vbox = editor.querySelector('[data-void]');
  if (!vbox) return { ok: false, why: 'void checkbox missing', hasVoidBox };
  if (vbox.checked !== !!wantVoid) {
    vbox.checked = !!wantVoid;
    vbox.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((res) => setTimeout(res, 200));
  }
  const svg = editor.querySelector('svg[data-svg]');
  const box2 = svg.getBoundingClientRect();
  const at = ([wx, wy]) => {
    // sketch world -> screen: origin at the svg centre, +Y up, scale from the grid default (80 px/m)
    const scale = 80;
    return { x: box2.x + box2.width / 2 + wx * scale, y: box2.y + box2.height / 2 - wy * scale };
  };
  for (const p of points) {
    const s = at(p);
    svg.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: s.x, clientY: s.y }));
    svg.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: s.x, clientY: s.y }));
    await new Promise((res) => setTimeout(res, 250));
  }
  const apply = [...editor.querySelectorAll('button')].find((x) => x.getAttribute('data-apply') !== null);
  if (!apply) return { ok: false, why: 'no apply button', hasVoidBox, hasArcTool };
  apply.click();
  await new Promise((res) => setTimeout(res, 1200));
  const after = (window).__OBS_CTX__.features.family.get(familyId);
  const parts = after?.geometry?.kind === 'composed' ? after.geometry.parts : (after?.geometry ? [after.geometry] : []);
  return {
    ok: true, familyId, familyName: after?.name, hasVoidBox, hasArcTool,
    beforeKind: before?.geometry?.kind,
    afterKind: after?.geometry?.kind,
    partKinds: parts.map((p) => p.kind),
    voidParts: parts.filter((p) => p.kind === 'void').length,
    arcProfile: parts.map((p) => p.profile?.kind ?? p.solid?.profile?.kind).filter(Boolean),
    voidAtArcStep: null,
    newParams: (after?.parameters ?? []).map((p) => p.name).filter((n) => /sketch(Start|End)Angle|sketchRadius|void/i.test(n)),
    stillOpen: !!document.querySelector('[data-sketch-editor]'),
    geometry: JSON.stringify(after?.geometry ?? null).slice(0, 900),
    params: (after?.parameters ?? []).map((p) => p.name),
  };
}, [tool, pts, { void: isVoid }]);

try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.paramFamilyPanel, null, { timeout: 90000 });
  await page.waitForTimeout(2500);
  r.voidRun = await sketch('rect', [[-0.6, -0.6], [0.6, 0.6]], { void: true });
  await page.waitForTimeout(600);
  r.voidToasts = await page.evaluate(() => (window).__PROBE_TOASTS__.slice(-4));
  await page.screenshot({ path: '/downloads/sketch-void.png', timeout: 20000 }).catch(() => {});
  r.arcRun = await sketch('arc', [[0, 0], [1, 0], [0, 1]], {});
  await page.waitForTimeout(600);
  r.arcToasts = await page.evaluate(() => (window).__PROBE_TOASTS__.slice(-4));
  await page.screenshot({ path: '/downloads/sketch-arc.png', timeout: 20000 }).catch(() => {});
} catch (e) { r.error = String(e); }
finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
