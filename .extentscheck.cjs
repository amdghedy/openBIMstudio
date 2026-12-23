const {execSync}=require("child_process");
const fs=require("fs"),path=require("path");
const out="/tmp/dxfext";
fs.rmSync(out,{recursive:true,force:true});fs.mkdirSync(out,{recursive:true});
fs.symlinkSync("/home/sandbox/wtqs/node_modules",path.join(out,"node_modules"),"junction");
execSync(`npx tsc src/modules/drawings/dxf-reader.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck`,{stdio:"inherit",cwd:"/home/sandbox/wtqs"});
const find=(d,n)=>{for(const f of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,f.name);if(f.isDirectory()){const r=find(p,n);if(r)return r}else if(f.name===n)return p}};
const {parseDxf}=require(find(out,"dxf-reader.js"));
const text=fs.readFileSync(process.argv[2],"utf8");
const d=parseDxf(text);
const box=(e)=>{ if(!e) return "none"; return `min ${e.minX},${e.minY} max ${e.maxX},${e.maxY} (w ${(e.maxX-e.minX).toFixed(1)} h ${(e.maxY-e.minY).toFixed(1)})`; };
console.log("doc.extents", box(d.extents));
console.log("entities", d.entities.length);
// model-space bbox over top-level entities, resolving inserts through the block table is not attempted here
let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
const acc=(p)=>{ if(!p||!Number.isFinite(p.x)||!Number.isFinite(p.y))return; if(p.x<minX)minX=p.x; if(p.y<minY)minY=p.y; if(p.x>maxX)maxX=p.x; if(p.y>maxY)maxY=p.y; };
for(const e of d.entities){
  if(e.position) acc(e.position);
  for(const k of ["start","end","center","insert","p1","p2"]) if(e[k]) acc(e[k]);
  if(e.points) for(const p of e.points) acc(p);
}
console.log("crude model bbox", box({minX,minY,maxX,maxY}));
console.log("layout boxes", (d.layouts||[]).map(l=>{const b=l.entities.length? l.entities.reduce((a,e)=>{for(const k of ["position","start","end","center"]){const p=e[k]; if(p&&Number.isFinite(p.x)){a.minX=Math.min(a.minX,p.x);a.maxX=Math.max(a.maxX,p.x);a.minY=Math.min(a.minY,p.y);a.maxY=Math.max(a.maxY,p.y);}} if(e.points)for(const p of e.points){a.minX=Math.min(a.minX,p.x);a.maxX=Math.max(a.maxX,p.x);a.minY=Math.min(a.minY,p.y);a.maxY=Math.max(a.maxY,p.y);} return a;},{minX:Infinity,minY:Infinity,maxX:-Infinity,maxY:-Infinity}):null; return l.name+":"+box(b);}).join(" | "));
