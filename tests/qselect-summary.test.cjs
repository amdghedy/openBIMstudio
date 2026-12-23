const {execSync}=require("child_process");const fs=require("fs"),os=require("os"),path=require("path"),assert=require("assert");
const out=fs.mkdtempSync(path.join(os.tmpdir(),"qsel-"));
fs.symlinkSync(path.join(__dirname,"..","node_modules"),path.join(out,"node_modules"),"junction");
execSync(`npx tsc src/modules/cad-viewer/selection-summary.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck`,{stdio:"inherit"});
const find=(d,n)=>{for(const f of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,f.name);if(f.isDirectory()){const r=find(p,n);if(r)return r}else if(f.name===n)return p}};
const {selectionSummary}=require(find(out,"selection-summary.js"));
let pass=0,fail=0;const t=(n,f)=>{try{f();pass++;console.log("  PASS "+n)}catch(e){fail++;console.log("  FAIL "+n+": "+e.message)}};

t("nothing skipped reads exactly as before",()=>{
  assert.strictEqual(selectionSummary("QSELECT ALL",76738,0),"QSELECT ALL: 76738 object(s) selected.");
});

t("a locked layer is named as the reason, and the count is the one applied",()=>{
  assert.strictEqual(
    selectionSummary("QSELECT ALL",76678,60),
    "QSELECT ALL: 76678 object(s) selected. 60 on locked layers are not selectable.",
  );
});

t("the prefix carries the criterion and mode unchanged",()=>{
  assert.strictEqual(
    selectionSummary("QSELECT LINE layer EQ WALLS (add)",12,0),
    "QSELECT LINE layer EQ WALLS (add): 12 object(s) selected.",
  );
});

t("one skipped entity still reads as a sentence",()=>{
  assert.ok(selectionSummary("SELECTSIMILAR",0,1).endsWith("1 on locked layers are not selectable."));
});

console.log(`\n${pass} passed, ${fail} failed`);
if(fail)process.exit(1);
