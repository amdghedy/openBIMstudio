// Forgot-password + remembered logins + Google popup — drift-guard test.
//
// Guards the three auth UX upgrades:
//   1. Forgot password: /api/auth/forgot issues a single-use SHA-256-stored
//      token (rate-limited), /api/auth/reset consumes it, updates the hash and
//      signs the user in; the worker emails the link when RESEND_API_KEY is
//      set and otherwise returns the one-time code for the UI to open the
//      reset form directly (X-3: never in a URL).
//   2. Google popup flow: ?popup=1 → state=popup → the callback returns a
//      self-closing page that postMessages the opener; the client listens for
//      obs-oauth messages and falls back to the full-page redirect when the
//      popup is blocked; the top-level callback lands on /?signedin=1.
//   3. Remembered logins: the last emails live in localStorage and surface as
//      "Continue as" chips; sign-in/register/google success remembers them.
//   4. Google error callback: an error=access_denied (Testing mode, cancelled consent) and the other
//      Google errors get a plain sentence of ours, checked before the state check; Google's own text is never shown.
const fs = require("fs"), path = require("path"), os = require("os"), assert = require("assert");
const { execSync } = require("child_process");
const { isWired } = require("../scripts/ci-battery-rules.cjs");

const read = (...p) => fs.readFileSync(path.join(__dirname, "..", ...p), "utf8");
const auth = read("worker", "auth.ts");
const worker = read("worker", "index.ts");
const acct = read("src", "features", "cloud-account.ts");
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
const src = (text, startMarker, endMarker) => {
  const i = text.indexOf(startMarker);
  assert.ok(i >= 0, "marker not found: " + startMarker);
  return text.slice(i, text.indexOf(endMarker, i) + endMarker.length);
};

// ── 1. worker: forgot + reset endpoints ──
t("auth.ts: DO routes forgot + reset", () => {
  assert.ok(auth.includes('path === "/api/auth/forgot" && request.method === "POST"'), "forgot route missing");
  assert.ok(auth.includes('path === "/api/auth/reset" && request.method === "POST"'), "reset route missing");
});

t("auth.ts: reset token is random 32 bytes, SHA-256-stored, 30-min TTL, single-use", () => {
  const fn = src(auth, "private async forgotPassword", "\n  /** Consumes a reset token");
  assert.ok(/new Uint8Array\(32\)/.test(fn), "token must be 32 random bytes");
  assert.ok(/rt:\$\{await sha256hex\(token\)\}/.test(fn), "token must be stored as SHA-256");
  assert.ok(/RESET_TTL_MS/.test(fn), "expiry must use RESET_TTL_MS");
  assert.ok(/FORGOT_MAX_PER_MIN/.test(fn), "forgot must be rate-limited");
  assert.ok(/user\.provider !== "password"/.test(fn), "google-only accounts must not get reset links");
  const reset = src(auth, "private async resetPassword", "\n  private async listProjects");
  assert.ok(/await this\.storage\.delete\(recordKey\)/.test(reset), "token must be burned (single-use)");
  assert.ok(/password\.length < 6/.test(reset), "reset must enforce the 6-char minimum");
  // The helper is sessionCookie() on main and was setCookie() on this branch;
  // the merge kept main's name, so the assertion follows the helper, not the name.
  assert.ok(/sessionCookie\(session\)/.test(reset), "reset must sign the user in");
});

t("auth.ts: storage layout documents f: and rt: keys", () => {
  assert.ok(auth.includes("f:<email>:<minute>"), "forgot rate-limit key undocumented");
  assert.ok(auth.includes("rt:<sha256(token)>"), "reset token key undocumented");
  assert.ok(/POST \/api\/auth\/forgot/.test(auth), "forgot endpoint undocumented");
  assert.ok(/POST \/api\/auth\/reset/.test(auth), "reset endpoint undocumented");
});

