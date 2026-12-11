// Phase 3 item 4/5 live check: does the deployed app list its dedicated
// workers and release them on demand? Imports a real IFC, runs a clash test
// (which spawns the clash worker), then opens the Performance panel through
// the command palette and reads the Background workers block.
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const IFC = process.env.IFC ?? 'bench/fixtures/large.ifc';
const OUT = process.env.OUT ?? '/downloads';
const name = IFC.split('/').pop();
const b64 = readFileSync(IFC).toString('base64');
const r = { base: BASE, file: name };

const openPanel = async (page) => {
  // Real UI path first: the palette command the user would type.
  await page.evaluate(() => (window).__OBS_CTX__?.features?.commandPalette?.open?.());
  await page.waitForTimeout(500);
  await page.keyboard.type('streaming', { delay: 30 });
  await page.waitForTimeout(600);
  const first = await page.evaluate(() => {
    const items = [...document.querySelectorAll('[role="option"], .obs-palette-item, li, button')]
      .map((e) => (e.textContent || '').replace(/\s+/g, ' ').trim())
      .filter((t) => /streaming|memory budget/i.test(t));
    return items[0] ?? null;
  });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1500);
  let opened = await page.evaluate(() => !!document.getElementById('obs-streaming-modal'));
  if (!opened) {
    // Fallback: run the same registered command object the palette would run.
    opened = await page.evaluate(() => {
      const cmd = (window).__OBS_CTX__?.features?.commandPalette?.list?.()
        ?.find((c) => c.id === 'view.streaming_optimizer');
      if (!cmd) return false;
      cmd.run();
      return !!document.getElementById('obs-streaming-modal');
    });
    await page.waitForTimeout(800);
  }
  const state = await page.evaluate(() => {
    const box = document.getElementById('obs-stream-workers');
    const btn = document.getElementById('obs-stream-workers-release');
    return {
      panelOpen: !!document.getElementById('obs-streaming-modal'),
      workersText: (box?.innerText ?? '').replace(/\s+/g, ' ').trim(),
      releaseButton: btn ? btn.textContent.trim() : null,
    };
  });
  state.paletteFirstResult = first;
  state.openedViaPaletteEnter = !!opened;
  return state;
};


// Re-run the panel's own command so the overlay is re-appended and lands on
// top of whatever view the import switched to (the DWG drop opens the CAD
// editor, which otherwise covers it).
const bringPanelToFront = async (page) => {
  await page.evaluate(() => {
    const cmd = (window).__OBS_CTX__?.features?.commandPalette?.list?.()
      ?.find((c) => c.id === 'view.streaming_optimizer');
    cmd?.run();
  });
  await page.waitForTimeout(900);
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.fragments, null, { timeout: 90000 });

  await page.evaluate(({ b64, name }) => {
    const bin = atob(b64); const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const dt = new DataTransfer();
    dt.items.add(new File([arr], name, { type: 'application/octet-stream' }));
    (window).__OBS_CTX__.rightHost.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, { b64, name });
  for (let i = 0; i < 240; i++) {
    const s = await page.evaluate(() => (window).__OBS_CTX__?.fragments?.list?.size ?? 0);
    if (s > 0) break;
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(1500);
  r.models = await page.evaluate(() => (window).__OBS_CTX__?.fragments?.list?.size ?? 0);

  // 1. Before any worker has been spawned the block must say so.
  r.beforeRun = await openPanel(page);
  await page.screenshot({ path: `${OUT}/workers-1-empty.png`, timeout: 20000 }).catch(() => {});

  // 2. A real user path that spawns a dedicated worker: drop a DWG (the CAD
  //    link reader worker) or, if that route does not take it, a STEP (solid
  //    reader worker).
  const dropFile = async (filePath, mime) => {
    const b64f = readFileSync(filePath).toString('base64');
    const nm = filePath.split('/').pop();
    await page.evaluate(({ b, n, m }) => {
      const bin = atob(b); const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const dt = new DataTransfer();
      dt.items.add(new File([arr], n, { type: m }));
      (window).__OBS_CTX__.rightHost.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, { b: b64f, n: nm, m: mime });
    return nm;
  };
  const readWorkers = () => page.evaluate(() => {
    const box = document.getElementById('obs-stream-workers');
    return (box?.innerText ?? '').replace(/\s+/g, ' ').trim();
  });

  const candidates = [
    [process.env.DWG ?? 'tests/fixtures/sample_2018.dwg', 'application/octet-stream'],
    [process.env.STEP ?? 'tests/fixtures/solids/cube-mm.step', 'application/octet-stream'],
  ];
  for (const [file, mime] of candidates) {
    try {
      r.dropped = await dropFile(file, mime);
    } catch (e) { r.dropError = String(e); continue; }
    for (let i = 0; i < 60; i++) {
      await page.waitForTimeout(500);
      const st = await readWorkers();
      if (/reader/i.test(st) || /Clash detection/i.test(st)) { r.duringRun = st; break; }
    }
    if (r.duringRun) break;
  }
  await bringPanelToFront(page);
  r.afterReopen = await readWorkers();
  await page.screenshot({ path: `${OUT}/workers-2-spawned.png`, timeout: 20000 }).catch(() => {});

  // 3. Release it on demand and read what the panel says.
  const clicked = await page.evaluate(() => {
    const btn = document.getElementById('obs-stream-workers-release');
    if (!btn) return false;
    btn.click();
    return true;
  });
  await page.waitForTimeout(1500);
  r.release = {
    clicked,
    message: await page.evaluate(() => document.getElementById('obs-stream-msg')?.textContent ?? null),
    workersAfter: await page.evaluate(() => (document.getElementById('obs-stream-workers')?.innerText ?? '').replace(/\s+/g, ' ').trim()),
  };
  await bringPanelToFront(page);
  r.afterRelease = await readWorkers();
  await page.screenshot({ path: `${OUT}/workers-3-released.png`, timeout: 20000 }).catch(() => {});
} catch (e) {
  r.error = String(e);
  await page.screenshot({ path: `${OUT}/workers-error.png`, timeout: 20000 }).catch(() => {});
} finally {
  await browser.close();
}
console.log(JSON.stringify(r, null, 2));
