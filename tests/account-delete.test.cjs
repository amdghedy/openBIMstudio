// Account deletion — behavioural test of the Durable Object (in-memory storage) plus UI wiring guards.
const fs = require("fs"), path = require("path"), assert = require("assert"), Module = require("module");
const root = path.join(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(root, ...p), "utf8");

function transpile(source) {
  try {
    const ts = require("typescript");
    return ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  } catch {
    const { stripTypeScriptTypes } = Module; // Node ≥ 22.13 fallback when typescript is not installed
    const js = stripTypeScriptTypes(source, { mode: "transform" });
    return js.replace(/^export (async )?(function|class|const|let) /gm, "$1$2 $3").replace(/^export \{[^}]*\};?$/gm, "");
  }
}

async function load() {
  const file = path.join(root, "worker", "auth.ts");
  let out = transpile(read("worker", "auth.ts"));
  if (!/exports\./.test(out) && !/Object.defineProperty\(exports/.test(out)) {
    // strip-types fallback: expose AuthVault manually
    out += "\nmodule.exports = { AuthVault };";
  }
  const m = new Module(file, module);
  m.filename = file; m.paths = Module._nodeModulePaths(path.dirname(file));
  m._compile(out, file);
  return m.exports;
}

class MemStorage {
  constructor() { this.m = new Map(); }
  async get(k) { return this.m.get(k); }
  async put(k, v) { this.m.set(k, v); }
  async delete(k) { return this.m.delete(k); }
  async list({ prefix = "", limit } = {}) {
    const out = new Map();
    for (const [k, v] of [...this.m].sort((a, b) => a[0] < b[0] ? -1 : 1)) {
      if (k.startsWith(prefix)) { out.set(k, v); if (limit && out.size >= limit) break; }
    }
    return out;
  }
}

let pass = 0, fail = 0;
const t = async (n, f) => { try { await f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e && e.stack || e)); } };

(async () => {
  const { AuthVault } = await load();
  const storage = new MemStorage();
  const vault = new AuthVault({ storage });
  const call = (p, method, body, cookie) => vault.fetch(new Request("https://do" + p, {
    method, headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined,
  }));
  const cookieOf = (res) => (res.headers.get("set-cookie") || "").split(";")[0];

  const reg = await call("/api/auth/register", "POST", { email: "a@x.io", password: "correct horse 1", name: "A" });
  assert.equal(reg.status, 200, "register");
  const cookie = cookieOf(reg);
  const other = await call("/api/auth/register", "POST", { email: "b@x.io", password: "another pass 22", name: "B" });
  const otherCookie = cookieOf(other);
  await call("/api/projects", "POST", { id: "p1", name: "One", data: "x".repeat(10) }, cookie);
  await call("/api/projects", "POST", { id: "p1", name: "Other", data: "y" }, otherCookie);
  await call("/api/user/state", "PUT", { state: { k: 1 } }, cookie);
  await storage.put("rt:abc", { e: "a@x.io", exp: Date.now() + 1000 });
  await storage.put("rt:def", { e: "b@x.io", exp: Date.now() + 1000 });

  await t("requires a session", async () => {
    assert.equal((await call("/api/auth/delete-account", "POST", { password: "correct horse 1" })).status, 401);
  });
  await t("wrong password deletes nothing", async () => {
    const r = await call("/api/auth/delete-account", "POST", { password: "nope" }, cookie);
    assert.equal(r.status, 401);
    assert.ok(await storage.get("u:a@x.io"));
  });
  await t("correct password erases every key of that user and only theirs", async () => {
    const r = await call("/api/auth/delete-account", "POST", { password: "correct horse 1" }, cookie);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("set-cookie") || "", /Max-Age=0/);
    const left = [...storage.m.keys()].filter((k) => k.includes("a@x.io"));
    assert.deepEqual(left, [], "leftover keys: " + left.join(","));
    assert.equal(await storage.get("rt:abc"), undefined);
    assert.ok(await storage.get("u:b@x.io"), "other user kept");
    assert.ok(await storage.get("rt:def"), "other user's token kept");
    assert.ok([...storage.m.keys()].some((k) => k.startsWith("p:b@x.io:")), "other user's project kept");
  });
  await t("old session cookie no longer works", async () => {
    const me = await (await call("/api/auth/me", "GET", null, cookie)).json();
    assert.equal(me.user, null);
    assert.equal((await call("/api/projects", "GET", null, cookie)).status, 401);
  });
  await t("email can be registered again afterwards", async () => {
    assert.equal((await call("/api/auth/register", "POST", { email: "a@x.io", password: "brand new pass 3", name: "A2" })).status, 200);
  });
  await t("google account must type its email", async () => {
    await call("/api/auth/google-upsert", "POST", { email: "g@x.io", name: "G", googleId: "1" });
    // sign a session for it by reusing the vault's own register cookie logic is not possible; assert the guard in source instead
    const src = read("worker", "auth.ts");
    assert.match(src, /confirmEmail\s*\?\?\s*""\)\.trim\(\)\.toLowerCase\(\) !== user\.email/);
  });
  await t("UI: menu item, masked password field, reload after delete", () => {
    const ui = read("src", "features", "cloud-account.ts");
    assert.match(ui, /menuItem\(menu, "Delete my account…"/);
    assert.match(ui, /secret: true/);
    assert.match(ui, /\/api\/auth\/delete-account/);
    assert.match(read("src", "features", "form-modal.ts"), /if \(field\.secret\) input\.type = "password"/);
  });
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