t("auth.ts: sendResetEmail uses Resend only when RESEND_API_KEY exists", () => {
  const fn = src(auth, "export async function sendResetEmail", "\n/**\n * Tiny self-closing page");
  assert.ok(/if \(!env\.RESEND_API_KEY\) return false;/.test(fn), "must bail without RESEND_API_KEY");
  assert.ok(auth.includes("api.resend.com/emails"), "Resend API host missing");
});

// ── 2. worker: Google popup + forgot orchestration ──
t("auth.ts: google start carries state=popup; callback page postMessages + closes", () => {
  // The end marker has to be the next thing after the start URL in the resolved
  // file, where main's helpers sit between it and googleSetupPage.
  const start = src(auth, "export function googleStartUrl", "\n/** Split the OAuth `state`");
  // Resolved deliberately: main builds "<mode>.<nonce>" and checks the nonce
  // against its cookie in the callback, which is the CSRF binding we kept. The
  // branch's bare `state` was the older behaviour and is no longer emitted.
  assert.ok(start.includes('state: `${popup ? "popup" : "app"}'), "start must carry the nonce-bound state");
  assert.ok(/prompt: "select_account"/.test(start), "select_account must stay (remembers previous accounts)");
  const cb = src(auth, "export function googlePopupCallbackPage", "\n/** Exchange the consent code");
  assert.ok(/window\.opener\.postMessage/.test(cb), "popup page must message the opener");
  assert.ok(/window\.close\(\)/.test(cb), "popup page must close itself");
  assert.ok(/obs-oauth/.test(cb), "popup message must use the obs-oauth type");
});

t("index.ts: forgot is orchestrated and never returns the token", () => {
  const fn = src(worker, 'url.pathname === "/api/auth/forgot"', 'url.pathname.startsWith("/api/auth/")');
  assert.ok(fn.includes("sendResetEmail(env, email, resetUrl)"), "worker must try to email the link");
  // Anyone can POST anyone's email: returning the token when mail is
  // unconfigured was account takeover. It must never be in the response.
  assert.ok(!fn.includes("resetToken"), "the reset token must never be returned to the requester");
  assert.ok(fn.includes("mailSent: mailed"), "the response reports only whether mail was sent");
  assert.ok(fn.includes("hasAccount && body.token"), "mail is attempted only for real accounts");
});

t("index.ts: auth forwarding is a public allowlist, default-deny", () => {
  const fn = src(worker, 'url.pathname.startsWith("/api/auth/")', "return env.ASSETS.fetch(request);");
  assert.ok(fn.includes("PUBLIC_AUTH_ROUTES"), "forwarding must check an explicit allowlist");
  for (const p of ["/api/auth/register", "/api/auth/login", "/api/auth/me", "/api/auth/logout", "/api/auth/delete-account", "/api/auth/reset"]) {
    assert.ok(fn.includes(`"${p}"`), p + " must stay public");
  }
  // Internal-only routes must not be allowlisted: google-upsert issues a
  // session for a supplied email (callback-only), fetch-slot is worker-only.
  assert.ok(!fn.includes('"/api/auth/google-upsert"'), "google-upsert must never be externally reachable");
  assert.ok(!fn.includes('"/api/auth/fetch-slot"'), "fetch-slot must never be externally reachable");
});

t("index.ts: callback branches popup vs top-level /?signedin=1", () => {
  const fn = src(worker, 'url.pathname === "/api/auth/google/callback"', 'url.pathname === "/api/auth/forgot"');
  assert.ok(fn.includes('parseOauthState(new URL(request.url).searchParams.get("state")).popup'), "callback must read the popup state");
  assert.ok(fn.includes('location: "/?signedin=1"'), "top-level flow must land on /?signedin=1");
  assert.ok(fn.includes('googlePopupCallbackPage(true, "", setCookie)'), "popup success page missing");
  assert.ok(fn.includes("RESEND_API_KEY?") || worker.includes("RESEND_API_KEY?"), "Env must declare RESEND_API_KEY");
});

