import { chromium } from '@playwright/test';
const mode = process.argv[2] || 'setup';
const ctx = await chromium.launchPersistentContext('/tmp/obs-profile-early', { args: ['--use-gl=swiftshader'], viewport: { width: 1280, height: 900 } });
const page = ctx.pages()[0] || await ctx.newPage();
const logs = [];
page.on('console', (m) => logs.push({ t: Date.now(), s: m.text().slice(0, 200) }));
const r = { timeline: [] };
try {
  await page.goto('http://127.0.0.1:3000/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  if (mode === 'setup') {
    await page.waitForSelector('.obs-workspace-card[data-workspace="authoring"]', { timeout: 60000 });
    await page.locator('.obs-workspace-card[data-workspace="authoring"]').click();
    await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 60000 });
    await page.waitForTimeout(2500);
    await page.locator('button.obs-ribbon__tab[data-tab="architecture"]').click();
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: 'Wall', exact: true }).first().click();
    await page.waitForTimeout(700);
    const box = await page.evaluate(() => { const cs=[...document.querySelectorAll('canvas')].filter(c=>c.offsetWidth>200&&c.offsetHeight>200); cs.sort((a,b)=>b.offsetWidth*b.offsetHeight-a.offsetWidth*a.offsetHeight); const q=cs[0].getBoundingClientRect(); return {x:q.x,y:q.y,width:q.width,height:q.height}; });
    const cx = box.x+box.width/2, cy = box.y+box.height/2;
    await page.mouse.click(cx-120, cy); await page.waitForTimeout(350);
    await page.mouse.click(cx+120, cy); await page.waitForTimeout(350);
    await page.keyboard.press('Enter'); await page.waitForTimeout(3000);
    r.beforeCount = await page.evaluate(() => window.__OBS_CTX__?.features?.authoring?.getElementCount?.());
    r.mirrorBytes = await page.evaluate(() => (localStorage.getItem('obs.session.elements.v1') || '').length);
    r.lastProject = await page.evaluate(() => localStorage.getItem('obs.projects.lastId'));
  }
  logs.length = 0;
  const t0 = Date.now();
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  // Poll from the first moment the app exposes its context.
  let firstSeenAt = null;
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(500);
    const c = await page.evaluate(() => { try { return window.__OBS_CTX__?.features?.authoring?.getElementCount?.() ?? null; } catch { return null; } });
    if (i % 4 === 0) r.timeline.push({ ms: Date.now() - t0, count: c });
    if (c === 1 && firstSeenAt === null) firstSeenAt = Date.now() - t0;
    if (firstSeenAt !== null && i > 12) break;
  }
  r.restoredAtMs = firstSeenAt;
  r.finalCount = await page.evaluate(() => window.__OBS_CTX__?.features?.authoring?.getElementCount?.());
  r.mirrorAfter = await page.evaluate(() => (localStorage.getItem('obs.session.elements.v1') || '').length);
  r.logs = logs.filter(l => /session-elements|session-mirror/.test(l.s)).map(l => `${l.t - t0}ms ${l.s}`);
} catch (e) { r.error = String(e).slice(0, 300); } finally { console.log(JSON.stringify(r, null, 2)); await ctx.close(); }
