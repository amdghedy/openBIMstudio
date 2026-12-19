// A DXF raster reference must survive the ASCII reader as a live IMAGE entity
// carrying its file name. IMAGEDEF objects live in OBJECTS, which comes AFTER
// ENTITIES in a normal DXF (ezdxf and AutoCAD both write it that way), so a
// reader that resolved the reference while walking entities would turn every
// image into a placeholder frame and the supplied raster could never be drawn.
const {execSync}=require("child_process");const fs=require("fs"),os=require("os"),path=require("path"),assert=require("assert");
const out=fs.mkdtempSync(path.join(os.tmpdir(),"dxf-img-"));
fs.symlinkSync(path.join(__dirname,"..","node_modules"),path.join(out,"node_modules"),"junction");
execSync(`npx tsc src/modules/drawings/dxf-reader.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck`,{stdio:"inherit"});
const find=(d,n)=>{for(const f of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,f.name);if(f.isDirectory()){const r=find(p,n);if(r)return r}else if(f.name===n)return p}};
const {parseDxf}=require(find(out,"dxf-reader.js"));
let pass=0,fail=0;const t=(n,f)=>{try{f();pass++;console.log("  PASS "+n)}catch(e){fail++;console.log("  FAIL "+n+": "+e.message)}};

// ENTITIES first, OBJECTS (with the IMAGEDEF) after it — the order a real DXF uses.
const D=(...a)=>a.join("\n")+"\n";
const image=(handle,defHandle)=>D(
  "0","SECTION","2","ENTITIES",
  "0","IMAGE","5","1F","100","AcDbEntity","8","0","100","AcDbRasterImage",
  "10","0","20","0","30","0","11","64","21","0","31","0","12","0","22","64","32","0",
  "13","64","23","64","340",defHandle,"70","7","280","0","281","50","282","50","283","0","290","1",
  "0","ENDSEC",
  "0","SECTION","2","OBJECTS",
  "0","IMAGEDEF","5",handle,"100","AcDbRasterImageDef","90","0","1","site-photo.png","10","64","20","64","11","1","21","1",
  "0","ENDSEC","0","EOF");

t("IMAGE before IMAGEDEF still yields a drawable image with its file name",()=>{
  const d=parseDxf(image("AB12","AB12"));
  const imgs=d.entities.filter((e)=>e.type==="IMAGE");
  assert.strictEqual(imgs.length,1,"expected one IMAGE entity, got "+imgs.length);
  assert.strictEqual(imgs[0].file,"site-photo.png");
  assert.deepStrictEqual(imgs[0].pixelSize,{w:64,h:64});
  assert.ok(!d.skipped||!Object.keys(d.skipped).some((k)=>/IMAGE/.test(k)),"IMAGE must not be counted as a placeholder");
});

t("a handle reference in a different case still resolves",()=>{
  const d=parseDxf(image("ab12","AB12"));
  const imgs=d.entities.filter((e)=>e.type==="IMAGE");
  assert.strictEqual(imgs.length,1);
  assert.strictEqual(imgs[0].file,"site-photo.png");
});

t("the repository fixture parses to a live IMAGE, not a frame",()=>{
  const text=fs.readFileSync(path.join(__dirname,"fixtures","image-reference.dxf"),"utf8");
  const imgs=parseDxf(text).entities.filter((e)=>e.type==="IMAGE");
  assert.strictEqual(imgs.length,1);
  assert.strictEqual(imgs[0].file,"ceiling-tile-photo.jpg");
});

t("both clip flags come through with the reference",()=>{
  const outside=image("AB12","AB12").replace("\n290\n1\n","\n290\n0\n");
  const e=parseDxf(outside).entities.find((x)=>x.type==="IMAGE");
  assert.strictEqual(e.clipInside,false);
  assert.strictEqual(e.clipOn,false);
});

console.log(`\n${pass} passed, ${fail} failed`);
if(fail)process.exit(1);