t("index.ts: Google popup and full-page callbacks both set the session cookie", () => {
  const start = worker.indexOf("        // Popup: tell the opener and close.");
  const end = worker.indexOf("      } catch (cause)", start);
  assert.ok(start >= 0 && end > start, "success response branch missing");
  // The resolved callback clears main's OAuth nonce cookie on its error paths,
  // so the sandbox supplies it alongside the session cookie it already stubbed.
  const respond = new Function("popup", "googlePopupCallbackPage", "setCookie", "finish", "clearOauthNonceCookie", "oauthStateValid", worker.slice(start, end));
  const cookie = "obs_session=test-session; Path=/; HttpOnly; Secure; SameSite=Lax";
  for (const popup of [true, false]) {
    const response = respond(popup, (_ok, _message, sessionCookie) => new Response("popup-success", {
      headers: { "content-type": "text/html; charset=utf-8", "set-cookie": sessionCookie },
    }), cookie, response => response, () => "obs_oauth=; Path=/api/auth/google; Max-Age=0", () => true);
    // The resolved callback also clears the OAuth nonce cookie on success, so
    // the response carries two set-cookie values; the session one must be there.
    assert.ok((response.headers.get("set-cookie") || "").includes(cookie),
      `${popup ? "popup" : "full-page"} success must preserve the AuthVault cookie`);
    if (popup) {
      assert.strictEqual(response.status, 200);
      assert.ok(response.headers.get("content-type").includes("text/html"));
    } else {
      assert.strictEqual(response.status, 302);
      assert.strictEqual(response.headers.get("location"), "/?signedin=1");
    }
  }
});

// ── 3. client: forgot dialog, reset dialog, URL landings ──
t("cloud-account: forgot dialog requests /api/auth/forgot and shows the mail message", () => {
  assert.ok(acct.includes('async function openForgotDialog'), "openForgotDialog missing");
  const fn = src(acct, "async function openForgotDialog", "// ── URL landings");
  assert.ok(fn.includes('"/api/auth/forgot"'), "forgot dialog must call the endpoint");
  // The token is never returned to the requester, so the dialog must not
  // expect one; the reset form opens only from the emailed ?reset= link.
  assert.ok(!fn.includes("res.resetToken"), "the dialog must not expect a returned token");
  assert.ok(fn.includes("res.mailSent"), "the dialog reports whether mail was sent");
  assert.ok(!fn.includes("res.resetUrl"), "the reset token must never be rendered as a link");
  assert.ok(fn.includes("Enter a valid email address"), "email pre-validation missing");
  assert.ok(fn.includes("← Back to sign in"), "back navigation missing");
});

t("cloud-account: reset dialog posts /api/auth/reset with confirm + auto sign-in", () => {
  const fn = src(acct, "async function openResetDialog", "// ── URL landings");
  assert.ok(fn.includes('"/api/auth/reset"'), "reset dialog must call the endpoint");
  assert.ok(fn.includes("don't match"), "password confirmation missing");
  assert.ok(fn.includes("await refreshAccountState()"), "reset must refresh the session");
  assert.ok(fn.includes("Password updated"), "success toast missing");
});

t("cloud-account: handleAuthUrlParams reacts to ?reset= and ?signedin=1, cleans the URL", () => {
  assert.ok(acct.includes("export function handleAuthUrlParams"), "handleAuthUrlParams must be exported");
  const fn = src(acct, "export function handleAuthUrlParams", "// ── cloud project vault");
  assert.ok(fn.includes('url.searchParams.get("reset")'), "reset param missing");
  assert.ok(fn.includes('"signedin"') && fn.includes("Welcome back"), "google welcome-back missing");
  assert.ok(fn.includes("history.replaceState"), "address bar must be cleaned");
  assert.ok(acct.includes("handleAuthUrlParams();"), "setupCloudAccount must call handleAuthUrlParams");
});

