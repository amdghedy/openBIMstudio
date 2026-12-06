const { execSync } = require("child_process"); const fs=require("fs"),os=require("os"),path=require("path"),assert=require("assert");
const out=fs.mkdtempSync(path.join(os.tmpdir(),"ssc-"));
execSync(`npx tsc src/modules/sheets/sheet-register.ts src/modules/sheets/sheets.ts src/modules/sheets/sheet-fingerprint.ts src/modules/revisions/currency.ts src/modules/revisions/model.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,{stdio:"inherit"});
globalThis.localStorage={_m:new Map(),getItem(k){return this._m.has(k)?this._m.get(k):null},setItem(k,v){this._m.set(k,String(v))},removeItem(k){this._m.delete(k)},clear(){this._m.clear()}};
const reg=require(path.join(out,"modules/sheets/sheet-register.js"));
const sheets=require(path.join(out,"modules/sheets/sheets.js"));
let pass=0,fail=0;const t=(n,f)=>{try{f();pass++;console.log("  PASS "+n)}catch(e){fail++;console.log("  FAIL "+n+": "+e.message)}};
const vp=(over={})=>Object.assign({id:"vp-1",viewId:"view-1",viewType:"plan",x:20,y:20,width:400,height:280,scale:"1:100"},over);
const sheet=(over={})=>Object.assign({id:"s1",number:"A-101",name:"Floor Plans",size:"A1",orientation:"landscape",createdAt:1,updatedAt:1,viewports:[vp({fitMode:"scale"})],annotations:[]},over);

t("a viewport holding its paper scale reads exact",()=>{
  const r=reg.buildDrawingRegister([sheet()])[0];
  assert.strictEqual(r.scaleCheck,"exact");
  assert.strictEqual(r.scale,"1:100");
  assert.ok(/holds its paper scale/.test(r.scaleNote),r.scaleNote);
});
t("a content-fitted viewport is flagged, because the drawn scale is not the printed one",()=>{
  const r=reg.buildDrawingRegister([sheet({viewports:[vp({fitMode:"content"})]})])[0];
  assert.strictEqual(r.scaleCheck,"fitted");
  assert.ok(/not 1:100/.test(r.scaleNote),r.scaleNote);
});
t("a viewport with no fitMode defaults to content fit, so it is flagged",()=>{
  const r=reg.buildDrawingRegister([sheet({viewports:[vp()]})])[0];
  assert.strictEqual(r.scaleCheck,"fitted");
});
t("a sheet with no views reads empty and says so",()=>{
  const r=reg.buildDrawingRegister([sheet({viewports:[]})])[0];
  assert.strictEqual(r.scaleCheck,"empty");
  assert.strictEqual(r.scale,"As noted");
  assert.ok(/No views/.test(r.scaleNote));
});
t("mixed viewports are flagged and counted",()=>{
  const r=reg.buildDrawingRegister([sheet({viewports:[vp({id:"a",fitMode:"scale"}),vp({id:"b",fitMode:"content"})]})])[0];
  assert.strictEqual(r.scaleCheck,"fitted");
  assert.ok(/^1 of 2 viewport/.test(r.scaleNote),r.scaleNote);
});
t("CSV and HTML carry the scale check",()=>{
  const rows=reg.buildDrawingRegister([sheet(),sheet({id:"s2",number:"A-201",viewports:[vp({fitMode:"content"})]})]);
  const csv=reg.registerToCSV(rows);
  assert.ok(csv.split("\n")[0].includes("Scale Check"),"csv header");
  assert.ok(csv.split("\n")[1].includes('"exact"'),"csv exact row");
  assert.ok(csv.split("\n")[2].includes('"fitted"'),"csv fitted row");
  const html=reg.registerToHTML(rows,"P");
  assert.ok(html.includes("scl-fitted"),"html fitted class");
  assert.ok(html.includes("scl-exact"),"html exact class");
  assert.ok(html.includes("the drawn scale is not 1:100"),"html explains why");
});
t("pinning a viewport to its paper scale clears the flag",()=>{
  sheets.loadSheetsFromProject([sheet({viewports:[vp({id:"vp-1",fitMode:"content"})]})],[]);
  assert.strictEqual(reg.buildDrawingRegister(sheets.listSheets())[0].scaleCheck,"fitted");
  const s0=sheets.listSheets()[0];
  for (const v of s0.viewports) sheets.updateViewport(s0.id, v.id, { fitMode: "scale" });
  assert.strictEqual(reg.buildDrawingRegister(sheets.listSheets())[0].scaleCheck,"exact");
});
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail?1:0);
