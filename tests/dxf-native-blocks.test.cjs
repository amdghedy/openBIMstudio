const {execSync}=require("child_process");const fs=require("fs"),os=require("os"),path=require("path"),assert=require("assert");
const out=fs.mkdtempSync(path.join(os.tmpdir(),"dxf-nb-"));
fs.symlinkSync(path.join(__dirname,"..","node_modules"),path.join(out,"node_modules"),"junction");
execSync(`npx tsc src/modules/drawings/dxf-reader.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck`,{stdio:"inherit"});
const find=(d,n)=>{for(const f of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,f.name);if(f.isDirectory()){const r=find(p,n);if(r)return r}else if(f.name===n)return p}};
const {parseDxf}=require(find(out,"dxf-reader.js"));
const D=(...a)=>a.flat().map(String).filter(x=>x!=="").join("\n");
const sec=(name,body)=>D("0","SECTION","2",name,body,"0","ENDSEC");
const file=(o={})=>D(o.header?sec("HEADER",o.header):"",o.tables?sec("TABLES",o.tables):"",o.blocks?sec("BLOCKS",o.blocks):"",sec("ENTITIES",o.ents||""),"0","EOF");
let pass=0,fail=0;const t=(n,f)=>{try{f();pass++;console.log("  PASS "+n)}catch(e){fail++;console.log("  FAIL "+n+": "+e.message)}};

/** One block holding `n` lines, plus `count` INSERTs of it in model space. */
const drawing=(n,count)=>{
  const body=[];for(let i=0;i<n;i++)body.push(D("0","LINE","8","A","10",i,"20","0","30","0","11",i,"21","10","31","0"));
  const blk=D("0","BLOCK","8","0","2","B","70","0","10","0","20","0","30","0",body,"0","ENDBLK");
  const ins=[];for(let i=0;i<count;i++)ins.push(D("0","INSERT","8","A","2","B","10",i,"20","0","30","0"));
  return file({blocks:blk,ents:ins});
};

t("auto keeps references when expansion passes the limit",()=>{
  // 100 entities x 3,000 inserts = 300,000 display entities, over the 250,000 limit.
  const d=parseDxf(drawing(100,3000));
  assert.ok(d.blockExpansion,"blockExpansion reported");
  assert.strictEqual(d.blockExpansion.kept,true,"kept");
  assert.ok(d.blockExpansion.estimate>d.blockExpansion.limit,`estimate ${d.blockExpansion.estimate} over limit ${d.blockExpansion.limit}`);
  assert.ok(d.blocks&&d.blocks.B,"block table carried");
  assert.strictEqual(d.entities.length,3000,"entities stay INSERTs");
  assert.ok(d.entities.every((e)=>e.type==="INSERT"),"no expanded geometry");
});

t("auto still expands a drawing under the limit",()=>{
  const d=parseDxf(drawing(10,20));
  assert.strictEqual(d.blockExpansion.kept,false,"not kept");
  assert.ok(d.blockExpansion.estimate<d.blockExpansion.limit,"under limit");
  assert.strictEqual(d.blocks,undefined,"no block table");
  assert.strictEqual(d.entities.length,200,"geometry expanded as before");
});

t("an explicit caller choice still wins",()=>{
  const flat=parseDxf(drawing(100,3000),{nativeBlocks:false});
  assert.strictEqual(flat.blockExpansion,undefined,"no auto report when the caller decided");
  assert.strictEqual(flat.blocks,undefined,"forced flat");
  assert.strictEqual(flat.entities.length,300000,"forced expansion");
  const kept=parseDxf(drawing(10,20),{nativeBlocks:true});
  assert.ok(kept.blocks&&kept.blocks.B,"forced native keeps the block table");
  assert.strictEqual(kept.entities.length,20,"references kept");
});

t("nesting is counted, not undercounted",()=>{
  // C holds 50 lines; B holds 100 inserts of C; model space inserts B twice.
  const lines=[];for(let i=0;i<50;i++)lines.push(D("0","LINE","8","A","10",i,"20","0","30","0","11",i,"21","1","31","0"));
  const cBlk=D("0","BLOCK","8","0","2","C","70","0","10","0","20","0","30","0",lines,"0","ENDBLK");
  const inner=[];for(let i=0;i<100;i++)inner.push(D("0","INSERT","8","A","2","C","10",i,"20","0","30","0"));
  const bBlk=D("0","BLOCK","8","0","2","B","70","0","10","0","20","0","30","0",inner,"0","ENDBLK");
  const d=parseDxf(file({blocks:D(cBlk,bBlk),ents:D("0","INSERT","8","A","2","B","10","0","20","0","30","0","0","INSERT","8","A","2","B","10","5","20","0","30","0")}));
  assert.strictEqual(d.blockExpansion.kept,false,"10,000 display entities is under the limit");
  assert.strictEqual(d.blockExpansion.estimate,10000,`estimate ${d.blockExpansion.estimate} counts 100 inner references x 50 lines x 2 inserts`);
});

t("a self-referencing block cannot spin the estimator",()=>{
  const bBlk=D("0","BLOCK","8","0","2","B","70","0","10","0","20","0","30","0",
    D("0","INSERT","8","A","2","B","10","0","20","0","30","0"),"0","ENDBLK");
  const d=parseDxf(file({blocks:bBlk,ents:D("0","INSERT","8","A","2","B","10","0","20","0","30","0")}));
  assert.strictEqual(d.blockExpansion.kept,false,"cycle counts once");
  assert.ok(d.blockExpansion.estimate<10,`estimate ${d.blockExpansion.estimate}`);
});

console.log(`\n${pass} passed, ${fail} failed`);
if(fail)process.exit(1);
