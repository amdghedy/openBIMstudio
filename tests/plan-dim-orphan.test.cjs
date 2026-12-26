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

// A linked-IFC plan has no authored elements: its dimension references point at
// the synthetic walls the plan frame builds from its own cut segments. This is
// the shape a reopened project carries (synth-46 / synth-97, x2-x1 = 7.825 m).
const SYNTH_A={ id:"synth-46", type:"wall", name:"IFC segment", params:{ start:[0,6.1], end:[7.825,6.1], height:0, thickness:0.15 } };
const SYNTH_B={ id:"synth-97", type:"wall", name:"IFC segment", params:{ start:[7.825,0], end:[7.825,6.1], height:0, thickness:0.15 } };
const SAVED_DIM={
  id:"d-saved", style:"linear", offsetMm:-12.25, x1:0, z1:6.1, x2:7.825, z2:6.1,
  ref1:{ kind:"linear-cap", elementId:"synth-97", side:"start", t:0, n:0 },
  ref2:{ kind:"linear-cap", elementId:"synth-46", side:"end", t:1, n:0 },
};
t("a dimension saved against a synthetic plan segment is live when the plan's own elements resolve it",()=>{
  assert.strictEqual(m.planDimOrphaned(SAVED_DIM,[SYNTH_A,SYNTH_B]),false);
  const ents=m.planAnnotationEntities({dims:[SAVED_DIM],tags:[],notes:[],callouts:[],elements:[SYNTH_A,SYNTH_B]},"plan-x",100,[SYNTH_A,SYNTH_B]);
  const text=ents.filter(e=>e.kind==="text").map(e=>e.text);
  assert.ok(text.some(v=>/^\d+$/.test(v)),"expected a numeric label, got "+JSON.stringify(text));
  assert.ok(!text.includes(m.ORPHAN_DIM_TEXT),"a live dimension must not print the orphan mark");
});
t("the same saved dimension is what an empty element set used to produce: a false orphan mark",()=>{
  // The panel used to resolve against authoredCache, which is empty for a
  // linked-IFC-only model, so a reopen marked every such dimension orphaned.
  assert.strictEqual(m.planDimOrphaned(SAVED_DIM,[]),true);
});
// angular dimensions follow the edges they name
// angular dimensions follow the edges they name
const WALL_C={ id:"wall-c", params:{ start:[0,0], end:[4,0], thickness:0.2 } };
const WALL_D={ id:"wall-d", params:{ start:[0,0], end:[0,4], thickness:0.2 } };
const ANG={ id:"a1", style:"angular", x1:0, z1:0, x2:0, z2:4, value:90, vx:0, vz:0,
  segRef1:{ elementId:"wall-c" }, segRef2:{ elementId:"wall-d" } };

t("angular: the live angle comes from the two edges",()=>{
  const deg=m.planAngularDegrees(ANG,[WALL_C,WALL_D]);
  assert.ok(Math.abs(deg-90)<0.01,"expected 90, got "+deg);
});
t("angular: rotating an edge changes the angle",()=>{
  const rotated={ id:"wall-d", params:{ start:[0,0], end:[2.309,4], thickness:0.2 } };
  const deg=m.planAngularDegrees(ANG,[WALL_C,rotated]);
  assert.ok(Math.abs(deg-60)<0.5,"expected ~60, got "+deg);
});
t("angular: a dimension naming no edges keeps its stored value",()=>{
  assert.strictEqual(m.planAngularDegrees({ id:"a2", style:"angular", x1:0,z1:0,x2:1,z2:1, value:45 },[WALL_C]), null);
});
t("angular: a missing edge is orphaned and the sheet prints the mark",()=>{
  assert.strictEqual(m.planDimOrphaned(ANG,[WALL_C]),true);
  const ents=m.planAnnotationEntities({dims:[ANG],tags:[],notes:[],callouts:[]},"plan-x",100,[WALL_C]);
  assert.ok(ents.filter(e=>e.kind==="text").some(e=>e.text===m.ORPHAN_DIM_TEXT),"expected the orphan mark");
});
t("angular: the sheet prints the live angle, not the stored one",()=>{
  const rotated={ id:"wall-d", params:{ start:[0,0], end:[2.309,4], thickness:0.2 } };
  const ents=m.planAnnotationEntities({dims:[ANG],tags:[],notes:[],callouts:[]},"plan-x",100,[WALL_C,rotated]);
  const texts=ents.filter(e=>e.kind==="text").map(e=>e.text);
  assert.ok(texts.some(t=>/^60\.\d°$/.test(t)),"expected a live 60 deg label, got "+JSON.stringify(texts));
});

// A plan piece of a linked model is identified by the model element it was cut
// from; the slot name an older build used (`synth-N`) stays as an alias.
const MODEL_WALL={ id:"0x2b7f1", sourceId:"0x2b7f1", aliases:["synth-46"], type:"wall",
  params:{ start:[0,6.1], end:[7.825,6.1], height:0, thickness:0.15 } };
const MODEL_WALL2={ id:"0x2c9a4", sourceId:"0x2c9a4", aliases:["synth-97"], type:"wall",
  params:{ start:[7.825,0], end:[7.825,6.1], height:0, thickness:0.15 } };
const BY_SLOT={ id:"d-slot", style:"linear", offsetMm:-12.25, x1:0, z1:6.1, x2:7.825, z2:6.1,
  ref1:{ kind:"linear-cap", elementId:"synth-97", side:"start", t:0, n:0 },
  ref2:{ kind:"linear-cap", elementId:"synth-46", side:"end", t:1, n:0 } };
