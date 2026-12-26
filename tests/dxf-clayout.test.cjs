/* $CLAYOUT: the sheet a drawing was last saved on survives a read and a save. */
const {execSync}=require("child_process");const fs=require("fs"),os=require("os"),path=require("path"),assert=require("assert");
const out=fs.mkdtempSync(path.join(os.tmpdir(),"clay-"));
fs.symlinkSync(path.join(__dirname,"..","node_modules"),path.join(out,"node_modules"),"junction");
execSync(`npx tsc src/modules/drawings/dxf-reader.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck`,{stdio:"inherit"});
execSync(`npx tsc src/modules/drawings/dxf-writer.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck`,{stdio:"inherit"});
const find=(d,n)=>{for(const f of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,f.name);if(f.isDirectory()){const r=find(p,n);if(r)return r}else if(f.name===n)return p}};
const {parseDxf}=require(find(out,"dxf-reader.js"));
const {writeDxf}=require(find(out,"dxf-writer.js"));
const D=(...a)=>a.flat().map(String).filter(x=>x!=="").join("\n");
const sec=(name,body)=>D("0","SECTION","2",name,body,"0","ENDSEC");
const file=(o={})=>D(o.header?sec("HEADER",o.header):"",sec("ENTITIES",o.ents||""),"0","EOF");
let pass=0,fail=0;const t=(n,f)=>{try{f();pass++;console.log("  PASS "+n)}catch(e){fail++;console.log("  FAIL "+n+": "+e.message)}};

t("$CLAYOUT names the sheet the drawing was saved on",()=>{
  const d=parseDxf(file({header:D("9","$CLAYOUT","1","SHEET-A")}));
  assert.strictEqual(d.activeLayout,"SHEET-A");
});
t("a header with no $CLAYOUT leaves the sheet unset",()=>{
  const d=parseDxf(file({header:D("9","$INSUNITS","70","4")}));
  assert.strictEqual(d.activeLayout,undefined);
});
t("$CLAYOUT survives a save",()=>{
  const d=parseDxf(file({header:D("9","$CLAYOUT","1","Sheet B")}));
  const again=parseDxf(writeDxf(d));
  assert.strictEqual(again.activeLayout,"Sheet B");
});
// The writer now records the tab on every save, Model included: a file saved
// from Model used to carry no $CLAYOUT, and reopening fell to a sheet-density
// guess. "Opens where I left it" is what the file says now, not a guess.
t("a drawing saved with no active sheet records Model",()=>{
  const d=parseDxf(file({header:D("9","$INSUNITS","70","4")}));
  assert.strictEqual(parseDxf(writeDxf(d)).activeLayout,"Model");
});
console.log(`=== Result: ${pass} passed, ${fail} failed ===`);
process.exit(fail?1:0);
