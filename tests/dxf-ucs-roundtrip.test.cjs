const {execSync}=require("child_process");const fs=require("fs"),os=require("os"),path=require("path"),assert=require("assert");
const out=fs.mkdtempSync(path.join(os.tmpdir(),"dxf-ucs-"));
fs.symlinkSync(path.join(__dirname,"..","node_modules"),path.join(out,"node_modules"),"junction");
execSync(`npx tsc src/modules/drawings/dxf-reader.ts src/modules/drawings/dxf-writer.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck`,{stdio:"inherit"});
const find=(d,n)=>{for(const f of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,f.name);if(f.isDirectory()){const r=find(p,n);if(r)return r}else if(f.name===n)return p}};
const {parseDxf}=require(find(out,"dxf-reader.js"));
const {writeDxf}=require(find(out,"dxf-writer.js"));
const D=(...a)=>a.flat().map(String).filter(x=>x!=="").join("\n");
const sec=(name,body)=>D("0","SECTION","2",name,body,"0","ENDSEC");
const file=(o={})=>D(o.header?sec("HEADER",o.header):"",sec("ENTITIES",o.ents||""),"0","EOF");
const line=(x0,y0,x1,y1)=>D("0","LINE","8","A","10",x0,"20",y0,"30","0","11",x1,"21",y1,"31","0");
const near=(a,b,msg)=>assert.ok(Math.abs(a-b)<1e-6,`${msg}: ${a} != ${b}`);
let pass=0,fail=0;const t=(n,f)=>{try{f();pass++;console.log("  PASS "+n)}catch(e){fail++;console.log("  FAIL "+n+": "+e.message)}};

// A rotated, moved, named UCS: 30 degrees, origin at 500,250.
const ucsHeader=D(
  "9","$UCSORG","10","500","20","250","30","0",
  "9","$UCSXDIR","10","0.8660254037844387","20","0.5","30","0",
  "9","$UCSYDIR","10","-0.5","20","0.8660254037844387","30","0",
  "9","$UCSNAME","2","SITE-GRID",
);

t("a UCS survives a save and a reopen",()=>{
  const first=parseDxf(file({header:ucsHeader,ents:D(line(0,0,10,10))}));
  assert.ok(first.ucs,"the reader found the UCS");
  const again=parseDxf(writeDxf(first));
  assert.ok(again.ucs,"the reopened file carries a UCS");
  assert.strictEqual(again.ucs.name,"SITE-GRID","name");
  near(again.ucs.origin.x,500,"origin x"); near(again.ucs.origin.y,250,"origin y");
  near(again.ucs.xAxis.x,0.8660254037844387,"x axis x"); near(again.ucs.xAxis.y,0.5,"x axis y");
  near(again.ucs.yAxis.x,-0.5,"y axis x"); near(again.ucs.yAxis.y,0.8660254037844387,"y axis y");
});

t("a drawing with no UCS does not gain one",()=>{
  const doc=parseDxf(file({ents:D(line(0,0,10,10))}));
  assert.strictEqual(doc.ucs,undefined,"no UCS read");
  const text=writeDxf(doc);
  assert.ok(!/\$UCSORG/.test(text),"no $UCSORG written");
  assert.strictEqual(parseDxf(text).ucs,undefined,"still none after a round trip");
});

t("a UCS with no name keeps its axes",()=>{
  const header=D("9","$UCSORG","10","10","20","20","30","0","9","$UCSXDIR","10","0","20","1","30","0","9","$UCSYDIR","10","-1","20","0","30","0");
  const doc=parseDxf(file({header,ents:D(line(0,0,10,10))}));
  assert.ok(doc.ucs,"UCS read without a name");
  const again=parseDxf(writeDxf(doc));
  assert.ok(again.ucs,"UCS survives without a name");
  assert.strictEqual(again.ucs.name,undefined,"no name invented");
  near(again.ucs.xAxis.y,1,"x axis y");
});

console.log(`\n${pass} passed, ${fail} failed`);
if(fail)process.exit(1);
