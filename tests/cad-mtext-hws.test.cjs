/* MTEXT \H (height), \W (width factor) and \S (stacked fraction) reach the runs, not the text. */
const {execSync}=require("child_process");const fs=require("fs"),os=require("os"),path=require("path"),assert=require("assert");
const out=fs.mkdtempSync(path.join(os.tmpdir(),"mthws-"));
fs.symlinkSync(path.join(__dirname,"..","node_modules"),path.join(out,"node_modules"),"junction");
execSync(`npx tsc src/modules/drawings/mtext.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck`,{stdio:"inherit"});
const find=(d,n)=>{for(const f of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,f.name);if(f.isDirectory()){const r=find(p,n);if(r)return r}else if(f.name===n)return p}};
const {mtextRuns}=require(find(out,"mtext.js"));
let pass=0,fail=0;const t=(n,f)=>{try{f();pass++;console.log("  PASS "+n)}catch(e){fail++;console.log("  FAIL "+n+": "+e.message)}};

t("\\H2.5x scales the run's height and prints no code",()=>{
  // Like \f and \C in this decoder, an inline code applies until the next code
  // of its kind: the closing brace does not end it (the codebase's documented
  // semantics, locked by tests/mtext.test.cjs). The text carries no code either way.
  const r=mtextRuns("A\\H2.5x;B");
  const b=r.find(x=>x.text==="B");
  assert.ok(b,"run B exists: "+JSON.stringify(r.map(x=>x.text)));
  assert.strictEqual(b.heightScale,2.5);
  assert.strictEqual(r.map(x=>x.text).join(""),"AB");
});
t("\\H250; is an absolute height",()=>{
  const b=mtextRuns("{\\H250;T}").find(x=>x.text==="T");
  assert.strictEqual(b.heightAbs,250);
  assert.strictEqual(b.heightScale,undefined);
});
t("\\W70 sets a 0.7 width factor",()=>{
  const b=mtextRuns("{\\W70;W}").find(x=>x.text==="W");
  assert.strictEqual(b.widthFactor,0.7);
});
t("\\S1^2 stacks without a bar, \\S1/2 with one",()=>{
  const hat=mtextRuns("\\S1^2;")[0];
  assert.ok(hat.stack,"stack run: "+JSON.stringify(hat));
  assert.deepStrictEqual(hat.stack,{num:"1",den:"2",bar:false});
  const bar=mtextRuns("\\S1/2;")[0];
  assert.deepStrictEqual(bar.stack,{num:"1",den:"2",bar:true});
});
t("a stack keeps its neighbours as separate runs",()=>{
  const r=mtextRuns("before \\S3/4; after");
  assert.strictEqual(r.map(x=>x.text).join(""),"before 3/4 after");
  assert.ok(r[1].stack);
});
t("height and colour ride together",()=>{
  const r=mtextRuns("{\\C1;\\H2x;big}");
  const b=r.find(x=>x.text==="big");
  assert.strictEqual(b.color,1);assert.strictEqual(b.heightScale,2);
});
t("a run without the codes carries none of them",()=>{
  const r=mtextRuns("plain");
  assert.deepStrictEqual(r,[{text:"plain"}]);
});
console.log(`=== Result: ${pass} passed, ${fail} failed ===`);
process.exit(fail?1:0);
