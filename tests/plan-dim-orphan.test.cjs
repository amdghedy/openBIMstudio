/**
 * A plan dimension whose element is gone must be marked, never printed as a
 * clean number: the sheet and the PDF built from it would otherwise state a
 * distance to a point where an element used to be.
 */
const { execSync } = require("child_process");
const fs=require("fs"),os=require("os"),path=require("path"),assert=require("assert");
const out=fs.mkdtempSync(path.join(os.tmpdir(),"dimorphan-"));
execSync(`npx tsc src/modules/views/plan-annotation-geometry.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,{stdio:"inherit"});
function findJs(dir,name){const r=[];for(const e of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,e.name);if(e.isDirectory())r.push(...findJs(p,name));else if(e.name===name)r.push(p);}return r;}
const artifact=findJs(out,"plan-annotation-geometry.js")[0];
assert.ok(artifact,"plan-annotation-geometry.js not produced by tsc");
const m=require(artifact);
let pass=0,fail=0;const t=(n,f)=>{try{f();pass++;console.log("  PASS "+n)}catch(e){fail++;console.log("  FAIL "+n+": "+e.message)}};

const WALL_A={ id:"wall-a", params:{ start:[0,0], end:[4,0], thickness:0.2 } };
const WALL_B={ id:"wall-b", params:{ start:[0,3], end:[4,3], thickness:0.2 } };
const DIM={
  id:"d1", style:"aligned", offsetMm:600, x1:0, z1:0, x2:0, z2:3,
  ref1:{ kind:"linear-side", elementId:"wall-a", t:0.5, side:"left" },
  ref2:{ kind:"linear-side", elementId:"wall-b", t:0.5, side:"left" },
};
const set={ dims:[DIM], tags:[], notes:[], callouts:[] };

t("a dimension whose walls both exist is not orphaned",()=>{
  assert.strictEqual(m.planDimOrphaned(DIM,[WALL_A,WALL_B]),false);
});
t("a dimension whose wall is gone is orphaned",()=>{
  assert.strictEqual(m.planDimOrphaned(DIM,[WALL_A]),true);
});
t("a dimension with no element references is never orphaned",()=>{
  assert.strictEqual(m.planDimOrphaned({id:"d2",style:"aligned",x1:0,z1:0,x2:1,z2:0},[]),false);
});
t("the sheet prints a real number for a live dimension",()=>{
  const ents=m.planAnnotationEntities(set,"plan-x",100,[WALL_A,WALL_B]);
  const text=ents.filter(e=>e.kind==="text").map(e=>e.text);
  assert.ok(text.some(v=>/^\d+$/.test(v)),"expected a numeric label, got "+JSON.stringify(text));
  assert.ok(!text.includes(m.ORPHAN_DIM_TEXT),"live dimension must not print the orphan mark");
});
t("the sheet marks a dimension that lost its wall instead of printing a number",()=>{
  const ents=m.planAnnotationEntities(set,"plan-x",100,[WALL_A]);
  const texts=ents.filter(e=>e.kind==="text");
  assert.deepStrictEqual(texts.map(e=>e.text),[m.ORPHAN_DIM_TEXT]);
  assert.strictEqual(texts[0].color,m.ORPHAN_DIM_COLOR);
  const lines=ents.filter(e=>e.kind==="line");
  assert.ok(lines.length>0);
  assert.ok(lines.every(l=>l.stroke.color===m.ORPHAN_DIM_COLOR),"every part of the dimension is marked");
  assert.ok(lines.some(l=>Array.isArray(l.stroke.dash)&&l.stroke.dash.length>0),"the dimension line is dashed");
});
t("moving a wall keeps the dimension live, with no mark",()=>{
  const moved={ id:"wall-b", params:{ start:[0,3.5], end:[4,3.5], thickness:0.2 } };
  assert.strictEqual(m.planDimOrphaned(DIM,[WALL_A,moved]),false);
  const ents=m.planAnnotationEntities(set,"plan-x",100,[WALL_A,moved]);
  assert.ok(!ents.filter(e=>e.kind==="text").some(e=>e.text===m.ORPHAN_DIM_TEXT));
});

console.log(`=== Result: ${pass} passed, ${fail} failed ===`);
if(fail) process.exit(1);
