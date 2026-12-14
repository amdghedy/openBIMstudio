const { execSync } = require("child_process"); const fs=require("fs"),os=require("os"),path=require("path"),assert=require("assert");
const out=fs.mkdtempSync(path.join(os.tmpdir(),"sheetfurn-"));
execSync(`npx tsc src/modules/sheets/sheet-furniture.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,{stdio:"inherit"});
// tsc includes the (type-only) projects/types graph, so emit may be nested — find the js artifact.
function findJs(dir,name){const r=[];for(const e of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,e.name);if(e.isDirectory())r.push(...findJs(p,name));else if(e.name===name)r.push(p);}return r;}
const artifact=findJs(out,"sheet-furniture.js")[0];
assert.ok(artifact,"sheet-furniture.js not produced by tsc");
const m=require(artifact);
let pass=0,fail=0;const t=(n,f)=>{try{f();pass++;console.log("  PASS "+n)}catch(e){fail++;console.log("  FAIL "+n+": "+e.message)}};

// ── normalizeScaleText ──
t("scale text: '100' → '1:100'",()=>assert.strictEqual(m.normalizeScaleText("100"),"1:100"));
t("scale text: 100 → '1:100'",()=>assert.strictEqual(m.normalizeScaleText(100),"1:100"));
t("scale text: '1:100' kept",()=>assert.strictEqual(m.normalizeScaleText("1:100"),"1:100"));
t("scale text: '1 : 100' compacted",()=>assert.strictEqual(m.normalizeScaleText("1 : 100"),"1:100"));
t("scale text: empty → ''",()=>assert.strictEqual(m.normalizeScaleText(""),""));
t("scale text: garbage → ''",()=>assert.strictEqual(m.normalizeScaleText("abc"),""));

// ── view title ──
t("title: name + normalized scale",()=>assert.strictEqual(m.viewTitleText({title:"Level 1",scale:"100"},"Plan"),"Level 1 · 1:100"));
t("title: falls back to view name",()=>assert.strictEqual(m.viewTitleText({title:"",scale:"1:50"},"Section A"),"Section A · 1:50"));
t("title: no scale → name only",()=>assert.strictEqual(m.viewTitleText({title:"Detail",scale:""},"Detail"),"Detail"));

// ── caption layout ──
t("caption sits below the viewport",()=>{
  const c=m.viewportCaptionY(100,290);
  assert.ok(Math.abs(c.titleY-103.2)<1e-9); assert.ok(Math.abs(c.barBaselineY-107.8)<1e-9); assert.strictEqual(c.clamped,false);
});
t("caption clamps inside the drawing area",()=>{
  const c=m.viewportCaptionY(289,290);
  assert.ok(c.titleY<=289,"titleY "+c.titleY); assert.strictEqual(c.clamped,true);
  assert.ok(c.barBaselineY<=290,"barY "+c.barBaselineY);
});

// ── scale bar ──
t("1:100 bar: 0.5 m segments, 2 m total, nice labels",()=>{
  const l=m.scaleBarLayout(100);
  assert.ok(Math.abs(l.segmentMm-5)<1e-9,"seg "+l.segmentMm);
  assert.strictEqual(l.segments,4);
  assert.ok(Math.abs(l.worldPerSegmentM-0.5)<1e-9);
  assert.ok(Math.abs(l.totalWorldM-2)<1e-9);
  assert.deepStrictEqual(l.labels.map(x=>x.text),["0","1 m","2 m"]);
  assert.deepStrictEqual(l.filled,[true,false,true,false]);
});
t("1:500 bar: 2.5 m segments, 10 m total",()=>{
  const l=m.scaleBarLayout(500);
  assert.ok(Math.abs(l.segmentMm-5)<1e-9,"seg "+l.segmentMm);
  assert.ok(Math.abs(l.totalWorldM-10)<1e-9);
  assert.strictEqual(l.labels[2].text,"10 m");
});
t("1:20 bar: sub-metre labels in cm",()=>{
  const l=m.scaleBarLayout(20);
  assert.ok(Math.abs(l.totalWorldM-0.4)<1e-9,"total "+l.totalWorldM);
  assert.strictEqual(l.labels[2].text,"40 cm");
});
t("extreme scale falls back to a ~30 mm bar",()=>{
  const l=m.scaleBarLayout(3);
  assert.ok(Math.abs(l.barLengthMm-30)<1e-9,"bar "+l.barLengthMm);
  assert.ok(l.labels.every(x=>x.text.length>0));
});
t("formatWorldLength picks the right unit",()=>{
  assert.strictEqual(m.formatWorldLength(1.5),"1.5 m");
  assert.strictEqual(m.formatWorldLength(0.4),"40 cm");
  assert.strictEqual(m.formatWorldLength(0.005),"5 mm");
  assert.strictEqual(m.formatWorldLength(2500),"2.5 km");
});
t("scaleBarSvg renders alternating segments + labels",()=>{
  const svg=m.scaleBarSvg(10,100,m.scaleBarLayout(100));
  assert.ok(svg.startsWith('<g class="scale-bar" pointer-events="none">'));
  const rects=(svg.match(/<rect/g)||[]).length;
  assert.strictEqual(rects,4);
  assert.ok(svg.includes(">0</text>")&&svg.includes(">1 m</text>")&&svg.includes(">2 m</text>"));
});

// ── north arrow ──
t("needle geometry points north inside the circle",()=>{
  const g=m.northArrowGeometry(10);
  assert.ok(g.needleTip[1]<0,"tip should be above center");
  for (const p of [g.needleTip,g.needleLeft,g.needleRight,g.southTip]) {
    assert.ok(Math.hypot(p[0],p[1])<=10,"point outside radius: "+p);
  }
  assert.strictEqual(g.needleLeft[0],-g.needleRight[0]);
});
t("northArrowSvg carries circle, needle and N",()=>{
  const svg=m.northArrowSvg(100,50,8);
  assert.ok(svg.includes("<circle")); assert.ok(svg.includes("<polygon"));
  assert.ok(svg.includes(">N</text>")); assert.ok(svg.includes('pointer-events="none"'));
});
t("north arrow rotates clockwise by the true-north angle",()=>{
  const r=10;
  const g30=m.northArrowGeometry(r,30);
  assert.ok(Math.abs(g30.needleTip[0]-0.92*r*Math.sin(Math.PI/6))<1e-9);
  assert.ok(Math.abs(g30.needleTip[1]+0.92*r*Math.cos(Math.PI/6))<1e-9);
  assert.ok(g30.labelPos[0]>0&&g30.labelPos[1]<0,"N label follows the needle");
  const gWest=m.northArrowGeometry(r,-45);
  assert.ok(gWest.needleTip[0]<0&&gWest.labelPos[0]<0);
  const g90=m.northArrowGeometry(r,90);
  assert.ok(Math.abs(g90.needleTip[0]-0.92*r)<1e-9&&Math.abs(g90.needleTip[1])<1e-9);
  const g0=m.northArrowGeometry(r);
  assert.deepStrictEqual(g0.needleTip,[0,-0.92*r]);
  assert.deepStrictEqual(g0.labelPos,[0,-(r+3)]);
});
t("northArrowSvg needle and N move with the angle",()=>{
  const svg=m.northArrowSvg(100,50,8,30);
  assert.ok(svg.includes('data-north-angle="30"'));
  const tipX=(100+0.92*8*0.5).toFixed(3);
  assert.ok(svg.includes(tipX+","),"rotated tip x in polygon: "+svg);
  const text=/<text x="([\d.]+)"/.exec(svg);
  assert.ok(text&&Number(text[1])>100,"N label east of centre at +30 degrees");
});
t("north arrow placement reserves space for the rotated N label",()=>{
  // Viewport just below the circle: clear at 0 degrees, colliding with the
  // N label when true north points down the sheet (180 degrees).
  const below=[{x:800,y:34,width:30,height:20}];
  assert.strictEqual(m.northArrowPlacement(841,594,10,8,below,0).visible,true);
  assert.strictEqual(m.northArrowPlacement(841,594,10,8,below,180).visible,false);
});
t("north arrow placement avoids viewport collisions",()=>{
  const far=m.northArrowPlacement(841,594,10,8,[{x:50,y:200,width:300,height:200}]);
  assert.ok(far.visible); assert.ok(Math.abs(far.cx-(841-10-8-2))<1e-9);
  const hit=m.northArrowPlacement(841,594,10,8,[{x:790,y:10,width:40,height:40}]);
  assert.strictEqual(hit.visible,false);
});

// ── titleblock rows ──
const TB={id:"tb1",name:"Standard",size:"A1",fields:[
  {key:"project",label:"Project",value:"Tower A"},
  {key:"sheet_name",label:"Sheet Name",value:""},
  {key:"sheet_no",label:"Sheet No.",value:""},
  {key:"drawn_by",label:"Drawn",value:"AG"},
  {key:"checked_by",label:"Checked",value:""},
  {key:"date",label:"Date",value:""},
  {key:"scale",label:"Scale",value:"As noted"},
  {key:"rev",label:"Rev",value:"2"},
]};
const SHEET={id:"s1",number:"A-101",name:"Level 1 Plan",size:"A1",orientation:"landscape",viewports:[],createdAt:0,updatedAt:0};
t("rows drop sheet identity fields, keep the rest",()=>{
  const rows=m.titleblockRows(TB,SHEET,"2026-11-11",["1:100"]);
  const labels=rows.map(r=>r.label.toLowerCase());
  assert.ok(!labels.includes("sheet no.")); assert.ok(!labels.includes("sheet name"));
  assert.strictEqual(rows.length,6);
});
t("scale row reflects the placed viewports (deduped)",()=>{
  const rows=m.titleblockRows(TB,SHEET,"2026-11-11",["1:100","100","1:100"]);
  const scale=rows.find(r=>r.label==="Scale");
  assert.strictEqual(scale.value,"1:100");
});
t("scale row prints the scale the viewport is DRAWN at",()=>{
  const rows=m.titleblockRows(TB,SHEET,"2026-11-11",["1:100"],[34]);
  const scale=rows.find(r=>r.label==="Scale");
  assert.strictEqual(scale.value,"1:34 (fitted)");
});
t("scale row keeps the declared scale when the viewport is drawn at it",()=>{
  const rows=m.titleblockRows(TB,SHEET,"2026-11-11",["1:100"],[100]);
  assert.strictEqual(rows.find(r=>r.label==="Scale").value,"1:100");
});
t("scale row lists each viewport's drawn scale, deduped",()=>{
  const rows=m.titleblockRows(TB,SHEET,"2026-11-11",["1:100","1:50"],[34,50]);
  assert.strictEqual(rows.find(r=>r.label==="Scale").value,"1:34 (fitted), 1:50");
});
t("viewportScaleText agrees with the caption",()=>{
  assert.strictEqual(m.viewportScaleText("1:100",34),"1:34 (fitted)");
  assert.strictEqual(m.viewportScaleText("1:100",100),"1:100");
  assert.strictEqual(m.viewportScaleText("",34),"1:34");
  assert.strictEqual(m.viewportScaleText("1:100",undefined),"1:100");
});
t("caption and titleblock row state one scale for the same viewport",()=>{
  const cap=m.viewTitleText({title:"Level 0 Plan",scale:"1:100"},"Level 0 Plan",34);
  const row=m.titleblockRows(TB,SHEET,"2026-11-11",["1:100"],[34]).find(r=>r.label==="Scale").value;
  assert.strictEqual(cap,"Level 0 Plan · "+row);
});
t("empty date falls back to today",()=>{
  const rows=m.titleblockRows(TB,SHEET,"2026-11-11",[]);
  assert.strictEqual(rows.find(r=>r.label==="Date").value,"2026-11-11");
});
t("empty checked falls back to em dash",()=>{
  const rows=m.titleblockRows(TB,SHEET,"2026-11-11",[]);
  assert.strictEqual(rows.find(r=>r.label==="Checked").value,"—");
});
t("no titleblock → sane default rows",()=>{
  const rows=m.titleblockRows(undefined,SHEET,"2026-11-11",[]);
  assert.ok(rows.some(r=>r.label==="Project"&&r.value==="—"));
  assert.ok(rows.some(r=>r.label==="Scale"));
});
t("sheet identity line",()=>assert.strictEqual(m.sheetIdentityText(SHEET),"A-101 — Level 1 Plan"));

console.log(`=== Result: ${pass} passed, ${fail} failed ===`);process.exit(fail?1:0);
