// i18n audit gates (issues #140, #141; ROADMAP Phase 0). Black-box: runs the
// audit script itself, so the gates it enforces are the ones CI enforces.
const { spawnSync } = require("child_process");
const path = require("path"), assert = require("assert");

const root = path.join(__dirname, "..");
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };

const run = (args) => spawnSync("node", [path.join(root, "scripts", "i18n-audit.mjs"), ...args], { encoding: "utf8" });

const audit = run(["--check"]);
ok(audit.status === 0, `i18n-audit --check must pass:\n${audit.stdout}\n${audit.stderr}`);

const gen = spawnSync("node", [path.join(root, "scripts", "gen-catalogs.mjs"), "--check"], { encoding: "utf8" });
ok(gen.status === 0, `gen-catalogs --check must pass (checked-in catalogues in sync with sources):\n${gen.stdout}\n${gen.stderr}`);

// The report itself is the evidence: exactly 10 translated locales, the
// 9 untranslated ones named, and he/fa/ur held LTR (catalogue rtl, effective ltr).
const out = audit.stdout;
ok(/translated \(10\): ar, de, en, es, fr, hi, ja, pt-BR, ru, zh-CN/.test(out), "10 translated locales");
ok(/untranslated \(9\): fa, he, it, ko, nl, pl, tr, ur, zh-TW/.test(out), "9 untranslated locales named");
for (const loc of ["fa", "he", "ur"]) {
  ok(new RegExp(`^${loc}\\s+UNTRANSLATED\\s+rtl→ltr`, "m").test(out), `${loc} is rtl in catalogue but held LTR`);
}
ok(/hi \(859 untranslated entries\)/.test(out), "Hindi's 859 untranslated catalogue entries are reported, not hidden");

// Item 15: the report carries coverage % per language, the dead-key
// report, and the CSS-fragment-key count (not just the gates).
ok(/coverage/.test(out), "report has a coverage column");
// 2026-11-28: +34 home/workspace UI strings translated into all 9 gen locales
// (live-site remark: Arabic was partial) grew the union 3431→3465; each locale
// gained exactly one untranslated marker (the brand "Open BIM Studio" now stays
// Latin instead of being translated as the verb "open").
// 2026-12-12: the five authoring.placed* messages (wall/door placed toasts) are
// called from src/features/authoring.ts, so the authoring namespace is no longer
// dead and ar's translated-key count moved 87 → 92. Coverage % is unchanged.
// 2026-12-13: the checksum-refusal strings (item 4, A/D then B) grew the union
// 3465→3475. They are hand-written Arabic, so ar's translated count and its
// untranslated marker count are unchanged; hi simply has seven more English
// fallbacks.
ok(/^ar\s+translated\s+rtl→rtl\s+92\s+5\s+3475\s+74\s+yes\s+97\.9%/m.test(out), "ar coverage is 97.9%");
ok(/^hi\s+translated\s+ltr→ltr\s+15\s+4\s+3475\s+859\s+yes\s+75\.3%/m.test(out), "hi coverage is 75.3%");
ok(/css-fragment keys: 0 in all catalogues/.test(out), "CSS-fragment keys reported (0)");
// 2026-12-19: the Instinct link button calls t("app.close") for its Close action, so the
// app namespace has a call site again and leaves the dead-key report; five remain.
ok(/dead-key report \(JSON namespaces with no call site in src\/ — kept, key migration pending\): clash \(32 keys\), camera \(4 keys\), cost \(6 keys\), options \(6 keys\)/.test(out), "dead-key report names the five dead namespaces");

// The stale-key diff (Gate 2) names added/removed/changed keys: exercise
// the exported pure helper directly.
const diffProbe = spawnSync("node", ["--input-type=module", "-e",
  `import { diffGenEntries } from "file://${path.join(root, "scripts", "i18n-audit.mjs").replace(/\\/g, "/")}";` +
  ` const d = diffGenEntries({ x: "1", y: "2", z: "3" }, { x: "1", y: "CHANGED", w: "4" });` +
  ` if (JSON.stringify(d.added) !== '["w"]' || JSON.stringify(d.removed) !== '["z"]' || JSON.stringify(d.changed) !== '["y"]') { console.error("diff mismatch", d); process.exit(1); }`,
], { encoding: "utf8" });
ok(diffProbe.status === 0, `diffGenEntries names added/removed/changed keys:\n${diffProbe.stdout}\n${diffProbe.stderr}`);


