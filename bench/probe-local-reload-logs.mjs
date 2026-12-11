import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1280, height: 900 } });
let logs = [];
page.on('console', (m) => { logs.push(m.text().slice(0, 220)); });
const r = {};
const ctxProbe = () => page.evaluate(() => ({
  count: window.__OBS_CTX__?.features?.authoring?.getElementCount?.(),
  current: (() => { try { return window.__OBS_CTX__?.features?.projects?.getCurrentProject?.()?.name ?? null; } catch { return 'err'; } })(),
  keys: Object.keys(localStorage).filter(k => /^obs\./.test(k)),
}));
try {
  await page.goto('http://127.0.0.1:3000/', { waitUntil: 'domcontentloaded', timeout: 60000 });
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
  r.before = await ctxProbe();
  logs = [];
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 60000 });
  await page.waitForTimeout(9000);
  r.after = await ctxProbe();
  r.boot = logs.filter(t => /session-elements|element-store|published|reopen|project-crash/i.test(t)).slice(0, 40);
  r.allCount = logs.length;
  r.tail = logs.slice(-15);
} catch (e) { r.error = String(e).slice(0,300); } finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