t("cloud-account: sign-in dialog has Forgot password? + remembered chips + Enter flow", () => {
  assert.ok(acct.includes('"Forgot password?"'), "forgot link missing");
  assert.ok(acct.includes("openForgotDialog(emailInput.value)"), "forgot must carry the typed email");
  assert.ok(acct.includes("Continue as ${em}"), "remembered-login chips missing");
  assert.ok(acct.includes("emailInput.value = remembered[0]"), "last email must prefill");
  assert.ok(acct.includes('function rememberedEmails'), "rememberedEmails helper missing");
  assert.ok(acct.includes("function rememberEmail"), "rememberEmail helper missing");
  assert.ok(src(acct, "async function doSubmit", "  submit.onclick").includes("rememberEmail(email)"), "sign-in must remember the email");
  const enter = src(acct, "emailInput.addEventListener(\"keydown\"", "  body.append(google, orLine, err, submit, forgot, swap, note);");
  assert.ok(/passInput\.focus\(\)/.test(enter), "Enter on email must move to the password field");
});

// ── 4. client: Google full-page OAuth (popup path removed in c404fb4) ──
t("cloud-account: full-page Google OAuth with server status pre-check and remembered account", () => {
  const fn = src(acct, "function openGoogleOAuth", "async function api<");
  assert.ok(fn.includes('d.type !== "obs-oauth"'), "message filter missing");
  assert.ok(fn.includes("e.origin !== location.origin"), "postMessage origin check missing");
  assert.ok(fn.includes("rememberEmail(currentUser!.email)"), "google success must remember the account");
  assert.ok(!fn.includes("window.open("), "Google sign-in must not rely on a popup");
  assert.ok(fn.includes('fetch("/api/auth/google/status", { credentials: "same-origin" })'), "must check the auth API on this host first");
  assert.ok(fn.includes("body.configured"), "must report when Google sign-in is not configured");
  assert.ok(fn.includes('window.location.href = "/api/auth/google/start"'), "must continue to the full-page start URL");
  assert.ok(!fn.includes("popup=1"), "full-page flow must not request the popup state");
  assert.ok(fn.indexOf("/api/auth/google/status") < fn.indexOf('window.location.href = "/api/auth/google/start"'), "status check must come before the redirect");
  const dlg = src(acct, "google.addEventListener(\"click\"", "  const note = document.createElement");
  assert.ok(dlg.includes("openGoogleOAuth((ok) =>"), "dialog google button must call openGoogleOAuth");
});

// ── 4b. Cloudflare routing: browser navigations to /api must reach the Worker ──
t("wrangler.jsonc: assets.run_worker_first routes /api/* to the Worker (Google sign-in is a full-page navigation)", () => {
  const raw = fs.readFileSync(path.join(__dirname, "..", "wrangler.jsonc"), "utf8");
  const json = JSON.parse(raw.replace(/^\s*\/\/.*$/gm, "").replace(/,(\s*[}\]])/g, "$1"));
  const assets = json.assets || {};
  assert.strictEqual(assets.not_found_handling, "single-page-application", "SPA fallback must stay for app routes");
  const rwf = assets.run_worker_first;
  assert.ok(Array.isArray(rwf) && rwf.includes("/api/*"), "assets.run_worker_first must include /api/* or browsers get index.html for /api/auth/google/start and /callback");
  assert.ok(!rwf.some((p) => p === "/*" || p === "/"), "run_worker_first must stay scoped to /api/* so static assets stay free");
});

