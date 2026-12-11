import { chromium } from '@playwright/test';
const URL = process.env.PROBE_URL || 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await (await b.newContext({ viewport: { width: 1500, height: 950 } })).newPage();
const log = (...a) => console.log(...a);
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('[data-open3d]', { timeout: 120000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 90000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await page.waitForTimeout(2500);
  const card = page.locator('.obs-workspace-card[data-workspace="authoring"]');
  if (await card.count()) { await card.first().click().catch(() => {}); await page.waitForTimeout(1500); }
  await page.keyboard.press('Control+n');
  const nameInput = page.locator('.obs-form-modal input[type="text"]').first();
  await nameInput.waitFor({ state: 'visible', timeout: 20000 });
  await nameInput.fill('Fillet mesh check');
  await nameInput.press('Enter');
  await page.waitForTimeout(2500);
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'Plan view');
  await page.waitForTimeout(700);
  const entry = page.locator('#obs-command-palette >> text=Plan view').first();
  if (await entry.count()) await entry.click(); else await page.keyboard.press('Enter');
  await page.waitForSelector('.obs-plan-overlay', { timeout: 30000 });
  await page.waitForTimeout(2500);

  const box = await page.locator('.obs-plan-overlay svg').first().boundingBox();
  const P = (fx, fy) => [box.x + box.width * fx, box.y + box.height * fy];
  const cmd = page.locator('input[aria-label="Plan command line"]');
  const run = async (t) => { await cmd.click(); await cmd.fill(t); await cmd.press('Enter'); await page.waitForTimeout(600); };
  const cx = 0.60, cy = 0.55;
  await run('WA');
  await page.mouse.click(...P(0.30, cy)); await page.waitForTimeout(250);
  await page.mouse.click(...P(cx, cy)); await page.waitForTimeout(250);
  await page.keyboard.press('Enter'); await page.waitForTimeout(600);
  await run('WA');
  await page.mouse.click(...P(cx, cy)); await page.waitForTimeout(250);
  await page.mouse.click(...P(cx, 0.28)); await page.waitForTimeout(250);
  await page.keyboard.press('Enter'); await page.waitForTimeout(800);
  await run('FI'); await run('1.2');
  await page.mouse.click(...P(0.55, cy)); await page.waitForTimeout(700);
  await page.mouse.click(...P(cx, 0.50)); await page.waitForTimeout(2000);

  const res = await page.evaluate(() => {
    const els = window.__OBS_CTX__.features.authoring.getElements();
    const arcEl = els.find((e) => Math.abs(e.params.arcHeight ?? 0) > 0.001);
    if (!arcEl) return { error: 'no arc element' };
    const s = arcEl.params.start, e = arcEl.params.end;
    const dx = e[0] - s[0], dz = e[1] - s[1];
    const L = Math.hypot(dx, dz);
    const scene = window.__OBS_CTX__?.world?.scene?.three;
    let target = null;
    scene?.traverse?.((o) => { if (o?.userData?.elementId === arcEl.id) target = o; });
    if (!target) return { error: 'no scene object', id: arcEl.id };
    target.updateWorldMatrix(true, true);
    const meshes = [];
    target.traverse((o) => {
      const g = o.geometry; const pos = g?.attributes?.position; if (!pos) return;
      const m = o.matrixWorld.elements;
      let maxDev = 0;
      for (let i = 0; i < pos.count; i += 1) {
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        const wx = m[0] * x + m[4] * y + m[8] * z + m[12];
        const wz = m[2] * x + m[6] * y + m[10] * z + m[14];
        const dev = Math.abs(((wx - s[0]) * dz - (wz - s[1]) * dx) / L);
        if (dev > maxDev) maxDev = dev;
      }
      meshes.push({ type: o.type, geo: g.type, verts: pos.count, maxDevFromChord: +maxDev.toFixed(4) });
    });
    return { id: arcEl.id, chord: +L.toFixed(4), arcHeight: +Math.abs(arcEl.params.arcHeight).toFixed(4), meshes };
  });
  log('MESHES', JSON.stringify(res));

  const plan = await page.evaluate(() => {
    const svg = document.querySelector('.obs-plan-overlay svg');
    if (!svg) return { error: 'no svg' };
    const counts = {};
    svg.querySelectorAll('*').forEach((n) => { counts[n.tagName] = (counts[n.tagName] || 0) + 1; });
    const paths = Array.from(svg.querySelectorAll('path')).map((p) => p.getAttribute('d') || '').filter(Boolean);
    return { counts, pathCount: paths.length, arcPaths: paths.filter((d) => /[AaQqCcSs]/.test(d)).length, sample: paths.slice(0, 3) };
  });
  log('PLAN', JSON.stringify(plan));
} catch (e) {
  log('ERROR', e && e.message);
} finally {
  await b.close();
}
