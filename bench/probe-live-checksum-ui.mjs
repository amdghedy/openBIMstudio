import { chromium } from '@playwright/test';
const url = process.argv[2] || 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1400, height: 950 } });
const r = { toasts: [], logs: [] };
page.on('console', (m) => { const t = m.text(); if (/checksum|integrity|SAVE FAILED|Autosave/i.test(t)) r.logs.push(t.slice(0, 240)); });
try {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('#obs-create-project', { timeout: 60000 });
  await page.waitForTimeout(9000); // a real user reads the home screen first
  await page.fill('#obs-new-name', 'Checksum live probe');
  await page.click('#obs-create-project');
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.projects?.getCurrentProject?.(), null, { timeout: 45000 });
  await page.waitForTimeout(2500);
  r.created = await page.evaluate(() => window.__OBS_CTX__.features.projects.getCurrentProject()?.name ?? null);
  await page.locator('button.obs-ribbon__tab[data-tab="architecture"]').click();
  await page.waitForTimeout(500);
  await page.getByRole('button', { name: 'Wall', exact: true }).first().click();
  await page.waitForTimeout(700);
  const box = await page.evaluate(() => { const cs=[...document.querySelectorAll('canvas')].filter(c=>c.offsetWidth>200&&c.offsetHeight>200); cs.sort((a,b)=>b.offsetWidth*b.offsetHeight-a.offsetWidth*a.offsetHeight); const q=cs[0].getBoundingClientRect(); return {x:q.x,y:q.y,width:q.width,height:q.height}; });
  const cx = box.x+box.width/2, cy = box.y+box.height/2;
  await page.mouse.click(cx-120, cy); await page.waitForTimeout(350);
  await page.mouse.click(cx+120, cy); await page.waitForTimeout(350);
  await page.keyboard.press('Enter'); await page.waitForTimeout(600);
  await page.keyboard.press('Escape');
  for (let i = 0; i < 10; i++) {
    await page.waitForTimeout(3500);
    const t = await page.evaluate(() => [...document.querySelectorAll('.obs-toast-host > *')].map(e => (e.textContent || '').trim().slice(0, 200)));
    if (t.length) r.toasts.push({ at: i * 3.5, t });
  }
  r.final = await page.evaluate(() => ({ dirty: window.__OBS_CTX__?.features?.projects?.isDirty?.(), count: window.__OBS_CTX__?.features?.authoring?.getElementCount?.() }));
  r.toastTexts = [...new Set(r.toasts.flatMap(x => x.t))];
} catch (e) { r.error = String(e).slice(0, 300); } finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