// ── 4c. Proxied host: the Google OAuth origin must be the browser origin ──
// Vercel rewrites /api/* to the Worker, so request.url is the Worker host. A
// redirect_uri built from it sends Google back to the Worker host, where the
// nonce cookie set on the proxied host is missing and the callback fails the
// state check: the reported symptom is "Google sign-in only works on the
// Worker host".
t("publicOrigin: OAuth origin comes from x-forwarded-host so a proxied host signs in", () => {
  assert.ok(/export function publicOrigin\(request: Request\)/.test(auth),
    "worker/auth.ts must export publicOrigin(request)");
  assert.ok(auth.includes("x-forwarded-host"), "publicOrigin must read x-forwarded-host");
  assert.ok(auth.includes("x-forwarded-proto"), "publicOrigin must read x-forwarded-proto");
  const setup = src(auth, "export function googleSetupPage(", "const redirectUri");
  assert.ok(setup.includes("publicOrigin(request)"), "googleSetupPage must build its origin with publicOrigin");
  const start = src(auth, "export function googleStartUrl(", "const popup =");
  assert.ok(start.includes("publicOrigin(request)"), "googleStartUrl must build redirect_uri from publicOrigin");
  const cb = src(auth, "export async function googleCallback(", "const tokenRes = await fetch");
  assert.ok(cb.includes("publicOrigin(request)"), "googleCallback must exchange the code with the same origin");
  assert.ok(!auth.includes("redirect_uri: `" + "${url.origin}"), "no OAuth call may keep building redirect_uri from the Worker host");
});

// ── 4d. Google error callback: say what happened, in our words ──
// worker/auth.ts has no imports, so it compiles on its own and the mapping runs for real.
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "obs-auth-ux-"));
process.on("exit", () => { try { fs.rmSync(outDir, { recursive: true, force: true }); } catch { /* */ } });
let googleCallbackError = null;
try {
  fs.writeFileSync(path.join(outDir, "package.json"), '{"type": "commonjs"}');
  execSync(
    "npx tsc worker/auth.ts --outDir " + JSON.stringify(outDir)
    + " --module commonjs --moduleResolution node --target ES2022 --skipLibCheck --noCheck",
    { cwd: path.join(__dirname, ".."), stdio: "inherit", shell: true },
  );
  const out = fs.readdirSync(outDir, { recursive: true }).find((f) => String(f).endsWith("auth.js"));
  googleCallbackError = require(path.join(outDir, String(out))).googleCallbackError;
} catch (e) { console.log("  (could not compile worker/auth.ts: " + e.message + ")"); }
const gce = (qs) => {
  assert.strictEqual(typeof googleCallbackError, "function", "googleCallbackError must be exported from worker/auth.ts");
  return googleCallbackError(new URLSearchParams(qs));
};

t("googleCallbackError: no error from Google gives null (a code, nothing at all, or an empty error)", () => {
  assert.strictEqual(gce("code=abc&state=popup.n1"), null);
  assert.strictEqual(gce(""), null);
  assert.strictEqual(gce("error="), null);
});

t("googleCallbackError: access_denied from Testing mode says sign-ins are limited to test accounts", () => {
  for (const d of [
    "Access blocked: Open BIM Studio has not completed the Google verification process",
    "Open BIM Studio is currently being tested, and can only be accessed by developer-approved testers",
    "The app is in testing and your account is not on its test users list",
  ]) {
    const r = gce("error=access_denied&error_description=" + encodeURIComponent(d) + "&state=app.n1");
    assert.ok(r, "an error result for: " + d);
    assert.strictEqual(r.kind, "google-test-users", d);
    assert.ok(/small set of test accounts/.test(r.reason), "must say sign-in is limited to test accounts");
    assert.ok(/email and password/.test(r.reason), "must offer email and password");
    assert.ok(/test list/.test(r.reason), "must say the owner can add the Google address to the test list");
  }
});

t("googleCallbackError: a plain access_denied means cancelled or refused consent", () => {
  for (const qs of ["error=access_denied", "error=access_denied&error_description=The+user+denied+access"]) {
    const r = gce(qs);
    assert.strictEqual(r.kind, "google-access-denied", qs);
    assert.ok(/cancelled or not allowed/.test(r.reason));
    assert.ok(!/test accounts/.test(r.reason), "a cancelled consent must not blame the test list");
  }
});

t("googleCallbackError: redirect_uri_mismatch and invalid_client are reported as site setup problems", () => {
  const a = gce("error=redirect_uri_mismatch");
  assert.strictEqual(a.kind, "google-redirect-uri-mismatch");
  assert.ok(/setup problem on the site/.test(a.reason) && /site owner/.test(a.reason));
  const b = gce("error=invalid_client");
  assert.strictEqual(b.kind, "google-invalid-client");
  assert.ok(/not set up correctly/.test(b.reason) && /site owner/.test(b.reason));
});

