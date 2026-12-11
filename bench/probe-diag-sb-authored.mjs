// Is the System Browser tree rendering at all? Draw an authored duct, open the
// panel, click its refresh button and read the tree host. If an authored system
// appears, renderTree works and the imported block is the suspect; if nothing
// appears, the panel itself is not rendering in this session.
import { chromium } from '@playwright/test';

const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 900 } });
const errs = [];
page.on('pageerror', (e) => errs.push(String(e && e.message ? e.message : e).slice(0, 300)));
const r = { base: BASE };
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.systemBrowser, null, { timeout: 90000 });
  await page.waitForTimeout(2000);
  r.out = await page.evaluate(async () => {
    const ctx = (window).__OBS_CTX__;
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const auth = ctx.features.authoring;
    const id = await auth.createElementByType('duct', { start: [0, 0], end: [8, 0], elevation: 3, thickness: 0.5, height: 0.3 });
    await sleep(1200);
    const handle = ctx.features.systemBrowser;
    handle.show();
    await sleep(1200);
    const panel = document.getElementById('obs-system-browser');
    const refreshBtn = panel?.querySelector('button');
    if (refreshBtn) refreshBtn.click();
    await sleep(4000);
    const host = panel?.lastElementChild;
    return {
      ductId: id,
      authoredCount: auth.getElements().length,
      hostChildren: host ? host.childElementCount : -1,
      text: (panel?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 500),
    };
  });
  r.pageErrors = errs;
  await page.screenshot({ path: '/downloads/sb-diag.png', timeout: 20000 }).catch(() => {});
} catch (e) {
  r.error = e instanceof Error ? e.message : String(e);
}
console.log(JSON.stringify(r, null, 2));
await b.close();
