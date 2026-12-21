const { execSync } = require("child_process"); const fs=require("fs"),os=require("os"),path=require("path"),assert=require("assert");
const out=fs.mkdtempSync(path.join(os.tmpdir(),"sidx-"));
execSync(`npx tsc src/modules/sheets/sheet-index.ts src/modules/sheets/sheets.ts src/modules/revisions/currency.ts src/modules/revisions/model.ts src/modules/sheets/sheet-fingerprint.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,{stdio:"inherit"});
globalThis.localStorage={_m:new Map(),getItem(k){return this._m.has(k)?this._m.get(k):null},setItem(k,v){this._m.set(k,String(v))},removeItem(k){this._m.delete(k)},clear(){this._m.clear()}};
const idx=require(path.join(out,"modules/sheets/sheet-index.js"));
const sheets=require(path.join(out,"modules/sheets/sheets.js"));
const model=require(path.join(out,"modules/revisions/model.js"));
const cur=require(path.join(out,"modules/revisions/currency.js"));
let pass=0,fail=0;const t=(n,f)=>{try{f();pass++;console.log("  PASS "+n)}catch(e){fail++;console.log("  FAIL "+n+": "+e.message)}};

const mk=(id,number,name)=>({id,number,name,size:"A1",orientation:"landscape",createdAt:1,updatedAt:1,viewports:[],annotations:[]});

t("lines carry number, name, revision label and a stale marker",()=>{
  model.replaceAllRevisions([],[]);
  const a=mk("s1","A-001","Cover / Notes"), b=mk("s2","A-101","Floor Plans");
  cur.recordRevisionForSheets([a,b],"Issue 1");
  const lines=idx.buildSheetIndexLines([a,b]);
  assert.strictEqual(lines.length,2);
  assert.strictEqual(lines[0].number,"A-001");
  assert.strictEqual(lines[0].revision,"Rev 01");
  assert.strictEqual(lines[0].currency,"current");
  assert.ok(lines[0].text.startsWith("A-001"),lines[0].text);
  assert.ok(!/REVISION REQUIRED/.test(lines[0].text),"current sheet must not be flagged");
  const changed={...b,name:"Floor Plans (revised)"};
  const stale=idx.buildSheetIndexLines([a,changed]);
  assert.ok(/REVISION REQUIRED/.test(stale[1].text),stale[1].text);
  assert.strictEqual(stale[1].currency,"stale");
});
t("pickCoverSheet prefers an explicit id, then a cover sheet, then the first",()=>{
  const a=mk("s1","A-101","Floor Plans"), b=mk("s2","A-001","Cover / Notes"), c=mk("s3","A-201","Elevations");
  assert.strictEqual(idx.pickCoverSheet([a,b,c]).id,"s2");
  assert.strictEqual(idx.pickCoverSheet([a,b,c],"s3").id,"s3");
  assert.strictEqual(idx.pickCoverSheet([a]).id,"s1");
  assert.strictEqual(idx.pickCoverSheet([]),undefined);
});
t("writeSheetIndexToCover places one live Sheet List table on the cover",()=>{
  model.replaceAllRevisions([],[]);
  sheets.loadSheetsFromProject([mk("s1","A-001","Cover / Notes"),mk("s2","A-101","Floor Plans")],[]);
  cur.recordRevisionForSheets(sheets.listSheets(),"Issue 1");
  const res=idx.writeSheetIndexToCover();
  assert.ok(res);
  assert.strictEqual(res.sheetNumber,"A-001");
  assert.strictEqual(res.count,2);
  assert.strictEqual(res.outstanding,0);
  assert.strictEqual(res.updated,false);
  const cover=sheets.getSheet(res.sheetId);
  const anns=(cover.annotations??[]).filter((a)=>a.kind===idx.SHEET_LIST_KIND);
  assert.strictEqual(anns.length,1,"one live table, not static lines");
  assert.strictEqual(anns[0].listId,res.listId);
  assert.strictEqual(anns[0].text,res.listName);
  assert.ok(anns[0].width>0,"table carries a width");
  assert.strictEqual((cover.annotations??[]).filter((a)=>a.kind===idx.SHEET_INDEX_KIND).length,0);
});
t("rewriting updates the placed table instead of duplicating it",()=>{
  const first=idx.writeSheetIndexToCover();
  assert.ok(first);
  assert.strictEqual(first.updated,true,"second write updates in place");
  const again=idx.writeSheetIndexToCover();
  assert.strictEqual(again.count,2);
  const cover=sheets.getSheet(again.sheetId);
  const anns=(cover.annotations??[]).filter((a)=>a.kind===idx.SHEET_LIST_KIND);
  assert.strictEqual(anns.length,1,"no duplicate tables after a rewrite");
});
t("legacy static index lines are removed when the table is placed",()=>{
  const cover=sheets.listSheets().find((s)=>s.number==="A-001");
  sheets.addSheetAnnotation(cover.id,{kind:idx.SHEET_INDEX_KIND,text:"A-101 stale line",x:20,y:30});
  idx.writeSheetIndexToCover();
  const after=sheets.getSheet(cover.id);
  assert.strictEqual((after.annotations??[]).filter((a)=>a.kind===idx.SHEET_INDEX_KIND).length,0);
  assert.strictEqual((after.annotations??[]).filter((a)=>a.kind===idx.SHEET_LIST_KIND).length,1);
});
t("a changed sheet is counted as outstanding in the result",()=>{
  const s2=sheets.listSheets().find((s)=>s.number==="A-101");
  sheets.updateSheet(s2.id,{name:"Floor Plans (revised)"});
  const res=idx.writeSheetIndexToCover();
  assert.strictEqual(res.outstanding,1);
});
t("an empty project writes nothing",()=>{
  sheets.loadSheetsFromProject([],[]);
  assert.strictEqual(idx.writeSheetIndexToCover(),null);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail?1:0);
