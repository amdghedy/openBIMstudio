// Clean-room check for the arc tool (#503): one page load, one sketch, no prior
// step to leak the Void checkbox or the parameter toggle into this one.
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
    const arcBtn = [...editor.querySelectorAll('[data-tool]')].find((x) => x.getAttribute('data-tool') === 'arc');
    if (!arcBtn) return { ok: false, why: 'no arc tool' };
    arcBtn.click();
    const vbox = editor.querySelector('[data-void]');
    const pbox = editor.querySelector('[data-param]');
    const voidBefore = vbox ? vbox.checked : null;
    if (vbox && vbox.checked) { vbox.checked = false; vbox.dispatchEvent(new Event('change', { bubbles: true })); vbox.dispatchEvent(new Event('input', { bubbles: true })); }
    const svg = editor.querySelector('svg[data-svg]');
    const rect = svg.getBoundingClientRect();
    const at = ([wx, wy]) => ({ x: rect.x + rect.width / 2 + wx * 80, y: rect.y + rect.height / 2 - wy * 80 });
    for (const p of [[0, 0], [1, 0], [0, 1]]) {
      const s = at(p);
      svg.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: s.x, clientY: s.y }));
      svg.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: s.x, clientY: s.y }));
      await new Promise((res) => setTimeout(res, 250));
    }
    const voidAtApply = document.querySelector('[data-sketch-editor] [data-void]')?.checked ?? null;
    const paramAtApply = document.querySelector('[data-sketch-editor] [data-param]')?.checked ?? null;
    const apply = [...editor.querySelectorAll('button')].find((x) => x.getAttribute('data-apply') !== null);
    if (!apply) return { ok: false, why: 'no apply' };
    apply.click();
    await new Promise((res) => setTimeout(res, 1500));
    const after = (window).__OBS_CTX__.features.family.get(familyId);
    const parts = after?.geometry?.kind === 'composed' ? after.geometry.parts : (after?.geometry ? [after.geometry] : []);
    return {
      ok: true, familyId, familyName: after?.name, builtIn: before?.builtIn, voidBefore, voidAtApply, paramAtApply,
      partsBefore: (before?.geometry?.kind === 'composed' ? before.geometry.parts.length : before?.geometry ? 1 : 0),
      partKinds: parts.map((p) => p.kind),
      profiles: parts.map((p) => p.profile?.kind ?? p.solid?.profile?.kind ?? null),
      newParams: (after?.parameters ?? []).map((p) => p.name).filter((n) => /sketchRadius|sketchStartAngle|sketchEndAngle/.test(n)),
      stillOpen: !!document.querySelector('[data-sketch-editor]'),
      editorStatus: document.querySelector('[data-sketch-editor]')?.textContent?.slice(0, 200) ?? null,
      geometry: JSON.stringify(after?.geometry ?? null).slice(0, 700),
    };
  });
  await page.waitForTimeout(700);
  r.toasts = await page.evaluate(() => (window).__PROBE_TOASTS__.slice(-5));
  await page.screenshot({ path: '/downloads/sketch-arc.png', timeout: 20000 }).catch(() => {});
} catch (e) { r.error = String(e); }
finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
