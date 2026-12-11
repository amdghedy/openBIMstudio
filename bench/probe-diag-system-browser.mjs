// Diagnose why the System Browser renders nothing after an IFC import:
// capture console + page errors, call renderTree through the feature handle,
// and report what the tree host contains.
import { chromium } from '@playwright/test';

const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';

let guidN = 0;
const guid = () => {
  guidN++;
  const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$";
  let s = "";
  let v = guidN;
  for (let i = 0; i < 22; i++) { s += alphabet[v % 64]; v = Math.floor(v / 64) + 1; }
  return "'" + s + "'";
};
const el = (id, cls, name) => `#${id}=${cls}(${guid()},$,'${name}',$,$,$,$,$);`;
const port = (id, name) => `#${id}=IFCDISTRIBUTIONPORT(${guid()},$,'${name}' ,$,$,$,$,$,$);`;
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
const logs = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(m.type() + ': ' + m.text().slice(0, 300)); });
page.on('pageerror', (e) => errors.push(String(e && e.message ? e.message : e).slice(0, 400)));

const r = { base: BASE };
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.importer, null, { timeout: 90000 });
  await page.waitForTimeout(1500);
  await page.evaluate(async (text) => {
    const ctx = (window).__OBS_CTX__;
    const file = new File([text], 'mep-fixture.ifc', { type: 'application/octet-stream' });
    await ctx.features.importer.loadIfcFiles([file]);
  }, fixture);
  await page.waitForFunction(() => ((window).__OBS_CTX__?.fragments?.list?.size ?? 0) > 0, null, { timeout: 120000 }).catch(() => {});
  await page.waitForTimeout(4000);

  r.render = await page.evaluate(async () => {
    const ctx = (window).__OBS_CTX__;
    const handle = ctx.features.systemBrowser;
    const out = { hasHandle: !!handle, keys: handle ? Object.keys(handle) : [] };
    if (!handle?.show) return out;
    handle.show();
    await new Promise((res) => setTimeout(res, 1500));
    const panel = document.getElementById('obs-system-browser');
    out.panelDisplay = panel ? panel.style.display : null;
    out.hostChildrenBeforeRefresh = panel?.lastElementChild ? panel.lastElementChild.childElementCount : -1;
    try {
      await handle.refresh();
      out.refreshOk = true;
    } catch (e) {
      out.refreshError = String(e && e.message ? e.message : e);
      out.refreshStack = String(e && e.stack ? e.stack : '').split('\n').slice(0, 6).join(' | ');
    }
    await new Promise((res) => setTimeout(res, 3000));
    out.hostChildren = panel?.lastElementChild ? panel.lastElementChild.childElementCount : -1;
    out.text = (panel?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 700);
    out.fragments = [...ctx.fragments.list.keys()];
    out.recons = typeof ctx.features.importer?.mepReconstructions === 'function'
      ? ctx.features.importer.mepReconstructions().map((x) => ({ modelId: x.modelId, clusters: x.reconstruction.clusters.length }))
      : null;
    return out;
  });
  r.pageErrors = errors;
  r.console = logs.slice(0, 12);
  await page.screenshot({ path: '/downloads/ifc-reconstruction.png', timeout: 20000 }).catch(() => {});
} catch (e) {
  r.error = e instanceof Error ? e.message : String(e);
}
console.log(JSON.stringify(r, null, 2));
await b.close();
