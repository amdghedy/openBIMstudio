/**
 * Per-user credentials unit tests (P0-03 G1/G8) — server/users.mjs.
 *
 * Pure module tests (file tests use a temp dir): token issuance, hash
 * storage, timing-safe verification, disable, and file round-trips.
 * Run: node tests/server-users.test.cjs
 */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

let pass = 0, fail = 0;
const failures = [];
function t(name, fn) {
  try {
    fn();
    pass++;
    console.log("  PASS " + name);
  } catch (e) {
    fail++;
    failures.push(name + ": " + e.message);
    console.log("  FAIL " + name + ": " + e.message);
  }
}

(async () => {
  const m = await import("../server/users.mjs");
  console.log("\n=== Server users tests ===\n");

  t("newUserToken: prefixed, long, unique", () => {
    const a = m.newUserToken();
    const b = m.newUserToken();
    assert.ok(a.startsWith("usr_"), a);
    assert.ok(a.length >= 64, String(a.length));
    assert.notStrictEqual(a, b);
  });

  t("hashUserToken: deterministic SHA-256 hex, never the raw token", () => {
    const tok = m.newUserToken();
    const h1 = m.hashUserToken(tok);
    const h2 = m.hashUserToken(tok);
    assert.match(h1, /^[0-9a-f]{64}$/);
    assert.strictEqual(h1, h2);
    assert.ok(!h1.includes(tok.slice(4, 12)), "hash must not contain the token");
    assert.notStrictEqual(m.hashUserToken(m.newUserToken()), h1);
  });

  t("hashesEqual: equal only for identical digests", () => {
    const h = m.hashUserToken("usr_abc");
    assert.strictEqual(m.hashesEqual(h, h), true);
    assert.strictEqual(m.hashesEqual(h, m.hashUserToken("usr_abd")), false);
    assert.strictEqual(m.hashesEqual(h, "short"), false);
    assert.strictEqual(m.hashesEqual(h, null), false);
  });

  t("createUser: record + one-time token; raw token never stored", () => {
    const { user, token } = m.createUser([], { name: "Alice", admin: true });
    assert.match(user.id, /^u-[0-9a-f]{16}$/);
    assert.strictEqual(user.name, "Alice");
    assert.strictEqual(user.admin, true);
    assert.strictEqual(user.disabled, false);
    assert.strictEqual(user.tokenHash, m.hashUserToken(token));
    assert.ok(!("token" in user), "the record must not carry the raw token");
    assert.ok(token.startsWith("usr_"));
  });

  t("createUser: name is required and bounded", () => {
    assert.ok(m.createUser([], { name: "" }).error, "empty name rejected");
    assert.ok(m.createUser([], {}).error, "missing name rejected");
    const { user } = m.createUser([], { name: "  Bob  " });
    assert.strictEqual(user.name, "Bob", "name is trimmed");
    const long = m.createUser([], { name: "x".repeat(200) });
    assert.strictEqual(long.user.name.length, 100, "name capped at 100 chars");
  });

  t("verifyUserToken: valid token resolves, wrong token does not", () => {
    const a = m.createUser([], { name: "Alice" });
    const b = m.createUser([a.user], { name: "Bob" });
    const users = [a.user, b.user];
    assert.strictEqual(m.verifyUserToken(users, a.token).id, a.user.id);
    assert.strictEqual(m.verifyUserToken(users, b.token).id, b.user.id);
    assert.strictEqual(m.verifyUserToken(users, "usr_nonexistent"), null);
    assert.strictEqual(m.verifyUserToken(users, ""), null);
    assert.strictEqual(m.verifyUserToken(users, null), null);
    // The master token is not a user token: it must not resolve here
    // (the server checks it first, separately).
    assert.strictEqual(m.verifyUserToken(users, "test-server-token-32-chars-secret!!"), null);
  });

  t("verifyUserToken: a disabled user never authenticates", () => {
    const { user, token } = m.createUser([], { name: "Mallory" });
    const disabled = { ...user, disabled: true };
    assert.strictEqual(m.verifyUserToken([disabled], token), null);
    assert.strictEqual(m.verifyUserToken([user], token).id, user.id);
  });

  t("sanitizeUser: rejects bad ids and hashes, keeps the rest", () => {
    assert.strictEqual(m.sanitizeUser(null), null);
    assert.strictEqual(m.sanitizeUser({ id: "alice", tokenHash: "x".repeat(64) }), null, "bad id");
    assert.strictEqual(m.sanitizeUser({ id: "u-0123456789abcdef", tokenHash: "zz" }), null, "bad hash");
    const good = m.sanitizeUser({ id: "u-0123456789abcdef", name: "  Al  ", tokenHash: "a".repeat(64), admin: true, disabled: false, createdAt: 123 });
    assert.deepStrictEqual(good, { id: "u-0123456789abcdef", name: "Al", tokenHash: "a".repeat(64), admin: true, disabled: false, createdAt: 123 });
  });

  t("publicUser: everything except the credential hash", () => {
    const { user } = m.createUser([], { name: "Alice", admin: true });
    const pub = m.publicUser(user);
    assert.strictEqual(pub.id, user.id);
    assert.strictEqual(pub.name, "Alice");
    assert.strictEqual(pub.admin, true);
    assert.ok(!("tokenHash" in pub));
    assert.ok(!("token" in pub));
  });

  t("loadUsersFile/saveUsersFile: round-trip; missing file is empty, corrupt is flagged", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "obs-users-"));
    try {
      const file = path.join(dir, "users.json");
      const missing = m.loadUsersFile(file);
      assert.deepStrictEqual(missing, { users: [], corrupt: false });

      const a = m.createUser([], { name: "Alice" });
      const b = m.createUser([a.user], { name: "Bob", admin: true });
      const saved = m.saveUsersFile(file, [a.user, b.user]);
      assert.strictEqual(saved.ok, true);
      const loaded = m.loadUsersFile(file);
      assert.strictEqual(loaded.corrupt, false);
      assert.strictEqual(loaded.users.length, 2);
      assert.strictEqual(loaded.users[1].admin, true);
      assert.strictEqual(m.verifyUserToken(loaded.users, a.token).id, a.user.id);

      fs.writeFileSync(file, "{ not json");
      const corrupt = m.loadUsersFile(file);
      assert.deepStrictEqual(corrupt.users, []);
      assert.strictEqual(corrupt.corrupt, true);

      fs.writeFileSync(file, JSON.stringify({ users: [{ id: "bad", tokenHash: "x" }, a.user] }));
      const partial = m.loadUsersFile(file);
      assert.strictEqual(partial.corrupt, true, "an invalid record flags the file");
      assert.strictEqual(partial.users.length, 1, "the valid record still loads");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  console.log(`\n=== Result: ${pass} passed, ${fail} failed ===`);
  if (failures.length) console.log(failures.join("\n"));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("HARNESS ERROR", e); process.exit(1); });
