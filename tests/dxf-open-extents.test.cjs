const {execSync}=require("child_process");const fs=require("fs"),os=require("os"),path=require("path"),assert=require("assert");
const out=fs.mkdtempSync(path.join(os.tmpdir(),"dxf-ext-"));
fs.symlinkSync(path.join(__dirname,"..","node_modules"),path.join(out,"node_modules"),"junction");
execSync(`npx tsc src/modules/drawings/dxf-reader.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck`,{stdio:"inherit"});
const find=(d,n)=>{for(const f of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,f.name);if(f.isDirectory()){const r=find(p,n);if(r)return r}else if(f.name===n)return p}};
const {parseDxf}=require(find(out,"dxf-reader.js"));
const D=(...a)=>a.flat().map(String).filter(x=>x!=="").join("\n");
const sec=(name,body)=>D("0","SECTION","2",name,body,"0","ENDSEC");
const file=(o={})=>D(o.header?sec("HEADER",o.header):"",sec("ENTITIES",o.ents||""),"0","EOF");
const line=(x0,y0,x1,y1)=>D("0","LINE","8","A","10",x0,"20",y0,"30","0","11",x1,"21",y1,"31","0");
const near=(a,b,msg)=>assert.ok(Math.abs(a-b)<1e-6,`${msg}: ${a} != ${b}`);
let pass=0,fail=0;const t=(n,f)=>{try{f();pass++;console.log("  PASS "+n)}catch(e){fail++;console.log("  FAIL "+n+": "+e.message)}};

t("the declared extents frame the open, not the far geometry",()=>{
  // The file declares a 20 x 20 box but holds geometry out at 100,000.
  const header=D("9","$EXTMIN","10","-10","20","-10","30","0","9","$EXTMAX","10","10","20","10","30","0");
  const d=parseDxf(file({header,ents:D(line(0,0,5,5),line(99000,99000,100000,100000))}));
  assert.ok(d.extents,"extents reported");
  near(d.extents.min.x,-10,"min x"); near(d.extents.min.y,-10,"min y");
  near(d.extents.max.x,10,"max x"); near(d.extents.max.y,10,"max y");
});

t("a file with no declared extents still gets the computed box",()=>{
  const d=parseDxf(file({ents:D(line(0,0,5,5),line(20,20,30,40))}));
  assert.ok(d.extents,"extents reported");
  near(d.extents.min.x,0,"min x"); near(d.extents.min.y,0,"min y");
  near(d.extents.max.x,30,"max x"); near(d.extents.max.y,40,"max y");
});

t("a degenerate declared box is ignored",()=>{
  const header=D("9","$EXTMIN","10","7","20","7","30","0","9","$EXTMAX","10","7","20","7","30","0");
  const d=parseDxf(file({header,ents:D(line(0,0,5,5),line(20,20,30,40))}));
  near(d.extents.min.x,0,"min x falls back to geometry");
  near(d.extents.max.y,40,"max y falls back to geometry");
});

t("a non-finite declared box is ignored",()=>{
  const header=D("9","$EXTMIN","10","nan","20","-1","30","0","9","$EXTMAX","10","10","20","10","30","0");
  const d=parseDxf(file({header,ents:D(line(0,0,5,5),line(20,20,30,40))}));
  near(d.extents.min.x,0,"min x falls back to geometry");
});

console.log(`\n${pass} passed, ${fail} failed`);
if(fail)process.exit(1);
