import { chromium } from '@playwright/test';
const URL = process.env.PROBE_URL || 'http://localhost:4173/';
const KEYWORDS = (process.env.SWEEP_KEYWORDS || 'project,sheet,drawing,revision,team,issue,activity,transmittal,collab,ai ,publish,export,print,markup,review,clash,bcf,cost,workload,brief,share,link').split(',');
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const ctx = await b.newContext({ viewport: { width: 1400, height: 900 } });
await ctx.addInitScript(() => {
  window.__toasts = [];
  window.addEventListener('obs-toast', (e) => { try { window.__toasts.push(String(e.detail && e.detail.message || '')); } catch { /* */ } });
  window.__downloads = [];
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    try { if (this.download) window.__downloads.push(this.download); } catch { /* */ }
    return click.apply(this, arguments);
  };
});
const page = await ctx.newPage();
const step = (m) => console.error('[step] ' + m + ' ' + new Date().toISOString().slice(11, 19));

const snapshot = () => page.evaluate(() => {
  const vis = (el) => {
    const cs = getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && el.getBoundingClientRect().width > 0;
  };
  const panels = [...document.querySelectorAll('[id^="obs-"]')]
    .filter((el) => el.id !== 'obs-command-palette' && vis(el) && (el.getBoundingClientRect().height > 120))
    .map((el) => el.id).sort();
  return {
    panels: panels.join(','),
    toasts: (window.__toasts || []).length,
    downloads: (window.__downloads || []).length,
    len: document.body.innerHTML.length,
  };
});

const closeEverything = async () => {
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(120);
  }
  await page.evaluate(() => {
    for (const sel of ['#obs-command-palette [data-act="close"]', '[id$="-close"]', '[data-act="close"]']) {
      for (const el of document.querySelectorAll(sel)) {
        const cs = getComputedStyle(el);
        if (cs.display !== 'none' && el.getBoundingClientRect().width > 0) { el.click(); break; }
      }
    }
  });
  await page.waitForTimeout(200);
};

const out = { commands: 0, checked: [], dead: [], error: null };
try {
  step('goto');
  await page.goto(URL, { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('[data-open3d]', { timeout: 120000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 90000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await page.waitForTimeout(1500);

  step('list');
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.waitForTimeout(600);
  const labels = await page.evaluate(() => [...document.querySelectorAll('#obs-command-palette [style*="cursor:pointer"], #obs-command-palette div')]
    .map((el) => (el.textContent || '').trim())
    .filter((t) => t.length > 3 && t.length < 90 && /^[A-Za-z]/.test(t)));
  const uniq = [...new Set(labels)];
  out.commands = uniq.length;
  if (process.env.SWEEP_ONLY_LIST) {
    out.labels = uniq;
    console.log(JSON.stringify(out, null, 1));
    await b.close();
    process.exit(0);
  }
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  const targets = uniq.filter((l) => KEYWORDS.some((k) => l.toLowerCase().includes(k.trim().toLowerCase())));
  out.targetCount = targets.length;

  for (const label of targets) {
    await closeEverything();
    const before = await snapshot();
    await page.keyboard.press('Control+p');
    await page.waitForSelector('#obs-command-palette input', { timeout: 15000 });
    await page.fill('#obs-command-palette input', label.slice(0, 40));
    await page.waitForTimeout(500);
    let clicked = false;
    try {
      await page.locator('#obs-command-palette >> text=' + label.split(' ').slice(0, 3).join(' ')).first().click({ timeout: 2500 });
      clicked = true;
    } catch {
      try { await page.keyboard.press('Enter'); clicked = true; } catch { /* */ }
    }
    await page.waitForTimeout(900);
    const after = await snapshot();
    const changed = after.panels !== before.panels || after.toasts > before.toasts || after.downloads > before.downloads || Math.abs(after.len - before.len) > 1500;
    const rec = { label, clicked, changed, panels: after.panels.slice(0, 120), toasts: after.toasts - before.toasts, downloads: after.downloads - before.downloads };
    out.checked.push(rec);
    if (!changed) out.dead.push(rec);
  }
  step('done');
  console.log(JSON.stringify(out, null, 1));
} catch (e) {
  out.error = String(e).slice(0, 300);
  console.log(JSON.stringify(out, null, 1));
} finally {
  await b.close();
}
