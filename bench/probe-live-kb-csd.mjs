// Live check for the CSD rule profile (#511): approve a project pair-clearance
// rule in the panel, then open Coordinate Services on two runs and read the
// clearance the packer used and the rules line that names it. Expect the
// clearance field to carry the rule's value (not the 0.05 default) and the
// panel to name the rule it applied.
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
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.kbCsdRulesPanel, null, { timeout: 90000 });
  await page.waitForTimeout(2000);

  // 1. approve a rule through the panel
  await page.evaluate(() => (window).__OBS_CTX__.features.kbCsdRulesPanel.open());
  await page.waitForSelector('#obs-kb-kind', { timeout: 20000 });
  await page.selectOption('#obs-kb-kind', 'pair-clearance');
  await page.fill('#obs-kb-a', 'supply-air');
  await page.fill('#obs-kb-b', 'chilled-water');
  await page.fill('#obs-kb-v', '0.08');
  await page.fill('#obs-kb-doc', 'MEP-STD-001');
  await page.fill('#obs-kb-clause', '5.2');
  await page.fill('#obs-kb-by', 'BIM Lead');
  await page.fill('#obs-kb-on', '2026-06-01');
  await page.click('#obs-kb-add');
  await page.waitForTimeout(600);
  r.ruleRow = await page.evaluate(() => {
    const row = document.querySelector('#obs-kb-csd-modal tbody tr');
    return row ? Array.from(row.querySelectorAll('td')).map((td) => (td.textContent ?? '').trim()).slice(0, 4) : null;
  });
  r.stats = await page.evaluate(() => document.querySelector('#obs-kb-csd-modal [data-kb-stats]')?.getAttribute('data-kb-stats') ?? null);
  await page.click('#obs-kb-close');
  await page.waitForTimeout(400);

  // 2. two MEP runs, then the CSD panel with the rule in force
  r.step = await page.evaluate(async () => {
    const ctx = (window).__OBS_CTX__;
    const auth = ctx.features.authoring;
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const ids = [];
    ids.push(await auth.createElementByType('duct', { start: [0, 0], end: [12, 0], elevation: 3.0, thickness: 0.6, height: 0.4 }));
    ids.push(await auth.createElementByType('pipe', { start: [0, 0.5], end: [12, 0.5], elevation: 3.0, thickness: 0.15, height: 0.15 }));
    if (ids.some((i) => !i)) return { ok: false, why: 'createElementByType refused a run', ids };
    // the rule matches on a declared system, so declare one on each run
    auth.transformElements(ids, (el) => {
      const system = el.type === 'duct' ? 'supply-air' : 'chilled-water';
      el.properties = { ...(el.properties ?? {}), system };
    });
    await sleep(800);
    auth.setSelectedAuthored(ids, 'replace');
    await sleep(400);
    ctx.features.mepCsdPanel.open();
    await sleep(1200);
    const modal = document.getElementById('obs-mep-csd-modal');
    if (!modal) return { ok: false, why: 'panel did not open', ids };
    const clearance = modal.querySelector('#obs-csd-c');
    const edge = modal.querySelector('#obs-csd-e');
    const rulesLine = modal.querySelector('[data-csd-rules]');
    return {
      ok: true,
      ids,
      clearance: clearance ? Number(clearance.value) : null,
      edge: edge ? Number(edge.value) : null,
      rulesCount: rulesLine ? rulesLine.getAttribute('data-csd-rules') : null,
      rulesText: rulesLine ? (rulesLine.textContent ?? '').replace(/\s+/g, ' ').trim() : null,
      footer: (modal.textContent ?? '').includes('approved rules'),
    };
  });
  r.toastText = await page.evaluate(() => (window).__PROBE_TOASTS__ ?? []);
  await page.screenshot({ path: '/downloads/kb-csd-rules.png', timeout: 20000 }).catch(() => {});
} catch (e) {
  r.error = e instanceof Error ? e.message : String(e);
}
console.log(JSON.stringify(r, null, 2));
await b.close();
