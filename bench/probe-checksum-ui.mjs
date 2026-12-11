import { chromium } from '@playwright/test';
const url = process.argv[2] || 'http://127.0.0.1:3000/';
const ctx = await chromium.launchPersistentContext('/tmp/obs-profile-cksum', { args: ['--use-gl=swiftshader'], viewport: { width: 1400, height: 950 } });
const page = ctx.pages()[0] || await ctx.newPage();
const r = { toasts: [], errors: [] };
page.on('console', (m) => { const t = m.text(); if (/checksum|integrity|SAVE FAILED/i.test(t)) r.errors.push(t.slice(0, 200)); });
try {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('#obs-create-project', { timeout: 60000 });
  await page.waitForTimeout(9000);
  await page.fill('.obs-home input', 'Checksum UI probe').catch(() => {});
  await page.click('#obs-create-project');
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.projects?.getCurrentProject?.(), null, { timeout: 30000 });
  await page.waitForTimeout(2000);
  await page.locator('button.obs-ribbon__tab[data-tab="architecture"]').click();
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: 'Wall', exact: true }).first().click();
  await page.waitForTimeout(600);
  const box = await page.evaluate(() => { const cs=[...document.querySelectorAll('canvas')].filter(c=>c.offsetWidth>200&&c.offsetHeight>200); cs.sort((a,b)=>b.offsetWidth*b.offsetHeight-a.offsetWidth*a.offsetHeight); const q=cs[0].getBoundingClientRect(); return {x:q.x,y:q.y,width:q.width,height:q.height}; });
  const cx = box.x+box.width/2, cy = box.y+box.height/2;
  await page.mouse.click(cx-120, cy); await page.waitForTimeout(300);
  await page.mouse.click(cx+120, cy); await page.waitForTimeout(300);
  await page.keyboard.press('Enter'); await page.waitForTimeout(500);
  await page.keyboard.press('Escape');
  for (let i = 0; i < 8; i++) {
    await page.waitForTimeout(4000);
    const t = await page.evaluate(() => [...document.querySelectorAll('.obs-toast-host > *')].map(e => (e.textContent || '').slice(0, 200)));
    r.toasts.push({ at: i * 4, t });
  }
  r.final = await page.evaluate(() => ({ dirty: window.__OBS_CTX__?.features?.projects?.isDirty?.(), count: window.__OBS_CTX__?.features?.authoring?.getElementCount?.() }));
  r.toastTexts = [...new Set(r.toasts.flatMap(x => x.t))];
} catch (e) { r.error = String(e).slice(0, 300); } finally { console.log(JSON.stringify(r, null, 2)); await ctx.close(); }
