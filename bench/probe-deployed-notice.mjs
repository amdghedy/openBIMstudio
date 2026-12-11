import { chromium } from '@playwright/test';
const ctx = await chromium.launchPersistentContext('/tmp/obs-profile-notice-dep', { args: ['--use-gl=swiftshader'], viewport: { width: 1280, height: 860 } });
const page = ctx.pages()[0] || await ctx.newPage();
const r = {};
const sample = () => page.evaluate(() => {
  const el = document.getElementById('obs-session-restore-notice');
  return { notice: !!el, text: el?.textContent ?? null, count: window.__OBS_CTX__?.features?.authoring?.getElementCount?.() ?? null };
}).catch(() => null);
const watch = async (ms) => {
  const t0 = Date.now(); const out = []; let shot = false;
  while (Date.now() - t0 < ms) {
    const s = await sample();
    if (s) {
      out.push({ at: Math.round((Date.now() - t0) / 100) / 10, notice: s.notice, count: s.count });
      if (s.notice && !shot) { shot = true; await page.screenshot({ path: '/downloads/session-restore-notice.png' }).catch(() => {}); }
    }
    await page.waitForTimeout(300);
  }
  return out;
};
try {
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.authoring?.createElementByType, null, { timeout: 90000 });
  await page.waitForTimeout(14000);
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [5, 0], height: 3, thickness: 0.2 }); });
  await page.waitForTimeout(4000);
  r.mirrorKeys = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('obs.session')));
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'commit', timeout: 60000 });
  const first = await watch(34000);
  r.withMirror = { firstNoticeAt: first.find((s) => s.notice)?.at ?? null, lastNoticeAt: [...first].reverse().find((s) => s.notice)?.at ?? null, firstCountAt: first.find((s) => (s.count ?? 0) > 0)?.at ?? null, samples: first.filter((_, i) => i % 4 === 0) };
  // Second phase: no mirror at all -> the notice must never appear.
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('obs.session')) localStorage.removeItem(k); });
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'commit', timeout: 60000 });
  const second = await watch(9000);
  r.withoutMirror = { anyNotice: second.some((s) => s.notice), samples: second.filter((_, i) => i % 6 === 0) };
} catch (e) { r.error = String(e).slice(0, 250); } finally { console.log(JSON.stringify({ withMirror: { firstNoticeAt: r.withMirror?.firstNoticeAt, lastNoticeAt: r.withMirror?.lastNoticeAt, firstCountAt: r.withMirror?.firstCountAt }, withoutMirror: { anyNotice: r.withoutMirror?.anyNotice }, mirrorKeys: r.mirrorKeys, error: r.error }, null, 2)); await ctx.close(); }
