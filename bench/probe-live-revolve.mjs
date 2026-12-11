// Live check for revolve mode (#505): one clean page, one section sketch.
// Expect: the editor's Revolve box disables Depth, the apply writes a family
// whose geometry kind is "revolve" with the angle as sketchRevolveAngle, and
// the Parametric Families panel lists that angle as an editable row.
import { chromium } from '@playwright/test';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 900 } });
const r = { base: BASE, toasts: [] };
await page.addInitScript(() => {
  (window).__PROBE_TOASTS__ = [];
  window.addEventListener('obs-toast', (e) => { try { (window).__PROBE_TOASTS__.push(String(e.detail?.message ?? e.detail ?? '')); } catch { /* */ } });
});
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.paramFamilyPanel, null, { timeout: 90000 });
  await page.waitForTimeout(2500);
  r.step = await page.evaluate(async () => {
    const panel = (window).__OBS_CTX__.features.paramFamilyPanel;
    panel.open();
    await new Promise((res) => setTimeout(res, 500));
    const sel = document.querySelector('select[data-family]');
    if (!sel) return { ok: false, why: 'no family select' };
    const opt = [...sel.options].find((o) => o.value) ?? null;
    if (!opt) return { ok: false, why: 'no family' };
    sel.value = opt.value; sel.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((res) => setTimeout(res, 400));
    const familyId = sel.value;
    const before = (window).__OBS_CTX__.features.family.get(familyId);
    const sketchBtn = [...document.querySelectorAll('[data-act]')].find((x) => x.getAttribute('data-act') === 'sketch');
    if (!sketchBtn) return { ok: false, why: 'no sketch button' };
    sketchBtn.click();
    await new Promise((res) => setTimeout(res, 900));
    const editor = document.querySelector('[data-sketch-editor]');
    if (!editor) return { ok: false, why: 'editor did not open' };
    const revBox = editor.querySelector('[data-revolve]');
    if (!revBox) return { ok: false, why: 'no Revolve box' };
    const angle = editor.querySelector('[data-angle]');
    const depth = editor.querySelector('[data-depth]');
    const depthDisabledBefore = depth.disabled;
    revBox.checked = true;
    revBox.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((res) => setTimeout(res, 300));
    const state = {
      hasRevolveBox: true,
      depthDisabledBefore,
      depthDisabledAfter: depth.disabled,
      angleEnabledAfter: !angle.disabled,
      caption: (editor.querySelector('svg[data-svg] text')?.textContent ?? '').slice(0, 90),
      hint: (editor.querySelector('[data-hint]')?.textContent ?? '').slice(0, 160),
    };
    // rect tool: a section clear of the axis (x = 0.2 .. 0.6 m radius, y = 0.2 .. 1.2 m high)
    const rectBtn = [...editor.querySelectorAll('[data-tool]')].find((x) => x.getAttribute('data-tool') === 'rect');
    if (!rectBtn) return { ok: false, why: 'no rect tool', state };
    rectBtn.click();
    const svg = editor.querySelector('svg[data-svg]');
    const box = svg.getBoundingClientRect();
    const at = ([wx, wy]) => ({ x: box.x + box.width / 2 + wx * 80, y: box.y + box.height / 2 - wy * 80 });
    for (const p of [[0.2, 0.2], [0.6, 1.2]]) {
      const s = at(p);
      svg.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: s.x, clientY: s.y }));
      svg.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: s.x, clientY: s.y }));
      await new Promise((res) => setTimeout(res, 250));
    }
    const apply = [...editor.querySelectorAll('button')].find((x) => x.getAttribute('data-apply') !== null);
    if (!apply) return { ok: false, why: 'no apply', state };
    apply.click();
    await new Promise((res) => setTimeout(res, 1500));
    const after = (window).__OBS_CTX__.features.family.get(familyId);
    const g = after?.geometry ?? null;
    const part = g?.kind === 'composed' ? g.parts[g.parts.length - 1] : g;
    const rows = [...document.querySelectorAll('input,select')].map((x) => x.getAttribute('data-param') ?? x.name ?? '').filter(Boolean);
    return {
      ok: true, familyId, familyName: after?.name, state,
      geometryKind: g?.kind, partKind: part?.kind, axis: part?.axis ?? null,
      angleRef: part?.angle ?? null,
      segments: part?.segments ?? null,
      params: (after?.parameters ?? []).map((p) => p.name).filter((n) => /sketchRevolveAngle|sketchDepth/.test(n)),
      angleParam: (after?.parameters ?? []).find((p) => p.name === 'sketchRevolveAngle') ?? null,
      panelText: (document.querySelector('[data-param-rows]')?.textContent ?? document.body.textContent ?? '').includes('sketchRevolveAngle'),
      stillOpen: !!document.querySelector('[data-sketch-editor]'),
      editorStatus: document.querySelector('[data-sketch-editor]')?.textContent?.slice(0, 200) ?? null,
    };
  });
  await page.waitForTimeout(700);
  r.toasts = await page.evaluate(() => (window).__PROBE_TOASTS__.slice(-4));
  await page.screenshot({ path: '/downloads/sketch-revolve.png', timeout: 20000 }).catch(() => {});
} catch (e) { r.error = String(e); }
finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
