const { execSync } = require("child_process"); const fs=require("fs"),os=require("os"),path=require("path"),assert=require("assert");
const out=fs.mkdtempSync(path.join(os.tmpdir(),"sfc-"));
execSync(`npx tsc src/modules/revisions/model.ts src/modules/revisions/currency.ts src/modules/sheets/sheet-fingerprint.ts src/modules/sheets/sheet-register.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,{stdio:"inherit"});
globalThis.localStorage={_m:new Map(),getItem(k){return this._m.has(k)?this._m.get(k):null},setItem(k,v){this._m.set(k,String(v))},removeItem(k){this._m.delete(k)},clear(){this._m.clear()}};
const model=require(path.join(out,"modules/revisions/model.js"));
const cur=require(path.join(out,"modules/revisions/currency.js"));
const fp=require(path.join(out,"modules/sheets/sheet-fingerprint.js"));
const reg=require(path.join(out,"modules/sheets/sheet-register.js"));
let pass=0,fail=0;const t=(n,f)=>{try{f();pass++;console.log("  PASS "+n)}catch(e){fail++;console.log("  FAIL "+n+": "+e.message)}};

const sheet=(over={})=>Object.assign({
  id:"sheet-1",number:"A-101",name:"Floor Plans",size:"A1",orientation:"landscape",
  titleblockId:"tb-1",createdAt:1,updatedAt:1,
  viewports:[{id:"vp-1",viewId:"view-1",viewType:"plan",x:20,y:20,width:400,height:280,scale:"1:100"}],
  annotations:[{id:"an-1",kind:"text",text:"Note",x:5,y:5}],
},over);

// ── fingerprint ──────────────────────────────────────────────────────────
t("fingerprint is stable for identical content",()=>{
  assert.strictEqual(fp.fingerprintSheet(sheet()),fp.fingerprintSheet(sheet()));
});
t("fingerprint ignores internal ids (a reload must not look like an edit)",()=>{
  const a=sheet(), b=sheet({viewports:[{id:"vp-9",viewId:"view-1",viewType:"plan",x:20,y:20,width:400,height:280,scale:"1:100"}],annotations:[{id:"an-9",kind:"text",text:"Note",x:5,y:5}]});
  assert.strictEqual(fp.fingerprintSheet(a),fp.fingerprintSheet(b));
});
t("fingerprint changes with viewport placement, scale, annotation and titleblock",()=>{
  const base=fp.fingerprintSheet(sheet());
  const moved=sheet({viewports:[{id:"vp-1",viewId:"view-1",viewType:"plan",x:40,y:20,width:400,height:280,scale:"1:100"}]});
  const scaled=sheet({viewports:[{id:"vp-1",viewId:"view-1",viewType:"plan",x:20,y:20,width:400,height:280,scale:"1:50"}]});
  const noted=sheet({annotations:[{id:"an-1",kind:"text",text:"Note 2",x:5,y:5}]});
  const tb=sheet({titleblockId:"tb-2"});
  const num=sheet({number:"A-102"});
  for (const [label,s] of [["moved",moved],["scaled",scaled],["noted",noted],["titleblock",tb],["number",num]])
    assert.notStrictEqual(fp.fingerprintSheet(s),base,label+" must change the fingerprint");
});
t("viewport order does not matter",()=>{
  const vp2={id:"vp-2",viewId:"view-2",viewType:"plan",x:500,y:20,width:400,height:280,scale:"1:100"};
  const a=sheet({viewports:[sheet().viewports[0],vp2]});
  const b=sheet({viewports:[vp2,sheet().viewports[0]]});
  assert.strictEqual(fp.fingerprintSheet(a),fp.fingerprintSheet(b));
});

// ── currency ─────────────────────────────────────────────────────────────
t("a sheet no revision covers reads never-issued",()=>{
  model.replaceAllRevisions([],[]);
  assert.strictEqual(cur.sheetCurrency(sheet()).state,"never-issued");
  assert.strictEqual(cur.sheetCurrencyLabel("never-issued"),"Never issued");
});
t("recording a revision makes the sheet current",()=>{
  model.replaceAllRevisions([],[]);
  const rec=cur.recordRevisionForSheets([sheet()],"First issue");
  assert.ok(rec&&rec.sequenceLabel==="Rev 01");
  assert.strictEqual(rec.sheetIds[0],"sheet-1");
  assert.strictEqual(rec.sheetFingerprints["sheet-1"],fp.fingerprintSheet(sheet()));
  const st=cur.sheetCurrency(sheet());
  assert.strictEqual(st.state,"current");
  assert.strictEqual(st.revisionLabel,"Rev 01");
  assert.strictEqual(cur.needsRevision(sheet()),false);
});
t("editing the sheet after the revision makes it stale",()=>{
  model.replaceAllRevisions([],[]);
  cur.recordRevisionForSheets([sheet()]);
  const edited=sheet({viewports:[{id:"vp-1",viewId:"view-1",viewType:"plan",x:20,y:20,width:400,height:280,scale:"1:50"}]});
  assert.strictEqual(cur.sheetCurrency(edited).state,"stale");
  assert.strictEqual(cur.sheetCurrencyLabel("stale"),"Revision required");
  assert.strictEqual(cur.needsRevision(edited),true);
  const next=cur.recordRevisionForSheets([edited]);
  assert.strictEqual(next.sequence,2);
  assert.strictEqual(cur.sheetCurrency(edited).state,"current");
});
t("a revision from before fingerprints reads untracked, not current",()=>{
  model.replaceAllRevisions([],[]);
  model.addRevisionRecord({description:"Legacy",sheetIds:[]});
  assert.strictEqual(cur.sheetCurrency(sheet()).state,"untracked");
  assert.strictEqual(cur.sheetCurrencyLabel("untracked"),"Not stamped");
  assert.strictEqual(cur.needsRevision(sheet()),true);
});
t("project-wide revisions cover every sheet; sheet-specific ones do not",()=>{
  model.replaceAllRevisions([],[]);
  const other=sheet({id:"sheet-2",number:"A-201",name:"Elevations"});
  cur.recordRevisionForSheets([sheet()],"Only A-101");
  assert.strictEqual(cur.sheetCurrency(sheet()).state,"current");
  assert.strictEqual(cur.sheetCurrency(other).state,"never-issued");
  const wide=cur.recordRevisionForSheets([sheet(),other],"Whole set");
  assert.strictEqual(wide.sheetIds.length,2);
  assert.strictEqual(cur.sheetCurrency(other).state,"current");
});
t("sheetsNeedingRevision lists stale and unstamped sheets only",()=>{
  model.replaceAllRevisions([],[]);
  const s2=sheet({id:"sheet-2",number:"A-201",name:"Elevations"});
  cur.recordRevisionForSheets([sheet()]);
  assert.deepStrictEqual(cur.sheetsNeedingRevision([sheet(),s2]).map(s=>s.id),["sheet-2"]);
  const edited=sheet({name:"Floor Plans (revised)"});
  assert.deepStrictEqual(cur.sheetsNeedingRevision([edited,s2]).map(s=>s.id),["sheet-1","sheet-2"]);
});
t("recordRevisionForSheets is a no-op with nothing to stamp",()=>{
  model.replaceAllRevisions([],[]);
  assert.strictEqual(cur.recordRevisionForSheets([]),null);
  assert.strictEqual(model.listAllRevisions().length,0);
});
t("auto description names the sheet",()=>{
  model.replaceAllRevisions([],[]);
  const one=cur.recordRevisionForSheets([sheet()]);
  assert.strictEqual(one.description,"Sheet A-101 content changed");
  const two=cur.recordRevisionForSheets([sheet(),sheet({id:"sheet-2",number:"A-201"})]);
  assert.ok(/^2 sheets updated \(A-101, A-201\)$/.test(two.description),two.description);
});

// ── register ─────────────────────────────────────────────────────────────
t("register rows carry the currency and its label",()=>{
  model.replaceAllRevisions([],[]);
  const rows=reg.buildDrawingRegister([sheet()]);
  assert.strictEqual(rows.length,1);
  assert.strictEqual(rows[0].sheetId,"sheet-1");
  assert.strictEqual(rows[0].currency,"never-issued");
  assert.strictEqual(rows[0].currencyLabel,"Never issued");
  cur.recordRevisionForSheets([sheet()]);
  assert.strictEqual(reg.buildDrawingRegister([sheet()])[0].currency,"current");
});
t("CSV and HTML carry the currency column and flag outstanding sheets",()=>{
  model.replaceAllRevisions([],[]);
  cur.recordRevisionForSheets([sheet()]);
  const rows=reg.buildDrawingRegister([sheet()]);
  const csv=reg.registerToCSV(rows);
  assert.ok(csv.split("\n")[0].includes("Revision Currency"),"csv header");
  assert.ok(csv.split("\n")[1].includes("\"Current\""),"csv row value");
  const html=reg.registerToHTML(rows,"Test Project");
  assert.ok(html.includes("Revision Currency"),"html header");
  assert.ok(html.includes("All 1 sheet(s) match their recorded revision"),"html clean summary");
  const stale=reg.buildDrawingRegister([sheet({name:"Changed"})]);
  const staleHtml=reg.registerToHTML(stale,"Test Project");
  assert.ok(staleHtml.includes("are not at a recorded revision"),"html warning");
  assert.ok(staleHtml.includes("cur-stale"),"html stale class");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail?1:0);