// Every t("namespace.key") the app asks for must exist in the English catalogue. A missing key does not fall
// back: i18n returns the key itself, so the person reads "familyCreator.auto.title" in the middle of a panel.
// That shipped once (the family creator table section's 20 strings sat under familyCreator.cat.auto while the
// panel asked for familyCreator.auto), and the dead-key report above catches only the other direction.
const fs = require("fs");
function flattenCatalog(node, prefix = "", out = new Set()) {
  for (const [k, v] of Object.entries(node ?? {})) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") out.add(key);
    else if (v && typeof v === "object") {
      const leaves = Object.keys(v);
      const isPlural = leaves.length > 0 && leaves.every((l) => ["zero", "one", "two", "few", "many", "other"].includes(l));
      if (isPlural) out.add(key); else flattenCatalog(v, key, out);
    }
  }
  return out;
}
function srcFiles(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) { if (name !== "node_modules" && !name.startsWith(".")) srcFiles(p, out); }
    else if ([".ts", ".tsx"].includes(path.extname(name))) out.push(p);
  }
  return out;
}
// Literal keys, plus keys built at run time from a prefix (t(`familyCreator.auto.unit_${u}`),
// t("familyCreator.url.err." + k)) as a namespace: at least one catalogue key must sit under the prefix.
// A literal whose first segment is not a top-level catalogue namespace is not an i18n key (several modules
// have a local `t`: a plate thickness, a parameter), so it is counted and skipped, never failed.
function missingKeys(catalogPath, srcDir) {
  const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
  const keys = flattenCatalog(catalog);
  const namespaces = new Set(Object.keys(catalog));
  const missing = [], missingPrefixes = [];
  const checked = new Set();
  let prefixes = 0, skipped = 0;
  const has = (prefix) => { for (const k of keys) if (k.startsWith(prefix)) return true; return false; };
  for (const file of srcFiles(srcDir)) {
    const text = fs.readFileSync(file, "utf8");
    const rel = path.relative(root, file).split(path.sep).join("/");
    const lineOf = (i) => text.slice(0, i).split("\n").length;
    for (const m of text.matchAll(/\bt\(\s*"([^"\\$\n]+)"|\bt\(\s*'([^'\\$\n]+)'/g)) {
      const key = m[1] ?? m[2];
      if (!namespaces.has(key.split(".")[0])) { skipped++; continue; }
      if (key.endsWith(".")) { prefixes++; if (!has(key)) missingPrefixes.push({ prefix: key, where: `${rel}:${lineOf(m.index)}` }); continue; }
      checked.add(key);
      if (!keys.has(key)) missing.push({ key, where: `${rel}:${lineOf(m.index)}` });
    }
    for (const m of text.matchAll(/\bt\(\s*`([^`\\$\n]*)\$\{/g)) {
      const prefix = m[1];
      if (!prefix || !namespaces.has(prefix.split(".")[0])) { skipped++; continue; }
      prefixes++;
      if (!has(prefix)) missingPrefixes.push({ prefix, where: `${rel}:${lineOf(m.index)}` });
    }
  }
  return { missing, missingPrefixes, prefixes, skipped, checked: checked.size };
}
const live = missingKeys(path.join(root, "src", "locales", "en.json"), path.join(root, "src"));
ok(live.missing.length === 0 && live.missingPrefixes.length === 0,
  `every key the app asks for is in en.json; missing: ${JSON.stringify([...live.missing, ...live.missingPrefixes].slice(0, 10))}`);
ok(live.checked > 100, `the scan found the app's keys (${live.checked} literal keys, ${live.prefixes} prefixes, ${live.skipped} non-i18n t() calls skipped)`);

// The check must be able to fail, on the exact shape that shipped: "auto" one level too deep.
const probeDir = fs.mkdtempSync(path.join(root, ".i18n-key-probe-"));
try {
  fs.mkdirSync(path.join(probeDir, "src"), { recursive: true });
  fs.writeFileSync(path.join(probeDir, "en.json"), JSON.stringify({ familyCreator: { cat: { auto: { title: "Catalogue table" } } } }));
  fs.writeFileSync(path.join(probeDir, "src", "panel.ts"), 'const a = t("familyCreator.auto.title");\nconst b = t(`familyCreator.auto.unit_${u}`);\n');
  const bad = missingKeys(path.join(probeDir, "en.json"), path.join(probeDir, "src"));
  ok(bad.missing.length === 1 && bad.missing[0].key === "familyCreator.auto.title", "a key nested one level too deep is reported");
  ok(bad.missingPrefixes.length === 1 && bad.missingPrefixes[0].prefix === "familyCreator.auto.unit_", "a prefix with nothing under it is reported");
} finally {
  fs.rmSync(probeDir, { recursive: true, force: true });
}

console.log(`i18n-audit: ${n} assertions passed`);
