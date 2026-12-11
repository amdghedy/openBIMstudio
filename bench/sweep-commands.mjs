import { chromium } from '@playwright/test';
const URL = process.env.PROBE_URL || 'http://localhost:4173/';
const SKIP = /^(delete|clear|reset|remove|purge|wipe)/i;
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const ctx = await b.newContext({ viewport: { width: 1400, height: 900 } });
await ctx.addInitScript(() => {
  window.__toasts = [];
  window.addEventListener('obs-toast', (e) => { try { window.__toasts.push(String((e.detail && e.detail.message) || '')); } catch { /* */ } });
  window.__downloads = [];
  window.__mut = 0;
  document.addEventListener('DOMContentLoaded', () => {
    const mo = new MutationObserver((recs) => { for (const r of recs) window.__mut += r.addedNodes.length + r.removedNodes.length; });
    mo.observe(document.body, { childList: true, subtree: true });
  });
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    try { if (this.download) window.__downloads.push(this.download); } catch { /* */ }
    return click.apply(this, arguments);
  };
});
const page = await ctx.newPage();
const step = (m) => console.error('[step] ' + m + ' ' + new Date().toISOString().slice(11, 19));

const snap = () => page.evaluate(() => {
  const vis = (el) => {
    const cs = getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && el.getBoundingClientRect().width > 0;
  };
  const panels = [...document.querySelectorAll('[id^="obs-"]')]
    .filter((el) => vis(el) && el.getBoundingClientRect().height > 120)
    .map((el) => el.id).sort().join(',');
  // Any visible fixed-position overlay with a high z-index, whatever its id:
  // every modal and panel in this app is built that way.
  const overlays = [...document.querySelectorAll('body > div, body > section, body > dialog')]
    .filter((el) => {
      if (!vis(el)) return false;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return cs.position === 'fixed' && Number(cs.zIndex || 0) >= 1000 && r.width * r.height > 8000;
    })
    .map((el) => (el.id || el.className || 'anon')).sort().join('|');
  return { panels, overlays, toasts: (window.__toasts || []).length, downloads: (window.__downloads || []).length, len: document.body.innerHTML.length, mut: window.__mut || 0 };
});

const quiet = async () => {
  for (let i = 0; i < 2; i++) { await page.keyboard.press('Escape'); await page.waitForTimeout(80); }
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('[id$="-close"], [data-act="close"], #obs-command-palette')) {
      const cs = getComputedStyle(el);
      if (el.id === 'obs-command-palette') continue;
      if (cs.display !== 'none' && el.getBoundingClientRect().width > 0) { try { el.click(); } catch { /* */ } }
    }
  });
  await page.waitForTimeout(120);
};

const out = { total: 0, checked: 0, dead: [], error: null };
try {
  step('goto');
  await page.goto(URL, { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('[data-open3d]', { timeout: 120000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 90000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await page.waitForTimeout(1200);

  const cmds = await page.evaluate(() => window.__OBS_CTX__.features.commandPalette.list().map((c) => ({ id: c.id, label: c.label, category: c.category || '' })));  out.total = cmds.length;
  const from = Number(process.env.SWEEP_FROM || 0);
  const count = Number(process.env.SWEEP_COUNT || 60);
  const slice = cmds.slice(from, from + count);
  out.range = [from, from + slice.length];

  if (process.env.MODEL_IFC) {
    step('load-model');
    const fs = await import('node:fs');
    const text = fs.readFileSync(process.env.MODEL_IFC, 'utf8');
    // The app takes a dropped file on __OBS_CTX__.rightHost (same path the e2e
    // specs use in tests/e2e/georef-import.spec.ts).
    await page.evaluate(async (body) => {
      window.__toasts = [];
      const host = window.__OBS_CTX__.rightHost;
      const dt = new DataTransfer();
      dt.items.add(new File([body], 'model.ifc', { type: 'application/octet-stream' }));
      host.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, text);
    try {
      await page.waitForFunction(() => (window.__toasts || []).length > 0, null, { timeout: 60000 });
    } catch { /* no toast, keep going */ }
    await page.waitForTimeout(4000);
    out.loadToasts = await page.evaluate(() => (window.__toasts || []).slice(0, 4));
  }

  for (const c of slice) {
    if (SKIP.test(c.label)) { out.checked++; continue; }
    await quiet();
    const before = await snap();
    const err = await page.evaluate((id) => {
      try {
        const cmd = window.__OBS_CTX__.features.commandPalette.list().find((x) => x.id === id);
        if (!cmd || typeof cmd.run !== 'function') return 'no-run';
        cmd.run();
        return null;
      } catch (e) { return String(e).slice(0, 120); }
    }, c.id);
    await page.waitForTimeout(700);
    const after = await snap();
    const changed = after.panels !== before.panels || after.overlays !== before.overlays || after.toasts > before.toasts || after.downloads > before.downloads || Math.abs(after.len - before.len) > 3000 || (after.mut - before.mut) > 60;
    out.checked++;
    if (!changed || err) {
      out.dead.push({ id: c.id, label: c.label, category: c.category, err, panels: after.panels.slice(0, 100), toastDelta: after.toasts - before.toasts, dlDelta: after.downloads - before.downloads });
    }
  }
  step('done');
  console.log(JSON.stringify(out, null, 1));
} catch (e) {
  out.error = String(e).slice(0, 300);
  console.log(JSON.stringify(out, null, 1));
} finally {
  await b.close();
}
