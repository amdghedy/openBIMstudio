// #501 live check: the app's Feature Status table must state what the family
// geometry code and tests now do (a void really cuts a composed group), not the
// pre-fae0dc1f claim that voids do not cut.
import { chromium } from '@playwright/test';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 900 } });
const r = { base: BASE };
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features, null, { timeout: 90000 });
  await page.waitForTimeout(2500);
  r.opened = await page.evaluate(() => {
    const api = (window).__OBS_CTX__.features.userInterfaceMenu;
    if (!api) return { ok: false, why: 'no menu api' };
    api.toggle(document.body);
    return { ok: true };
  });
  await page.waitForTimeout(600);
  r.clicked = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('div')].filter((d) => /Feature Status/.test(d.textContent || ''));
    const row = rows.sort((a, b) => (a.textContent || '').length - (b.textContent || '').length)[0];
    if (!row) return { ok: false };
    row.click();
    return { ok: true, text: (row.textContent || '').trim().slice(0, 40) };
  });
  await page.waitForTimeout(2500);
  r.dialog = await page.evaluate(() => {
    const body = document.body.innerText;
    const start = body.indexOf('Feature status');
    return start < 0 ? null : body.slice(start, start + 20000);
  });
  const text = r.dialog || '';
  r.hasStaleVoidClaim = /Void does not cut/i.test(text);
  r.hasVoidCutsComposed = /void cuts only inside a composed group/i.test(text);
  r.geometryRow = (text.split('\n').find((l) => /family geometry kinds/i.test(l)) || '').slice(0, 300);
  r.nestedRow = (text.split('\n').find((l) => /family nested arrays/i.test(l)) || '').slice(0, 300);
  await page.screenshot({ path: '/downloads/feature-status.png', timeout: 20000 }).catch(() => {});
} catch (e) { r.error = String(e); }
finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
