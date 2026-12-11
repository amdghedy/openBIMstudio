import { chromium } from '@playwright/test';
import fs from 'node:fs';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 950 }, acceptDownloads: true });
const r = {};
const panelState = () => page.evaluate(() => {
  const p = document.querySelector('.obs-sheets-panel');
  if (!p) return null;
  return {
    display: getComputedStyle(p).display,
    rows: p.querySelectorAll('.obs-sheets__tb-row').length,
    text: (p.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 160),
  };
});
try {
  await page.goto('http://127.0.0.1:3000/', { waitUntil: 'load', timeout: 60000 });
  // The boot is slow in this sandbox (~25 s): wait for the real landing CTA.
  await page.waitForSelector('[data-open3d]', { timeout: 90000 });
  await page.evaluate(() => { document.querySelector('[data-open3d]').click(); });
  await page.waitForFunction(() => {
    const h = document.querySelector('.obs-home');
    return !h || !h.classList.contains('is-open');
  }, null, { timeout: 60000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 60000 });

  // Open the Sheets panel from the ribbon: View tab -> "Sheet", then the toolbox labels.
  r.opened = await page.evaluate(() => {
    const clickByText = (re) => {
      const c = [...document.querySelectorAll('.obs-ribbon button, .obs-ribbon [role="button"], .obs-ribbon__tabs *')]
        .filter((e) => re.test(((e.getAttribute('title') || e.textContent || '').trim())));
      if (!c.length) return false;
      c[0].click();
      return (c[0].getAttribute('title') || c[0].textContent || '').trim();
    };
    const tries = [];
    const view = clickByText(/^view$/i);
    if (view) tries.push('tab:' + view);
    const sheet = clickByText(/^sheet$/i);
    if (sheet) tries.push('btn:' + sheet);
    return tries.join(' | ') || 'nothing clicked';
  });
  await page.waitForTimeout(1200);
  await page.waitForFunction(() => {
    const p = document.querySelector('.obs-sheets-panel');
    return !!p && getComputedStyle(p).display !== 'none';
  }, null, { timeout: 20000 }).catch(() => {});
  r.panelOpen = await panelState();
  if (!r.panelOpen || r.panelOpen.display === 'none') {
    r.fallback = await page.evaluate(() => {
      const c = [...document.querySelectorAll('button, [role="button"]')].filter((e) => /^sheets?(\s*\/\s*documentation)?$/i.test(((e.getAttribute('title') || e.textContent || '').trim())));
      if (!c.length) return 'no sheets control in DOM';
      c[0].click();
      return 'clicked ' + ((c[0].getAttribute('title') || c[0].textContent || '').trim());
    });
    await page.waitForTimeout(1200);
    r.panelOpen = await panelState();
  }
  if (!r.panelOpen || r.panelOpen.display === 'none') { console.log(JSON.stringify(r, null, 1)); await b.close(); process.exit(0); }

  // A fresh session has no sheets; the title block editor lives on the active sheet.
  await page.evaluate(() => { document.querySelector('.obs-sheets-panel [data-act="new"]')?.click(); });
  await page.waitForSelector('.obs-sheets__tb', { timeout: 15000 });
  await page.evaluate(() => {
    const d = document.querySelector('.obs-sheets__tb');
    if (d && d.tagName === 'DETAILS' && !d.open) d.querySelector('summary')?.click();
  });
  await page.waitForTimeout(400);
  r.editor = await page.evaluate(() => ({
    rows: document.querySelectorAll('.obs-sheets__tb-row').length,
    labels: [...document.querySelectorAll('.obs-sheets__tb-label')].map((i) => i.value),
    values: [...document.querySelectorAll('.obs-sheets__tb-value')].map((i) => i.value),
    disabled: [...document.querySelectorAll('.obs-sheets__tb-value')].filter((i) => i.disabled).map((i) => i.getAttribute('aria-label')),
    notes: [...document.querySelectorAll('.obs-sheets__tb-note')].map((n) => n.textContent),
  }));
  await page.screenshot({ path: '/downloads/titleblock-editor.png' });

  // Edit the Project field and the Drawn field, committing with a change event.
  r.edit = await page.evaluate(() => {
    const labels = [...document.querySelectorAll('.obs-sheets__tb-label')];
    const set = (label, value) => {
      const i = labels.findIndex((l) => (l.value || '').trim().toLowerCase() === label);
      if (i < 0) return null;
      const val = document.querySelectorAll('.obs-sheets__tb-value')[i];
      val.focus(); val.value = value;
      val.dispatchEvent(new Event('change', { bubbles: true }));
      return i;
    };
    return { project: set('project', 'AL NOOR TOWER'), drawn: set('drawn', 'A. RAHEM') };
  });
  await page.waitForTimeout(900);
  r.afterEdit = await page.evaluate(() => {
    let stored = null;
    try {
      const raw = JSON.parse(localStorage.getItem('obs.sheets.v1') || '{}');
      stored = ((raw.titleblocks || [])[0]?.fields || []).map((f) => `${f.label}=${f.value}`);
    } catch { stored = 'parse-error'; }
    return { stored, inputs: [...document.querySelectorAll('.obs-sheets__tb-value')].map((i) => i.value) };
  });
  await page.screenshot({ path: '/downloads/titleblock-edited.png' });

  // Print proof: export the sheet SVG and look for the edited value.
  const dl = page.waitForEvent('download', { timeout: 25000 }).catch(() => null);
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('.obs-sheets-panel [data-act]')].find((e) => e.dataset.act === 'export');
    btn?.click();
  });
  const download = await dl;
  if (download) {
    const p = '/tmp/sheet-export.svg';
    await download.saveAs(p);
    const svg = fs.readFileSync(p, 'utf8');
    r.exported = {
      path: p,
      bytes: svg.length,
      hasProject: svg.includes('AL NOOR TOWER'),
      hasDrawn: svg.includes('A. RAHEM'),
      projectLine: (svg.match(/<text[^>]*>[^<]*AL NOOR TOWER[^<]*<\/text>/g) || []).slice(0, 2),
    };
  } else { r.exported = 'no download event'; }
} catch (e) { r.error = String(e).slice(0, 300); } finally { console.log(JSON.stringify(r, null, 1)); await b.close(); }
