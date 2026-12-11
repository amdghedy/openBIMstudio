import { chromium } from '@playwright/test';
const URL = process.env.PROBE_URL || 'http://localhost:4173/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
page.on('dialog', (d) => d.accept());
const out = {};
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('[data-open3d]', { timeout: 120000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 90000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await page.waitForTimeout(1500);

  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'Arc Wall');
  await page.waitForTimeout(900);
  try { await page.locator('#obs-command-palette >> text=Curved / Arc Wall Tool').first().click({ timeout: 4000 }); }
  catch { await page.keyboard.press('Enter'); }
  await page.waitForSelector('#obs-arc-wall-modal', { timeout: 20000 });
  out.dialogOpened = true;

  const set = async (id, v) => {
    await page.evaluate(([id, v]) => {
      const el = document.getElementById(id);
      el.value = String(v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, [id, v]);
  };
  await set('obs-arc-radius', 1.2);
  await set('obs-arc-sweep', 90);
  await set('obs-arc-thickness', 0.2);
  await set('obs-arc-height', 3);
  await page.waitForTimeout(400);
  out.summary = await page.evaluate(() => (document.getElementById('obs-arc-summary')?.textContent || '').replace(/\s+/g, ' ').trim());

  await page.click('#obs-arc-place-btn');
  await page.waitForTimeout(2000);
  out.dialogClosed = await page.evaluate(() => !document.getElementById('obs-arc-wall-modal'));

  out.walls = await page.evaluate(() => {
    const A = window.__OBS_CTX__.features.authoring;
    return (A.getElements() || []).filter((e) => e.type === 'wall').map((e) => ({
      id: e.id, start: e.params.start, end: e.params.end, arcHeight: e.params.arcHeight,
      thickness: e.params.thickness, height: e.params.height, elevation: e.params.elevation,
      levelId: e.levelId, locationLine: e.properties?.locationLine, layers: (e.properties?.layers || []).length,
    }));
  });

  // 3D: how many meshes/vertices does the new wall produce?
  await page.waitForTimeout(1500);
  out.mesh = await page.evaluate(() => {
    const c = window.__OBS_CTX__;
    const reg = c.grid?.three || c.scene?.three || c.three;
    const meshes = [];
    const root = reg?.scene || reg;
    const walk = (o) => { if (!o) return; if (o.isMesh) meshes.push(o); (o.children || []).forEach(walk); };
    walk(root);
    let verts = 0;
    for (const m of meshes) { const p = m.geometry?.attributes?.position; if (p) verts += p.count; }
    return { meshCount: meshes.length, verts };
  });

  // plan panel
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'Floor Plan');
  await page.waitForTimeout(900);
  try { await page.locator('#obs-command-palette >> text=Floor Plan').first().click({ timeout: 4000 }); }
  catch { await page.keyboard.press('Enter'); }
  await page.waitForTimeout(4000);
  out.planBox = await page.evaluate(() => { const o = document.querySelector('.obs-plan-overlay'); if (!o) return null; const r = o.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; });
  await page.screenshot({ path: '/downloads/arc-place-plan.png' });
} catch (e) {
  out.error = String(e && e.message || e).slice(0, 400);
  try { await page.screenshot({ path: '/downloads/arc-place-plan.png' }); } catch {}
}
console.log(JSON.stringify(out, null, 2));
await b.close();