t("googleCallbackError: admin_policy_enforced, org_internal and anything else each get their own plain sentence", () => {
  assert.strictEqual(gce("error=admin_policy_enforced").kind, "google-admin-policy");
  assert.strictEqual(gce("error=org_internal").kind, "google-org-internal");
  assert.strictEqual(gce("error=ACCESS_DENIED").kind, "google-access-denied", "the code is matched without case");
  const r = gce("error=server_error");
  assert.strictEqual(r.kind, "google-error");
  assert.ok(/did not complete the sign-in/.test(r.reason));
  const kinds = new Set(["access_denied", "redirect_uri_mismatch", "invalid_client", "admin_policy_enforced", "org_internal", "server_error"].map((c) => gce("error=" + c).kind));
  assert.strictEqual(kinds.size, 6, "one stable kind per case");
});

t("googleCallbackError: Google's raw text and the raw error code are never echoed into the reason", () => {
  const raw = "<script>alert(1)</script> Access blocked: Zebra-Quartz-42 verification";
  const r = gce("error=access_denied&error_description=" + encodeURIComponent(raw));
  assert.strictEqual(r.kind, "google-test-users");
  assert.ok(!r.reason.includes("Zebra-Quartz-42") && !r.reason.includes("<script") && !r.reason.includes("Access blocked"), "description must not appear");
  const odd = gce("error=" + encodeURIComponent("<b>weird_code_77</b>") + "&error_description=" + encodeURIComponent("Quartz-99"));
  assert.strictEqual(odd.kind, "google-error");
  assert.ok(!odd.reason.includes("weird_code_77") && !odd.reason.includes("Quartz-99") && !odd.reason.includes("<b>"), "unknown code and text must not appear");
});

t("index.ts: the callback checks googleCallbackError right after popup and before the state check", () => {
  const fn = src(worker, 'url.pathname === "/api/auth/google/callback"', 'url.pathname === "/api/auth/forgot"');
  const popupAt = fn.indexOf("const popup = parseOauthState(");
  const errAt = fn.indexOf("googleCallbackError(");
  const stateAt = fn.indexOf("!oauthStateValid(request)");
  assert.ok(popupAt >= 0 && errAt > popupAt, "the error check must come after popup is computed");
  assert.ok(stateAt > errAt, "the error check must come before the state check");
  const block = fn.slice(errAt, stateAt);
  assert.ok(block.includes("googlePopupCallbackPage(false, denied.reason)"), "popup path must show the reason");
  assert.ok(block.includes("googleSetupPage(request, { reason: denied.reason, status: 400 })"), "top-level path must show the reason with status 400");
  assert.ok(block.includes("clearOauthNonceCookie()"), "the nonce cookie must be cleared on the error path");
  assert.ok(!/error_description/.test(fn), "the route must not read or show Google's description");
  assert.ok(/import \{[^}]*googleCallbackError[^}]*\} from "\.\/auth"/.test(worker), "index.ts must import googleCallbackError from ./auth");
  assert.ok(fn.includes("Google sign-in could not be verified (state-mismatch)"), "the state-mismatch branch must stay");
  assert.ok(fn.includes("const info = await googleCallback(request, env);"), "the code exchange must stay");
});

// ── 5. CI registration ──
t("test is registered in package.json and ci-unit-tests.mjs", () => {
  assert.ok(pkg.scripts["test:auth-ux"], "package.json script test:auth-ux missing");
  assert.ok(isWired("test:auth-ux"), "ci-unit-tests.mjs must run test:auth-ux");
});

t("Google OAuth runtime security regression suite", () => {
  require("node:child_process").execFileSync(process.execPath,
    [path.join(__dirname, "google-oauth-security.test.cjs")], { stdio: "pipe" });
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
