const { execSync } = require("child_process"); const fs=require("fs"),os=require("os"),path=require("path"),assert=require("assert");
const out=fs.mkdtempSync(path.join(os.tmpdir(),"kbp-"));
execSync(`npx tsc src/modules/mep/kb-csd-profile.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,{stdio:"inherit"});
const kb=require(path.join(out,"kb-csd-profile.js"));
let pass=0,fail=0;const t=(n,f)=>{try{f();pass++;console.log("  PASS "+n)}catch(e){fail++;console.log("  FAIL "+n+": "+e.message)}};

t("a profile with rules is persisted",()=>{
  const p=kb.createKbCsdProfile({id:"p1",name:"Project CSD rules",jurisdiction:"project-defined"});
  const added=kb.addKbCsdRule(p,{id:"r1",title:"Duct to pipe clearance",kind:"pair-clearance",systems:["supply-air","domestic-cold-water"],value:0.15,approval:"draft",source:{kind:"project-specification",documentId:"MEP-STD-001",clause:"5.2",revision:"A"}});
  assert.ok(added.applied, JSON.stringify(added.diagnostics));
  const stored=kb.profileForPersistence(added.profile);
  assert.ok(stored);
  assert.strictEqual(stored.rules.length,1);
});
t("a profile with no rules is still persisted, because its header is project data",()=>{
  const p=kb.createKbCsdProfile({id:"p1",name:"Site standards 2026",jurisdiction:"Cairo",revision:"B"});
  assert.strictEqual(p.rules.length,0);
  const stored=kb.profileForPersistence(p);
  assert.ok(stored,"a rule-less profile must not be dropped on save");
  assert.strictEqual(stored.name,"Site standards 2026");
  assert.strictEqual(stored.jurisdiction,"Cairo");
  assert.strictEqual(stored.revision,"B");
});
t("nothing at all is not persisted",()=>{
  assert.strictEqual(kb.profileForPersistence(null),undefined);
  assert.strictEqual(kb.profileForPersistence(undefined),undefined);
});
t("a malformed object is not persisted",()=>{
  assert.strictEqual(kb.profileForPersistence({name:"no rules array"}),undefined);
});
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail?1:0);