const BY_MODEL={ id:"d-model", style:"linear", offsetMm:-12.25, x1:0, z1:6.1, x2:7.825, z2:6.1,
  ref1:{ kind:"linear-cap", elementId:"0x2c9a4", side:"start", t:0, n:0 },
  ref2:{ kind:"linear-cap", elementId:"0x2b7f1", side:"end", t:1, n:0 } };

t("a reference saved by an older build finds the piece by its old slot alias",()=>{
  assert.strictEqual(m.planDimOrphaned(BY_SLOT,[MODEL_WALL,MODEL_WALL2]),false);
  assert.strictEqual(m.planDimOrphaned(BY_MODEL,[MODEL_WALL,MODEL_WALL2]),false);
});
t("a reference to the model element still resolves after the piece is renamed",()=>{
  const renamed={ ...MODEL_WALL2, aliases:["synth-12"] };
  assert.strictEqual(m.planDimOrphaned(BY_MODEL,[MODEL_WALL,renamed]),false);
  assert.strictEqual(m.planDimOrphaned(BY_SLOT,[MODEL_WALL,renamed]),true);
});
t("an element that is gone is orphaned even with aliases in play",()=>{
  assert.strictEqual(m.planDimOrphaned(BY_SLOT,[MODEL_WALL]),true);
  assert.strictEqual(m.findPlanElement([MODEL_WALL],"0x2c9a4"),null);
});

// ── Diameter / arc glyphs (Batch 0b) ─────────────────────────────────────
// Placement used to freeze "? 2000" / "? 1500" as the label (the Ø / ⌒
// glyphs were typed as ?), and the sheet printed that frozen label for
// radial/diameter/arc because the recomputation sat in the aligned/linear
// branch, which those styles never reach. The sheet now recomputes
// R / Ø / ARC from the resolved points — Ø is WinAnsi-safe, ⌒ is not in
// the bundled PDF font, so arc length is ASCII "ARC ".
const DIA={ id:"dia1", style:"diameter", x1:0, z1:0, x2:1, z2:0, value:2, label:"? 2000" };
const RAD={ id:"rad1", style:"radial", x1:0, z1:0, x2:1, z2:0, value:1, label:"R 1000" };
const ARC={ id:"arc1", style:"arc", x1:0, z1:0, x2:1.5, z2:0, value:1.5, label:"? 1500" };
const sheetTexts=(dims,elements)=>m.planAnnotationEntities({dims,tags:[],notes:[],callouts:[]},"plan-x",100,elements)
  .filter(e=>e.kind==="text").map(e=>e.text);
t("diameter: a saved record with the frozen ? label prints Ø 2000 on the sheet",()=>{
  assert.deepStrictEqual(sheetTexts([DIA],[]),["Ø 2000"]);
});
t("radial: the sheet recomputes R from the resolved points",()=>{
  assert.deepStrictEqual(sheetTexts([RAD],[]),["R 1000"]);
  assert.deepStrictEqual(sheetTexts([{...RAD,x2:2.5}],[]),["R 2500"]);
});
t("arc: with a centre the sheet prints true arc length; without one it says ARC ?",()=>{
  // Batch 5 Wave 1: arc length is radius x swept angle about the
  // stored centre, never the chord. ARC's points are a semicircle
  // about (0.75, 0): pi * 0.75 m = 2356 mm, not the 1500 chord. A
  // pre-centre record cannot state an arc length and reads "ARC ?".
  assert.deepStrictEqual(sheetTexts([{...ARC,vx:0.75,vz:0}],[]),["ARC 2356"]);
  assert.deepStrictEqual(sheetTexts([ARC],[]),["ARC ?"]);
});
t("diameter/arc: an orphaned record still prints exactly the orphan mark",()=>{
  const orphanDia={ ...DIA, ref1:{ kind:"linear-cap", elementId:"wall-a", side:"start", t:0, n:0 } };
  const orphanArc={ ...ARC, ref1:{ kind:"linear-side", elementId:"gone", t:0.5, side:"left" } };
  assert.deepStrictEqual(sheetTexts([orphanDia],[WALL_A]),["Ø 2000"]);
  assert.deepStrictEqual(sheetTexts([orphanDia],[]),[m.ORPHAN_DIM_TEXT]);
  assert.deepStrictEqual(sheetTexts([orphanArc],[]),[m.ORPHAN_DIM_TEXT]);
  assert.strictEqual(m.ORPHAN_DIM_TEXT,"?");
});
t("diameter: coincident points fall back to the stored value, not the frozen label",()=>{
  assert.deepStrictEqual(sheetTexts([{...DIA,x2:0}],[]),["Ø 2000"]);
  assert.deepStrictEqual(sheetTexts([{...DIA,x2:0,value:undefined}],[]),[m.ORPHAN_DIM_TEXT]);
});
// Source pin: no ? dimension prefix may come back in the plan panel
// (preview, placement). Narrow on purpose — legitimate ? elsewhere
// (ternaries, optional chaining, the orphan mark) is untouched.
t("panel source: no ? dimension prefix remains",()=>{
  const panel=fs.readFileSync(path.join(__dirname,"..","src/features/plan-view-panel.ts"),"utf8");
  assert.ok(!panel.includes("`? ${"),"a `? ${ dimension label is back in plan-view-panel.ts");
  assert.ok(!panel.includes('"? "'),"a \"? \" dimension prefix is back in plan-view-panel.ts");
});

console.log(`=== Result: ${pass} passed, ${fail} failed ===`);
if(fail) process.exit(1);
