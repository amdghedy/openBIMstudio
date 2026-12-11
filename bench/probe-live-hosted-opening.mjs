// #488 live check: Architecture -> Hosted Opening must write a real opening
// element into the model, cut its host wall, and survive save + reload.
import { chromium } from '@playwright/test';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 900 } });
const r = { base: BASE };
const els = () => page.evaluate(() => {
  const a = (window).__OBS_CTX__?.features?.authoring;
  return (a?.getElements?.() ?? []).map((e) => ({ id: e.id, type: e.type, hostId: e.hostId ?? null, w: e.params?.width, h: e.params?.height, sill: e.params?.sillHeight, off: e.params?.offsetAlongHost }));
});
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.authoring, null, { timeout: 90000 });
  await page.waitForTimeout(2500);

  await page.evaluate(() => (window).__OBS_CTX__.features.commandPalette.open());
  await page.waitForTimeout(400);
  await page.keyboard.type('New project', { delay: 25 });
  await page.waitForTimeout(500);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(900);
  const inp = page.locator('.obs-form-modal input').first();
  if (await inp.count()) { await inp.fill('opening probe'); await page.keyboard.press('Enter'); }
  await page.waitForTimeout(3500);

  // a wall to host the opening
  r.wallId = await page.evaluate(() => (window).__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [6, 0], height: 3, thickness: 0.2 }));
  await page.waitForTimeout(1500);
  r.before = await els();

  // the real UI entry point: Architecture ribbon tab -> Openings -> Hosted Opening
  r.cmd = await page.evaluate(() => {
    const tab = document.querySelector('[data-tab="architecture"]');
    tab?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const btns = [...document.querySelectorAll('button')].filter((b) => /^Hosted Opening$/i.test((b.textContent ?? '').trim()));
    if (!btns.length) return { found: false, tab: !!tab };
    btns[0].click();
    return { found: true, tab: !!tab, count: btns.length, title: btns[0].getAttribute('title') };
  });
  await page.waitForTimeout(1500);
  r.modal = await page.evaluate(() => {
    const m = document.querySelector('.obs-form-modal');
    if (!m) return { open: false };
    return {
      open: true,
      numbers: [...m.querySelectorAll('input[type="number"], input:not([type])')].length,
      selects: [...m.querySelectorAll('select')].length,
      submit: [...m.querySelectorAll('button')].map((x) => x.textContent?.trim()).filter(Boolean),
    };
  });
  // fill the number inputs in order: s, width, height, sill, wallH
  const nums = page.locator('.obs-form-modal input[type="number"], .obs-form-modal input:not([type])');
  const n = await nums.count();
  const vals = ['3', '1.2', '2.1', '0', '3'];
  for (let i = 0; i < Math.min(n, vals.length); i++) { await nums.nth(i).fill(vals[i]).catch(() => {}); }
  await page.locator('.obs-form-modal button').filter({ hasText: /Place Opening/i }).first().click({ timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(3000);
  r.afterPlace = await els();
  r.report = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('div')].filter((d) => /Opening Placed/.test(d.textContent ?? '') && d.querySelector('table, ul, dl'));
    return cards.length ? (cards[cards.length - 1].textContent ?? '').replace(/\s+/g, ' ').slice(0, 300) : null;
  });
  await page.screenshot({ path: '/downloads/hosted-opening.png', timeout: 20000 }).catch(() => {});

  await page.keyboard.press('Control+s');
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(1000);
    r.saveState = await page.evaluate(() => (window).__OBS_CTX__?.features?.projects?.getSaveState?.()?.state ?? null);
    if (r.saveState === 'saved') break;
  }
  await page.reload();
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.authoring, null, { timeout: 90000 });
  // the project auto-reopens; wait for it, not a fixed sleep
  for (let i = 0; i < 60; i++) {
    const pid = await page.evaluate(() => (window).__OBS_CTX__?.features?.projects?.getCurrentProject?.()?.id ?? null);
    if (pid) break;
    await page.waitForTimeout(500);
  }
  r.reopenedProject = await page.evaluate(() => (window).__OBS_CTX__?.features?.projects?.getCurrentProject?.()?.id ?? null);
  await page.waitForTimeout(3000);
  r.afterReload = await els();
} catch (e) {
  r.error = String(e);
} finally {
  await b.close();
}
console.log(JSON.stringify(r, null, 2));
