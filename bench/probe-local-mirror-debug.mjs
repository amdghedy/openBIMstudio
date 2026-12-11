import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1280, height: 900 } });
const r = {}; const logs = [];
page.on('console', (m) => { const t = m.text(); if (/session-elements|mirror/i.test(t)) logs.push(t.slice(0, 200)); });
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
  const cx = box.x + box.width/2, cy = box.y + box.height/2;
  await page.mouse.click(cx-120, cy); await page.waitForTimeout(350);
  await page.mouse.click(cx+120, cy); await page.waitForTimeout(350);
  await page.keyboard.press('Enter'); await page.waitForTimeout(600);
  await page.keyboard.press('Escape'); await page.waitForTimeout(2500);
  r.afterDraw = await page.evaluate(() => ({
    count: window.__OBS_CTX__?.features?.authoring?.getElementCount?.(),
    serializeLen: (() => { try { return window.__OBS_CTX__?.features?.authoring?.getElements?.()?.length ?? null; } catch { return 'err'; } })(),
    keys: Object.keys(localStorage).filter((k) => k.startsWith('obs.session')),
    mirror: (() => { const raw = localStorage.getItem('obs.session.elements.v1'); return raw ? raw.length : null; })(),
    dirty: window.__OBS_CTX__?.features?.projects?.isDirty?.(),
    current: (() => { try { return window.__OBS_CTX__.features.projects.getCurrentProject()?.name ?? null; } catch { return 'err'; } })(),
  }));
  r.logsBefore = logs.slice(-5);
  await page.waitForTimeout(2500);
  r.mirrorAfterWait = await page.evaluate(() => { const raw = localStorage.getItem('obs.session.elements.v1'); return raw ? raw.length : null; });
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 60000 });
  await page.waitForTimeout(7000);
  r.afterReload = await page.evaluate(() => ({
    count: window.__OBS_CTX__?.features?.authoring?.getElementCount?.(),
    mirror: (() => { const raw = localStorage.getItem('obs.session.elements.v1'); return raw ? raw.length : null; })(),
  }));
  r.logsAfter = logs.slice(-8);
} catch (e) { r.error = String(e).slice(0, 200); } finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
