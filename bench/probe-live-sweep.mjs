// Live check for sweep authoring (#506): one clean page. Draw a profile, press
// Draw path, click two waypoints, Apply. Expect geometry kind "sweep" with a
// two-waypoint path and no sketchDepth parameter.
import { chromium } from '@playwright/test';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 900 } });
const r = { base: BASE, toasts: [], errors: [] };
page.on('pageerror', (e) => r.errors.push('pageerror: ' + String(e).slice(0, 200)));
page.on('console', (m) => { if (m.type() === 'error') r.errors.push('console: ' + m.text().slice(0, 200)); });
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
    const opt = [...sel.options].find((o) => o.value);
    if (!opt) return { ok: false, why: 'no family' };
    sel.value = opt.value; sel.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((res) => setTimeout(res, 400));
    const familyId = sel.value;
    const sketchBtn = [...document.querySelectorAll('[data-act]')].find((x) => x.getAttribute('data-act') === 'sketch');
    if (!sketchBtn) return { ok: false, why: 'no sketch button' };
    sketchBtn.click();
    await new Promise((res) => setTimeout(res, 900));
    const editor = document.querySelector('[data-sketch-editor]');
    if (!editor) return { ok: false, why: 'editor did not open' };
    const sweepBox = editor.querySelector('[data-sweep]');
    const drawPath = editor.querySelector('[data-sweep-path]');
    if (!sweepBox || !drawPath) return { ok: false, why: 'no sweep controls' };
    const depth = editor.querySelector('[data-depth]');
    const state = { hasSweepBox: true, drawPathDisabledBefore: drawPath.disabled, depthDisabledBefore: depth.disabled };
    sweepBox.checked = true; sweepBox.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((res) => setTimeout(res, 300));
    state.drawPathDisabledAfter = drawPath.disabled;
    state.depthDisabledAfter = depth.disabled;
    const svg = editor.querySelector('svg[data-svg]');
    const box = svg.getBoundingClientRect();
    const at = ([wx, wy]) => ({ x: box.x + box.width / 2 + wx * 80, y: box.y + box.height / 2 - wy * 80 });
    const click = async (p) => { const s = at(p); svg.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: s.x, clientY: s.y })); svg.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: s.x, clientY: s.y })); await new Promise((res) => setTimeout(res, 220)); };
    const rectBtn = [...editor.querySelectorAll('[data-tool]')].find((x) => x.getAttribute('data-tool') === 'rect');
    if (rectBtn) rectBtn.click();
    await click([0.2, 0.2]); await click([0.6, 1.2]);   // profile: 0.4 x 1.0 m (snapped, distinct)
    const statusAfterProfile = (editor.querySelector('[data-status]')?.textContent ?? '').slice(0, 80);
    drawPath.click();
    await new Promise((res) => setTimeout(res, 300));
    state.statusAfterDrawPath = (editor.querySelector('[data-status]')?.textContent ?? '').slice(0, 120);
    state.hintInPathStage = (editor.querySelector('[data-hint]')?.textContent ?? '').slice(0, 120);
    await click([0, 0]); await click([2, 0]); await click([2, 2]);  // path: an L run
    state.hintAfterWaypoints = (editor.querySelector('[data-hint]')?.textContent ?? '').slice(0, 140);
    state.statusAfterWaypoints = (editor.querySelector('[data-status]')?.textContent ?? '').slice(0, 140);
    const apply = [...editor.querySelectorAll('button')].find((x) => x.getAttribute('data-apply') !== null);
    if (!apply) return { ok: false, why: 'no apply', state };
    state.applyDisabled = apply.disabled;
    state.applyLabel = (apply.textContent ?? '').trim();
    apply.click();
    await new Promise((res) => setTimeout(res, 2500));
    state.editorStatusAfterApply = (editor.querySelector('[data-status]')?.textContent ?? '').slice(0, 200);
    state.editorHintAfterApply = (editor.querySelector('[data-hint]')?.textContent ?? '').slice(0, 200);
    state.hintAfterApply = (document.querySelector('[data-hint]')?.textContent ?? '').slice(0, 200);
    state.editorOpenAfterApply = !!document.querySelector('[data-sketch-editor]');
    const svc = (window).__OBS_CTX__.features.family;
    const all = svc.list?.() ?? [];
    // A built-in family is not edited in place: the editor works on a copy.
    const copy = all.find((f) => /\(sketch\)$/.test(String(f.name)));
    const after = (copy && svc.get(copy.id)) || svc.get(familyId);
    const g = after?.geometry ?? null;
    state.editedFamily = { id: after?.id, name: after?.name, builtIn: !!after?.builtIn };
    const part = g?.kind === 'composed' ? g.parts[g.parts.length - 1] : g;
    return {
      ok: true, familyId, familyName: after?.name, state, statusAfterProfile,
      geometryKind: g?.kind, partKind: part?.kind ?? null,
      pathLength: part?.path?.length ?? null,
      pathFirst: part?.path?.[0] ?? null, pathLast: part?.path?.[part.path.length - 1] ?? null,
      profileKind: part?.profile?.kind ?? null,
      params: (after?.parameters ?? []).map((p) => p.name).filter((n) => /sketch/.test(n)),
      familiesAfter: (() => { try { const list = (window).__OBS_CTX__.features.family.list?.() ?? []; return list.slice(0, 6).map((f) => ({ id: f.id, name: f.name, kind: f.geometry?.kind, parts: f.geometry?.parts?.length ?? null })); } catch (e) { return String(e); } })(),
      stillOpen: !!document.querySelector('[data-sketch-editor]'),
      editorStatus: document.querySelector('[data-sketch-editor]')?.textContent?.slice(0, 200) ?? null,
    };
  });
  await page.waitForTimeout(700);
  r.toasts = await page.evaluate(() => (window).__PROBE_TOASTS__.slice(-4));
  await page.screenshot({ path: '/downloads/sketch-sweep.png', timeout: 20000 }).catch(() => {});
} catch (e) { r.error = String(e); }
finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
