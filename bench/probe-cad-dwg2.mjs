import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
const URL = process.env.PROBE_URL || 'http://127.0.0.1:3000/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const out = { downloads: [] };
page.on('download', (d) => out.downloads.push(d.suggestedFilename()));
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('[data-open3d]', { timeout: 120000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 90000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await page.waitForTimeout(1500);
  const bytes = [...readFileSync('tests/fixtures/dxf-corpus/entities_rich.dxf')];
  await page.evaluate(async ({ bytes, name }) => {
    const host = window.__OBS_CTX__.rightHost;
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(bytes).buffer], name, { type: 'application/octet-stream' }));
    host.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, { bytes, name: 'entities_rich.dxf' });
  await page.waitForTimeout(9000);
  const input = page.locator('input[placeholder*="Type a command"]').first();
  out.inputVisible = await input.isVisible().catch(() => false);
  await input.click({ timeout: 5000 }).catch((e) => { out.clickErr = String(e).slice(0, 120); });
  await page.keyboard.type('DWGSAVE', { delay: 30 });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(9000);
  out.modals = await page.evaluate(() => [...document.querySelectorAll('.obs-form-modal, .obs-form-modal-overlay, [class*="modal"]')].map((e) => ({ cls: e.className, text: (e.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 160) })).slice(0, 5));
  out.logTail = await page.evaluate(() => {
    const el = [...document.querySelectorAll('div,pre')].filter((e) => /Command:|DWG|DXF/i.test(e.textContent || '') && (e.textContent || '').length < 400);
    return el.slice(-2).map((e) => (e.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 240));
  });
  await page.screenshot({ path: '/downloads/cad-dwgsave.png' });
} catch (e) { out.error = String(e && e.message || e).slice(0, 200); }
console.log(JSON.stringify(out, null, 1).slice(0, 2000));
await b.close();
