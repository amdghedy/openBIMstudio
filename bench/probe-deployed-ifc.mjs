import { chromium } from '@playwright/test';
import fs from 'node:fs';
const url = 'https://openbimstudio.amdghedy.workers.dev/';
const file = process.argv[2] || '/tmp/ifcbig/geo-130mb.ifc';
const out = '/tmp/ifcbig/deployed.log';
fs.writeFileSync(out, '');
const log = (s) => fs.appendFileSync(out, `${new Date().toISOString().slice(11, 19)} ${s}\n`);
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1400, height: 950 } });
page.on('console', (m) => { const t = m.text(); if (/ifc-split|importer\]|part \d|splitting|linked|mesh limit|skipped|out of memory/i.test(t)) log('C ' + t.slice(0, 220)); });
page.on('pageerror', (e) => log('PAGEERROR ' + String(e).slice(0, 200)));
try {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.importer?.loadIfcFiles, null, { timeout: 180000 });
  await page.waitForTimeout(8000);
  await page.evaluate(() => { const i = document.createElement('input'); i.type = 'file'; i.id = 'pifc'; document.body.appendChild(i); });
  await page.setInputFiles('#pifc', file);
  log(`file set: ${(await page.evaluate(() => document.getElementById('pifc').files[0].size / 1048576)).toFixed(1)} MB`);
  const t0 = Date.now();
  await page.evaluate(() => { const i = document.getElementById('pifc'); window.__OBS_CTX__.features.importer.loadIfcFiles(i.files); });
  for (let i = 0; i < 55; i++) {
    await page.waitForTimeout(6000);
    const s = await page.evaluate(() => ({
      models: window.__OBS_CTX__?.features?.importer?.listRegisteredModels?.()?.length ?? null,
      phases: window.__OBS_CTX__?.features?.importer?.lastImportPhases?.()?.length ?? null,
      errs: [...document.querySelectorAll('[title]')].map((e) => e.getAttribute('title') || '').filter((t) => /fail|error|limit|split|MB/i.test(t)).slice(0, 3),
    })).catch(() => null);
    log(`T+${Math.round((Date.now() - t0) / 1000)}s models=${s?.models} phases=${s?.phases} errs=${JSON.stringify(s?.errs || [])}`);
    if (s && s.phases > 0) { log('TASK FINISHED models=' + s.models); break; }
  }
  await page.screenshot({ path: '/downloads/ifc-deployed-parts.png', fullPage: false }).catch(() => {});
} catch (e) { log('ERROR ' + String(e).slice(0, 300)); } finally { await b.close(); }
