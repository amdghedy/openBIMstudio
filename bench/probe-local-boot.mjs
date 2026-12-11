import { chromium } from '@playwright/test';
const mode = process.argv[2] || 'setup';
const dir = '/tmp/obs-profile-boot';
const ctx = await chromium.launchPersistentContext(dir, { args: ['--use-gl=swiftshader'], viewport: { width: 1280, height: 900 } });
const page = ctx.pages()[0] || await ctx.newPage();
let logs = [];
page.on('console', (m) => logs.push(m.text().slice(0, 240)));
const r = {};
const snap = () => page.evaluate(() => ({
  count: window.__OBS_CTX__?.features?.authoring?.getElementCount?.(),
  current: (() => { try { return window.__OBS_CTX__?.features?.projects?.getCurrentProject?.()?.name ?? null; } catch { return 'err'; } })(),
  health: (() => { try { return JSON.parse(localStorage.getItem('obs.boot.health.v1') || 'null'); } catch { return 'unparseable'; } })(),
}));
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
    r.before = await snap();
    r.mirrorBytes = await page.evaluate(() => (localStorage.getItem('obs.session.elements.v1') || '').length);
  }
  logs = [];
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 60000 });
  await page.waitForTimeout(10000);
  r.after = await snap();
  const steps = (r.after.health?.steps || r.after.health || []);
  r.healthShape = Array.isArray(steps) ? steps.map(s => `${s.name || s.id}:${s.status || s.ok}`) : Object.keys(r.after.health || {});
  r.sessionLogs = logs.filter(t => /session-elements/.test(t));
  r.tocAll = logs.filter(t => t.includes('[TOC boot]')).map(t => t.replace('[TOC boot] ','').slice(0,60));
  r.errorLogs = logs.filter(t => /error|failed|abort/i.test(t)).slice(0, 8);
} catch (e) { r.error = String(e).slice(0, 300); } finally { console.log(JSON.stringify(r, null, 2)); await ctx.close(); }
