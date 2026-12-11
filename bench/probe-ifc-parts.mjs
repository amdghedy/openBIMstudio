import { chromium } from '@playwright/test';
import fs from 'node:fs';
const url = process.argv[2] || 'http://127.0.0.1:3000/';
const file = process.argv[3] || '/tmp/ifcbig/big-200mb.ifc';
const partMB = Number(process.argv[4] || 40);
const out = '/tmp/ifcbig/live.log';
fs.writeFileSync(out, '');
const log = (s) => fs.appendFileSync(out, `${new Date().toISOString().slice(11, 19)} ${s}\n`);
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1400, height: 950 } });
page.on('console', (m) => { const t = m.text(); if (/./.test(t) && /ifc-split|importer\]|part \d|splitting|FRAG cache|linked|mesh limit|skipped|out of memory/i.test(t)) log('LOG ' + t.slice(0, 200)); });
page.on('pageerror', (e) => log('PAGEERROR ' + String(e).slice(0, 200)));
try {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.importer?.loadIfcFiles, null, { timeout: 120000 });
  await page.evaluate((mb) => { try { localStorage.setItem('obs.ifcToFrag.splitPartMB', String(mb)); } catch {} }, partMB);
  await page.waitForTimeout(4000);
  await page.evaluate(() => { const i = document.createElement('input'); i.type = 'file'; i.id = 'probe-ifc'; document.body.appendChild(i); });
  await page.setInputFiles('#probe-ifc', file);
  log(`file set: ${(await page.evaluate(() => document.getElementById('probe-ifc').files[0].size / 1048576)).toFixed(1)} MB, partMB=${partMB}`);
  await page.evaluate(() => { const i = document.getElementById('probe-ifc'); window.__OBS_CTX__.features.importer.loadIfcFiles(i.files); });
  const t0 = Date.now();
  for (let i = 0; i < 60; i++) {
    await page.waitForTimeout(6000);
    const s = await page.evaluate(() => {
      const txt = document.body.innerText || '';
      const m = txt.match(/(splitting[^\n]{0,120}|part \d+[^\n]{0,100}|done[^\n]{0,100}|converting[^\n]{0,80})/i);
      return {
        models: window.__OBS_CTX__?.features?.importer?.listRegisteredModels?.()?.length ?? null,
        phases: window.__OBS_CTX__?.features?.importer?.lastImportPhases?.()?.length ?? null,
        row: m ? m[0].trim().slice(0, 140) : null,
      };
    }).catch(() => null);
    log(`T+${Math.round((Date.now() - t0) / 1000)}s models=${s?.models} phases=${s?.phases} row=${s?.row}`);
    if (s && (s.models > 0)) log('models so far: ' + s.models);
    if (s && s.phases > 0) { log('TASK FINISHED (phase record present) models=' + s.models); break; }
  }
  await page.screenshot({ path: '/downloads/ifc-parts-progress.png' }).catch(() => {});
} catch (e) { log('ERROR ' + String(e).slice(0, 300)); } finally { await b.close(); }
