// Live check for the cancellable DWG read (PR #480): open the Drawing Editor,
// drop a real DWG, and record what the app loader was asked to show.
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const DWG = process.env.DWG ?? 'tests/fixtures/sample_2018.dwg';
const OUT = process.env.OUT ?? '/downloads';
const RATE = Number(process.env.RATE ?? 12);
const name = DWG.split('/').pop();
const b64 = readFileSync(DWG).toString('base64');
const r = { base: BASE, file: name };
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on('pageerror', (e) => (r.errors = r.errors ?? []).push(String(e).slice(0, 200)));
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('#obs-hero-3d', { timeout: 60000 });
  await page.click('#obs-hero-3d');
  await page.waitForFunction(() => !!(window).__OBS_CTX__, null, { timeout: 90000 });
  // Drawing Editor through the command palette, like a user opens it.
  const palette = page.locator('#obs-command-palette');
  const pinput = palette.locator('input');
  for (let i = 0; i < 8; i++) {
    if (!(await palette.isVisible())) await page.keyboard.press('Control+p');
    await page.waitForTimeout(300);
    if (await palette.isVisible()) break;
  }
  await pinput.fill('');
  await pinput.pressSequentially('Drawing Editor');
  await page.keyboard.press('Enter');
  await page.locator('[data-r=cv]').first().waitFor({ state: 'visible', timeout: 60000 });
  await page.evaluate(() => {
    const l = (window).__OBS_CTX__.features.appLoader;
    const ob = l.begin.bind(l), of = l.finish.bind(l);
    window.__probe = { begins: [], samples: [] };
    l.begin = (m, o) => { window.__probe.begins.push({ t: Math.round(performance.now()), msg: m, cancellable: !!(o && o.cancellable), hasOnCancel: !!(o && o.onCancel) }); return ob(m, o); };
    l.finish = () => { window.__probe.begins.push({ t: Math.round(performance.now()), ev: 'finish' }); return of(); };
    const tick = () => {
      const ov = document.getElementById('obs-app-loader');
      const btn = ov?.querySelector('button');
      const vis = !!ov && getComputedStyle(ov).display !== 'none';
      const cv = !!btn && getComputedStyle(btn).display !== 'none' && (btn.getBoundingClientRect().width > 0);
      const b = btn?.getBoundingClientRect();
      const last = window.__probe.samples[window.__probe.samples.length - 1];
      const s = `${vis ? 'overlay' : 'none'}/${cv ? 'cancel' : 'nocancel'}`;
      if (!last || last.s !== s) window.__probe.samples.push({ t: Math.round(performance.now()), s, label: (ov?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60), x: b ? Math.round(b.x + b.width / 2) : 0, y: b ? Math.round(b.y + b.height / 2) : 0 });
    };
    tick(); setInterval(tick, 50);
  });
  // Open the DWG through the editor's own import control (the real user path:
  // it calls readCadFile, which is where the cancellable overlay lives).
  // Slow the renderer (and its worker) so the read lasts long enough for a
  // real click to land mid-parse, the way a big DWG behaves on a real machine.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: RATE });
  await page.waitForTimeout(200);
  await page.locator('[data-r=importfile]').first().setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(b64, 'base64') });
  // Give the read time to appear, then screenshot whatever is on screen.
  let caught = null;
  for (let i = 0; i < 60 && !caught; i++) {
    caught = await page.evaluate(() => {
      const s = (window).__probe.samples.filter((x) => x.s.includes('cancel'));
      return s.length ? s[s.length - 1] : null;
    });
    if (!caught) await page.waitForTimeout(100);
  }
  r.caught = caught;
  // Click first (the read is short for small files), then screenshot.
  if (caught) { try { await page.mouse.click(caught.x, caught.y); r.clicked = true; } catch (e) { r.clickError = String(e).slice(0, 120); } }
  await page.screenshot({ path: `${OUT}/dwg-read-overlay.png`, timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(2500);
  r.final = await page.evaluate(() => ({
    begins: (window).__probe.begins,
    samples: (window).__probe.samples,
    overlay: (() => { const ov = document.getElementById('obs-app-loader'); return ov ? getComputedStyle(ov).display : 'absent'; })(),
    cmdHist: document.querySelector('[data-r=cmdhist]')?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 200) ?? null,
    bodyPointerEvents: document.body.style.pointerEvents || '(unset)',
  }));
  await page.screenshot({ path: `${OUT}/dwg-read-after.png`, timeout: 20000 }).catch(() => {});
} catch (e) { r.fatal = String(e).slice(0, 300); }
finally { console.log(JSON.stringify(r, null, 2)); await browser.close(); }
