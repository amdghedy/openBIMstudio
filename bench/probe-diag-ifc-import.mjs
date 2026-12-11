// Does an IFC import actually finish in a headless session? Poll the fragment
// registry and read the import queue row, so a System Browser check can tell
// "no model loaded" apart from "the panel did not render".
import { chromium } from '@playwright/test';

const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';

let guidN = 0;
const guid = () => {
  guidN++;
  const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$";
  let s = ""; let v = guidN;
  for (let i = 0; i < 22; i++) { s += alphabet[v % 64]; v = Math.floor(v / 64) + 1; }
  return "'" + s + "'";
};
const el = (id, cls, name) => `#${id}=${cls}(${guid()},$,'${name}',$,$,$,$,$);`;
const port = (id, name) => `#${id}=IFCDISTRIBUTIONPORT(${guid()},$,'${name}',$,$,$,$,$,$);`;
const nest = (id, owner, ports) => `#${id}=IFCRELNESTS(${guid()},$,$,$,#${owner},(${ports.map((p) => "#" + p).join(",")}));`;
const conn = (id, a, b) => `#${id}=IFCRELCONNECTSPORTS(${guid()},$,$,$,#${a},#${b});`;
const fixture = [
  "ISO-10303-21;", "HEADER;",
  "FILE_DESCRIPTION(('ViewDefinition [ReferenceView]'),'2;1');",
  "FILE_NAME('mep-fixture.ifc','2026-12-06T00:00:00',(''),(''),'','','');",
  "FILE_SCHEMA(('IFC4'));", "ENDSEC;", "DATA;",
  el(10, "IFCDUCTSEGMENT", "Duct A"), el(20, "IFCDUCTSEGMENT", "Duct B"),
  port(11, "A-in"), port(12, "A-out"), port(21, "B-in"), port(22, "B-out"),
  nest(30, 10, [11, 12]), nest(31, 20, [21, 22]), conn(40, 12, 21),
  "ENDSEC;", "END-ISO-10303-21;",
].join("\n");

const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e && e.message ? e.message : e).slice(0, 300)));
const r = { base: BASE };
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.importer, null, { timeout: 90000 });
  await page.waitForTimeout(1500);
  r.started = await page.evaluate(async (text) => {
    const ctx = (window).__OBS_CTX__;
    const file = new File([text], 'mep-fixture.ifc', { type: 'application/octet-stream' });
    try { await ctx.features.importer.loadIfcFiles([file]); return true; } catch (e) { return String(e && e.message ? e.message : e); }
  }, fixture);

  r.polls = [];
  for (let i = 0; i < 10; i++) {
    await page.waitForTimeout(6000);
    const snap = await page.evaluate(() => {
      const ctx = (window).__OBS_CTX__;
      const queueText = [...document.querySelectorAll('[data-qa], .import-task, [class*="import"]')]
        .map((n) => (n.textContent ?? '').replace(/\s+/g, ' ').trim())
        .filter((t) => /ifc|import|convert|MB|fail|skip/i.test(t) && t.length < 300)
        .slice(0, 3);
      return {
        fragments: [...ctx.fragments.list.keys()],
        tasks: (typeof ctx.features.importer?.interopReports === 'function' ? ctx.features.importer.interopReports().length : -1),
        recons: (typeof ctx.features.importer?.mepReconstructions === 'function' ? ctx.features.importer.mepReconstructions().length : -1),
        queueText,
      };
    });
    r.polls.push(snap);
    if (snap.fragments.length) break;
  }
  r.pageErrors = errors;
  await page.screenshot({ path: '/downloads/ifc-import-state.png', timeout: 20000 }).catch(() => {});
} catch (e) {
  r.error = e instanceof Error ? e.message : String(e);
}
console.log(JSON.stringify(r, null, 2));
await b.close();
