// Live check for CSD coordination (#508): three authored MEP runs, selected,
// packed into a section through the panel, then applied. Expect the panel to
// report an arrangement, a per-run move table, and the runs' elevations/plan
// positions to change after Apply (one undo step).
import { chromium } from '@playwright/test';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 900 } });
const r = { base: BASE, toasts: [] };
await page.addInitScript(() => {
  window.__PROBE_TOASTS__ = [];
  window.addEventListener('obs-toast', (e) => { try { window.__PROBE_TOASTS__.push(String(e.detail?.message ?? e.detail ?? '')); } catch { /* */ } });
});
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.mepCsdPanel, null, { timeout: 90000 });
  await page.waitForTimeout(2500);
  r.step = await page.evaluate(async () => {
    const ctx = (window).__OBS_CTX__;
    const auth = ctx.features.authoring;
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const mk = async (type, z, thickness, height, elevation) =>
      auth.createElementByType(type, { start: [0, z], end: [12, z], elevation, thickness, height });
    const ids = [];
    ids.push(await mk('duct', 0, 0.6, 0.4, 3.0));
    ids.push(await mk('pipe', 0.5, 0.15, 0.15, 3.0));
    ids.push(await mk('cable-tray', 1.0, 0.3, 0.1, 3.0));
    if (ids.some((i) => !i)) return { ok: false, why: 'createElementByType refused a run', ids };
    await sleep(600);
    const read = () => ids.map((id) => {
      const el = auth.getElements().find((e) => e.id === id);
      const p = el?.params ?? {};
      return { id, type: el?.type, z: p.start?.[1], elevation: p.elevation, thickness: p.thickness, height: p.height };
    });
    const before = read();
    auth.setSelectedAuthored(ids, 'replace');
    await sleep(400);
    ctx.features.mepCsdPanel.open();
    await sleep(1200);
    const modal = document.getElementById('obs-mep-csd-modal');
    if (!modal) return { ok: false, why: 'panel did not open', before };
    const statusEl = modal.querySelector('[data-csd-status]');
    const svg = modal.querySelector('[data-csd-svg]');
    const rows = modal.querySelectorAll('tbody tr');
    const applyBtn = [...modal.querySelectorAll('button')].find((x) => /^Apply to \d+ run/.test((x.textContent ?? '').trim()));
    const state = {
      status: statusEl?.textContent?.trim().slice(0, 160) ?? null,
      statusKind: statusEl?.getAttribute('data-csd-status') ?? null,
      sectionRects: svg ? svg.querySelectorAll('rect').length : 0,
      moveRows: rows.length,
      candidateButtons: modal.querySelectorAll('[data-csd-cand]').length,
      applyLabel: applyBtn ? (applyBtn.textContent ?? '').trim() : null,
      skippedNote: /Left out/.test(modal.textContent ?? ''),
    };
    if (!applyBtn) return { ok: false, why: 'no apply button', state, before };
    applyBtn.click();
    await sleep(2000);
    const after = read();
    const moved = before.map((b0, i) => ({
      id: b0.id, type: b0.type,
      dz: Number(((after[i].z ?? 0) - (b0.z ?? 0)).toFixed(3)),
      dy: Number(((after[i].elevation ?? 0) - (b0.elevation ?? 0)).toFixed(3)),
    }));
    const toastText = (window).__PROBE_TOASTS__.slice(-3);
    const stillOpen = !!document.getElementById('obs-mep-csd-modal');
    const applyAfter = stillOpen ? [...document.querySelectorAll('#obs-mep-csd-modal button')].find((x) => /Already coordinated|^Apply to/.test((x.textContent ?? '').trim())) : null;
    return { ok: true, ids, before, after, moved, state, toastText, stillOpen, applyAfterLabel: applyAfter ? (applyAfter.textContent ?? '').trim() : null };
  });
  await page.waitForTimeout(600);
  r.toasts = await page.evaluate(() => (window).__PROBE_TOASTS__.slice(-6));
  await page.screenshot({ path: '/downloads/mep-csd.png', timeout: 20000 }).catch(() => {});
} catch (e) { r.error = String(e); }
finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
