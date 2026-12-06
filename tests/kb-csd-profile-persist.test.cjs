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
t("the session mirror keeps a header edit that no project file has saved yet",()=>{
  const store=new Map();
  globalThis.localStorage={getItem:(k)=>store.has(k)?store.get(k):null,setItem:(k,v)=>store.set(k,String(v)),removeItem:(k)=>store.delete(k)};
  const p=kb.createKbCsdProfile({id:"p1",name:"Site standards 2026",jurisdiction:"Cairo",revision:"B"});
  kb.saveKbCsdProfileSession(p);
  assert.ok(store.has(kb.KB_CSD_SESSION_KEY),"the mirror is written under its own key");
  const back=kb.loadKbCsdProfileSession();
  assert.ok(back,"a mirrored profile is read back");
  assert.strictEqual(back.name,"Site standards 2026");
  assert.strictEqual(back.jurisdiction,"Cairo");
  assert.strictEqual(back.revision,"B");
});
t("clearing the mirror leaves nothing behind, so a project without a profile does not resurrect the old one",()=>{
  const store=new Map();
  globalThis.localStorage={getItem:(k)=>store.has(k)?store.get(k):null,setItem:(k,v)=>store.set(k,String(v)),removeItem:(k)=>store.delete(k)};
  kb.saveKbCsdProfileSession(kb.createKbCsdProfile({id:"p1",name:"Old",jurisdiction:"Cairo"}));
  kb.saveKbCsdProfileSession(null);
  assert.strictEqual(kb.loadKbCsdProfileSession(),null);
  assert.strictEqual(store.size,0);
});
t("a corrupt or invalid mirror is ignored rather than repaired",()=>{
  const store=new Map([[kb.KB_CSD_SESSION_KEY,"{not json"]]);
  globalThis.localStorage={getItem:(k)=>store.has(k)?store.get(k):null,setItem:(k,v)=>store.set(k,String(v)),removeItem:(k)=>store.delete(k)};
  assert.strictEqual(kb.loadKbCsdProfileSession(),null);
  store.set(kb.KB_CSD_SESSION_KEY,JSON.stringify({name:"no rules array"}));
  assert.strictEqual(kb.loadKbCsdProfileSession(),null);
  store.set(kb.KB_CSD_SESSION_KEY,JSON.stringify({schemaVersion:1,id:"x",name:"Bad",jurisdiction:"Cairo",revision:"",rules:[{id:"r",kind:"nope"}]}));
  assert.strictEqual(kb.loadKbCsdProfileSession(),null,"a profile that fails validation must not feed the solver");
});
t("no storage at all is not a crash",()=>{
  delete globalThis.localStorage;
  kb.saveKbCsdProfileSession(kb.createKbCsdProfile({id:"p1",name:"x",jurisdiction:"y"}));
  assert.strictEqual(kb.loadKbCsdProfileSession(),null);
});
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail?1:0);
