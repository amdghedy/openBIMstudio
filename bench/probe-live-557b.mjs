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
  await nameInput.fill('Fillet geometry check');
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

  const before = await page.evaluate(() => (window.__OBS_CTX__.features.authoring.getElements())
    .map((e) => ({ id: e.id, type: e.type, start: e.params.start, end: e.params.end, arc: e.params.arcHeight ?? 0 })));
  log('BEFORE', JSON.stringify(before));

  await run('FI'); await run('1.2');
  await page.mouse.click(...P(0.55, cy)); await page.waitForTimeout(700);
  await page.mouse.click(...P(cx, 0.50)); await page.waitForTimeout(1800);

  const after = await page.evaluate(() => (window.__OBS_CTX__.features.authoring.getElements())
    .map((e) => ({ id: e.id, type: e.type, start: e.params.start, end: e.params.end, arc: e.params.arcHeight ?? 0, th: e.params.thickness })));
  log('AFTER', JSON.stringify(after));

  // straight-line helpers
  const sub = (p, q) => [p[0] - q[0], p[1] - q[1]];
  const len = (v) => Math.hypot(v[0], v[1]);
  const dist = (p, q) => len(sub(p, q));
  const arcEl = after.find((e) => Math.abs(e.arc) > 0.001);
  const walls = after.filter((e) => Math.abs(e.arc) <= 0.001);
  if (arcEl) {
    const h = Math.abs(arcEl.arc);
    // corner = intersection of the two ORIGINAL wall lines
    const [A, B] = before;
    const corner = (() => {
      const [a1, a2] = [A.start, A.end], [b1, b2] = [B.start, B.end];
      const d1 = sub(a2, a1), d2 = sub(b2, b1);
      const den = d1[0] * d2[1] - d1[1] * d2[0];
      if (Math.abs(den) < 1e-9) return null;
      const t = ((b1[0] - a1[0]) * d2[1] - (b1[1] - a1[1]) * d2[0]) / den;
      return [a1[0] + t * d1[0], a1[1] + t * d1[1]];
    })();
    const mid = [(arcEl.start[0] + arcEl.end[0]) / 2, (arcEl.start[1] + arcEl.end[1]) / 2];
    const ux = (corner[0] - mid[0]) / dist(corner, mid), uz = (corner[1] - mid[1]) / dist(corner, mid);
    const tanAcalc = [arcEl.start[0] + h * ux, arcEl.start[1] + h * uz];
    const tanBcalc = [arcEl.end[0] + h * ux, arcEl.end[1] + h * uz];
    log('ARC', JSON.stringify({ h, corner, storedStart: arcEl.start, storedEnd: arcEl.end, tanAcalc, tanBcalc }));
    for (const w of walls) {
      log('WALL', w.id, 'start', JSON.stringify(w.start), 'end', JSON.stringify(w.end),
        'len', +dist(w.start, w.end).toFixed(4),
        'dist(start,tanAcalc)', +dist(w.start, tanAcalc).toFixed(4),
        'dist(start,tanBcalc)', +dist(w.start, tanBcalc).toFixed(4),
        'dist(end,tanAcalc)', +dist(w.end, tanAcalc).toFixed(4),
        'dist(end,tanBcalc)', +dist(w.end, tanBcalc).toFixed(4),
        'dist(end,arcStoredStart)', +dist(w.end, arcEl.start).toFixed(4),
        'dist(end,arcStoredEnd)', +dist(w.end, arcEl.end).toFixed(4));
    }
    // 3D mesh: how far does the arc wall's geometry deviate from its stored chord?
    const mesh = await page.evaluate((id) => {
      const scene = window.__OBS_CTX__?.world?.scene?.three;
      let target = null;
      scene?.traverse?.((o) => { if (o?.userData?.elementId === id) target = o; });
      if (!target) return { found: false };
      target.updateWorldMatrix(true, true);
      const pts = [];
      target.traverse((o) => {
        const g = o.geometry; const pos = g?.attributes?.position; if (!pos) return;
        const m = o.matrixWorld.elements;
        for (let i = 0; i < pos.count; i += 1) {
          const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
          pts.push([
            m[0] * x + m[4] * y + m[8] * z + m[12],
            m[1] * x + m[5] * y + m[9] * z + m[13],
            m[2] * x + m[6] * y + m[10] * z + m[14],
          ]);
        }
      });
      return { found: true, n: pts.length, pts: pts.slice(0, 4000) };
    }, arcEl.id);
    if (mesh.found) {
      const s = arcEl.start, e = arcEl.end;
      const dx = e[0] - s[0], dz = e[1] - s[1];
      const L = Math.hypot(dx, dz);
      let maxDev = 0;
      for (const p of mesh.pts) {
        const dev = Math.abs(((p[0] - s[0]) * dz - (p[2] - s[1]) * dx) / L);
        if (dev > maxDev) maxDev = dev;
      }
      log('MESH', JSON.stringify({ vertices: mesh.n, chordLen: +L.toFixed(4), maxPerpDeviationFromChord: +maxDev.toFixed(4) }));
    }
  }
  const paths = await page.evaluate(() => Array.from(document.querySelectorAll('.obs-plan-overlay svg path'))
    .map((p) => p.getAttribute('d') || '').filter((d) => d.length > 0));
  log('PATHS', paths.length, 'arcCommandPaths', paths.filter((d) => /[AaQqCc]/.test(d)).length);
  log('SAMPLE', JSON.stringify(paths.slice(0, 6)));
} catch (e) {
  log('ERROR', e && e.message);
} finally {
  await b.close();
}
