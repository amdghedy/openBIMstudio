// Live check for the panel feeder cascade (#509): seed two panels + one load in
// the MEP lifecycle, open the Panel Cascade panel, feed the board from the main
// panel, and read the rolled-up demand, feeder current and diagnostics.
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
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.mepDistributionPanel, null, { timeout: 90000 });
  await page.waitForTimeout(2500);
  r.step = await page.evaluate(async () => {
    const ctx = (window).__OBS_CTX__;
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const lc = ctx.features.mep?.lifecycle;
    if (!lc) return { ok: false, why: 'no mep lifecycle service' };
    const panels = [
      { id: 'P-A', name: 'LP-1', voltageV: 230, phase: 1, busRatingA: 100, circuitSpaces: 24,
        circuits: [{ id: 'C-A', panelId: 'P-A', circuitNumber: 1, loadIds: [], breakerRatingA: 16, poles: 1, voltageV: 230, phase: 1 }] },
      { id: 'P-B', name: 'LP-2', voltageV: 230, phase: 1, busRatingA: 63, circuitSpaces: 12,
        circuits: [{ id: 'C-B', panelId: 'P-B', circuitNumber: 1, loadIds: ['L-1'], breakerRatingA: 16, poles: 1, voltageV: 230, phase: 1 }] },
    ];
    const loads = [{ id: 'L-1', name: 'AHU-1', apparentPowerVA: 4600, voltageV: 230, phase: 1, poles: 1, panelId: 'P-B' }];
    lc.setElectricalDistribution(panels, loads);
    lc.setPanelLinks([]);
    ctx.features.mepDistributionPanel.open();
    await sleep(900);
    const modal = document.getElementById('obs-mep-distribution-panel');
    if (!modal) return { ok: false, why: 'panel did not open' };
    const summaryBefore = modal.querySelector('[data-dist-summary]')?.textContent?.trim().replace(/\s+/g, ' ') ?? null;
    const down = modal.querySelector('#obs-dist-down');
    const up = modal.querySelector('#obs-dist-up');
    const breaker = modal.querySelector('#obs-dist-breaker');
    if (!down || !up || !breaker) return { ok: false, why: 'no feeder form', summaryBefore };
    down.value = 'P-B'; up.value = 'P-A'; breaker.value = '40';
    modal.querySelector('#obs-dist-add').click();
    await sleep(1200);
    const m2 = document.getElementById('obs-mep-distribution-panel');
    const rows = [...m2.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => (td.textContent ?? '').trim().replace(/\s+/g, ' ')));
    const links = [...m2.querySelectorAll('[data-dist-rm]')].length;
    return {
      ok: true,
      summaryBefore,
      summaryAfter: m2.querySelector('[data-dist-summary]')?.textContent?.trim().replace(/\s+/g, ' ') ?? null,
      rows,
      linkRows: links,
      diagnostics: (m2.textContent ?? '').includes('Diagnostics'),
      storedLinks: lc.getPanelLinks(),
      distribution: (() => { const d = lc.getDistribution(); return { treeOk: d.treeOk, rollups: d.rollups.map((x) => ({ panel: x.panelId, own: Math.round(x.ownDemandVA), down: Math.round(x.downstreamDemandVA), total: Math.round(x.totalDemandVA), amps: Number(x.totalDemandCurrentA.toFixed(1)), depth: x.depth })), diagnostics: d.diagnostics.map((x) => x.code) }; })(),
      toastText: window.__PROBE_TOASTS__.slice(-3),
    };
  });
  await page.waitForTimeout(600);
  r.toasts = await page.evaluate(() => window.__PROBE_TOASTS__.slice(-6));
  await page.screenshot({ path: '/downloads/panel-cascade.png', timeout: 20000 }).catch(() => {});
} catch (e) { r.error = String(e); }
finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
