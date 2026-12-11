import { chromium } from '@playwright/test';
const URL = process.env.PROBE_URL || 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await (await b.newContext({ viewport: { width: 1500, height: 950 } })).newPage();
const log = (...a) => console.log(...a);
const foot = async () => page.evaluate(() => {
  const o = document.querySelector('.obs-plan-overlay');
  if (!o) return '(no plan overlay)';
  const t = (o.innerText || '').replace(/\s+/g, ' ');
  return '...' + t.slice(-320);
});
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('[data-open3d]', { timeout: 120000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 90000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await page.waitForTimeout(2500);

  // project
  const card = page.locator('.obs-workspace-card[data-workspace="authoring"]');
  if (await card.count()) { await card.first().click().catch(() => {}); await page.waitForTimeout(1500); }
  await page.keyboard.press('Control+n');
  const nameInput = page.locator('.obs-form-modal input[type="text"]').first();
  await nameInput.waitFor({ state: 'visible', timeout: 20000 });
  await nameInput.fill('Fillet check');
  await nameInput.press('Enter');
  await page.waitForTimeout(2500);
  log('project:', await page.evaluate(() => localStorage.getItem('obs.projects.lastId')));

  // plan view through the palette
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'Plan view');
  await page.waitForTimeout(700);
  const entry = page.locator('#obs-command-palette >> text=Plan view').first();
  if (await entry.count()) await entry.click(); else await page.keyboard.press('Enter');
  await page.waitForSelector('.obs-plan-overlay', { timeout: 30000 });
  await page.waitForTimeout(2500);
  log('plan open:', await page.evaluate(() => !!document.querySelector('.obs-plan-overlay')));

  const box = await page.locator('.obs-plan-overlay svg').first().boundingBox();
  if (!box) throw new Error('no plan svg');
  log('svg box', JSON.stringify(box));
  const P = (fx, fy) => [box.x + box.width * fx, box.y + box.height * fy];
  const cmd = page.locator('input[aria-label="Plan command line"]');
  const run = async (text) => { await cmd.click(); await cmd.fill(text); await cmd.press('Enter'); await page.waitForTimeout(600); };

  // two walls meeting at a corner: A left->corner, B corner->up
  const cx = 0.60, cy = 0.55;
  await run('WA');
  await page.mouse.click(...P(0.30, cy)); await page.waitForTimeout(250);
  await page.mouse.click(...P(cx, cy)); await page.waitForTimeout(250);
  await page.keyboard.press('Enter'); await page.waitForTimeout(600);
  await run('WA');
  await page.mouse.click(...P(cx, cy)); await page.waitForTimeout(250);
  await page.mouse.click(...P(cx, 0.28)); await page.waitForTimeout(250);
  await page.keyboard.press('Enter'); await page.waitForTimeout(800);

  const walls = await page.evaluate(() => {
    const els = (window.__OBS_CTX__?.features?.authoring?.getElements?.() ?? []);
    return els.map((e) => { const q = e.params || {}; return { id: e.id, type: e.type, start: q.start, end: q.end, arc: q.arcHeight ?? 0 }; });
  });
  log('walls:', JSON.stringify(walls));
  log('wall0:', await page.evaluate(() => JSON.stringify((window.__OBS_CTX__?.features?.authoring?.getElements?.() ?? [])[0])));

  // FILLET: default radius must be the bigger one
  await run('FI');
  log('after FI  ->', await foot());
  await run('1.2');
  log('after 1.2 ->', await foot());

  // pick wall A near the corner end, then wall B near the corner end
  await page.mouse.click(...P(0.55, cy)); await page.waitForTimeout(700);
  log('after pick 1 ->', await foot());
  await page.mouse.click(...P(cx, 0.50)); await page.waitForTimeout(1800);
  log('after pick 2 ->', await foot());

  const arcs = await page.evaluate(() => {
    const els = (window.__OBS_CTX__?.features?.authoring?.getElements?.() ?? []);
    const out = [];
    for (const e of els) {
      const q = e.params || {};
      const h = Math.abs(q.arcHeight ?? 0);
      if (!h) continue;
      const sx = q.start?.[0], sz = q.start?.[1], ex = q.end?.[0], ez = q.end?.[1];
      const c = Math.hypot(ex - sx, ez - sz);
      out.push({ id: e.id, chord: +c.toFixed(4), arcHeight: +h.toFixed(4), radius: +(h / 2 + (c * c) / (8 * h)).toFixed(4) });
    }
    return out;
  });
  log('arcs:', JSON.stringify(arcs));
  await page.screenshot({ path: '/downloads/live-557-fillet.png', fullPage: false });
  log('screenshot saved');
} catch (e) {
  log('ERROR', e && e.message);
  try { await page.screenshot({ path: '/downloads/live-557-error.png' }); log('error screenshot saved'); } catch {}
} finally {
  await b.close();
}
