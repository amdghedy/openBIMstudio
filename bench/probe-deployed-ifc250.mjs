import { chromium } from '@playwright/test';
import fs from 'node:fs';
const file = process.argv[2] || '/tmp/ifcbig/geo-130mb.ifc';
const out = '/tmp/ifcbig/deployed250.log';
fs.writeFileSync(out, '');
const log = (s) => fs.appendFileSync(out, `${new Date().toISOString().slice(11, 19)} ${s}\n`);
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1400, height: 950 } });
page.on('console', (m) => log(`C ${m.type()} ${m.text().slice(0, 200)}`));
page.on('pageerror', (e) => log('PAGEERROR ' + String(e).slice(0, 200)));
page.on('crash', () => log('PAGE CRASH'));
try {
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.importer?.loadIfcFiles, null, { timeout: 180000 });
  await page.waitForTimeout(8000);
  log('mem before: ' + JSON.stringify(await page.evaluate(() => ({ heap: performance.memory?.usedJSHeapSize, limit: performance.memory?.jsHeapSizeLimit }))));
  await page.evaluate(() => { const i = document.createElement('input'); i.type = 'file'; i.id = 'pifc'; document.body.appendChild(i); });
  await page.setInputFiles('#pifc', file);
  const t0 = Date.now();
  await page.evaluate(() => { const i = document.getElementById('pifc'); window.__OBS_CTX__.features.importer.loadIfcFiles(i.files); });
  for (let i = 0; i < 120; i++) {
    await page.waitForTimeout(4000);
    const s = await page.evaluate(() => ({
      heap: Math.round((performance.memory?.usedJSHeapSize || 0) / 1048576),
      limit: Math.round((performance.memory?.jsHeapSizeLimit || 0) / 1048576),
      models: window.__OBS_CTX__?.features?.importer?.listRegisteredModels?.()?.length ?? null,
      phases: window.__OBS_CTX__?.features?.importer?.lastImportPhases?.()?.length ?? null,
    })).catch((e) => ({ err: String(e).slice(0, 60) }));
    log(`T+${Math.round((Date.now() - t0) / 1000)}s ${JSON.stringify(s)}`);
    if (s && s.phases > 0) { log('DONE models=' + s.models); break; }
  }
} catch (e) { log('ERROR ' + String(e).slice(0, 200)); } finally { await b.close(); }
