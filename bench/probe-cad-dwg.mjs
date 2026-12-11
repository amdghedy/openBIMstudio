import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
const URL = process.env.PROBE_URL || 'http://127.0.0.1:3000/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const out = {};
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
  out.editor = await page.evaluate(() => {
    const root = document.querySelector('.obs-cad-editor, #obs-cad-editor, .obs-cad-viewer, [class*="cad-editor"]');
    return { found: !!root, cls: root ? root.className : null, bodyClasses: [...document.body.querySelectorAll('[class*="cad"]')].slice(0, 6).map((e) => e.className) };
  });
  out.dwgBits = await page.evaluate(() => {
    const hits = [];
    for (const el of document.querySelectorAll('button,a,[role=button],li,div[data-c],div[data-a]')) {
      const t = (el.textContent || '').trim();
      const attrs = [...el.attributes].map((a) => `${a.name}=${a.value}`).join(' ');
      if (/dwg/i.test(t) || /dwg/i.test(attrs)) hits.push({ tag: el.tagName, text: t.slice(0, 40), attrs: attrs.slice(0, 160) });
    }
    return hits.slice(0, 12);
  });
  out.fileMenu = await page.evaluate(() => {
    const els = [...document.querySelectorAll('button,div,span')].filter((e) => /^(File|Export|Save as)$/i.test((e.textContent || '').trim()) && e.children.length === 0);
    return els.slice(0, 8).map((e) => ({ tag: e.tagName, text: (e.textContent || '').trim(), cls: e.className }));
  });
  await page.screenshot({ path: '/downloads/cad-editor.png' });
} catch (e) { out.error = String(e && e.message || e).slice(0, 300); }
console.log(JSON.stringify(out, null, 1).slice(0, 3000));
await b.close();
