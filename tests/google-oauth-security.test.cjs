// Focused runtime regression tests for Google OAuth browser state and account linking.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
const asModule = source => 'data:text/javascript;base64,' + Buffer.from(ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText).toString('base64');
(async () => {
  globalThis.crypto ??= require('node:crypto').webcrypto;
  const authUrl = asModule(fs.readFileSync(path.join(root, 'worker/auth.ts'), 'utf8'));
  const linkedInUrl = asModule(fs.readFileSync(path.join(root, 'worker/linkedin.ts'), 'utf8'));
  const auth = await import(authUrl);
  // index.ts imports three worker modules. ./auth and ./linkedin load for real;
  // ./fetch-sheet has no behaviour this suite exercises (the OAuth routes never
  // reach it), so it gets a minimal stand-in that keeps the module linkable
  // instead of failing the whole import. Nothing in the suite is skipped by it.
  const fetchSheetUrl = asModule(`
    // Same contract as the real handler: it answers only its own path and
    // returns null for everything else, so the worker's routing still runs.
    export function handleFetchSheet(request) {
      return new URL(request.url).pathname === "/api/fetch-sheet"
        ? new Response("fetch-sheet stub", { status: 501 })
        : null;
    }
    export function parseAllowedHosts() { return []; }
  `);
  const source = fs.readFileSync(path.join(root, 'worker/index.ts'), 'utf8')
    .replace('"./auth"', JSON.stringify(authUrl))
    .replace('"./linkedin"', JSON.stringify(linkedInUrl))
    .replace('"./fetch-sheet"', JSON.stringify(fetchSheetUrl));
  const { default: worker } = await import(asModule(source));
  let calls = 0, upserts = 0, verified = true;
  const originalWarn = console.warn;
  console.warn = () => {}; // expected negative callbacks must not print data-URL stack traces
  globalThis.fetch = async url => {
    calls++;
    return new Response(JSON.stringify(String(url).includes('/token')
      ? { access_token: 'test-only-access-token' }
      : { email: 'owner@example.invalid', email_verified: verified, name: 'Owner', sub: 'test-sub' }),
    { headers: { 'content-type': 'application/json' } });
  };
  const session = 'obs_session=test-only-session; Path=/; HttpOnly; Secure; SameSite=Lax';
  const env = { GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-secret',
    AUTH: { idFromName: () => 'global', get: () => ({ fetch: async () => {
      upserts++; return new Response('{"ok":true}', { headers: { 'set-cookie': session } });
    } }) } };
  // The resolved worker uses main's nonce scheme: state "<mode>.<nonce>" with
  // the nonce echoed in an HttpOnly obs_oauth cookie. The helper takes the whole
  // state and the cookie value separately so a mismatch can be expressed.
  const nonceOf = state => (state || "").split(".").slice(1).join(".");
  const request = (state, cookie = nonceOf(state)) => new Request(
    'https://example.invalid/api/auth/google/callback?code=test&state=' + encodeURIComponent(state),
    { headers: cookie ? { cookie: 'obs_oauth=' + cookie } : {} });
  for (const mode of ['app', 'popup']) {
    const startRequest = new Request('https://example.invalid/api/auth/google/start' + (mode === 'popup' ? '?popup=1' : ''));
    const start = await worker.fetch(startRequest, env);
    assert.equal(start.status, 302);
    const state = new URL(start.headers.get('location')).searchParams.get('state');
    // Main's nonce form: "<mode>.<nonce>", no timestamp segment; the nonce is
    // what the callback checks against its cookie.
    assert.match(state, new RegExp('^' + mode + '\\.[A-Za-z0-9]+$'));
    assert.ok(nonceOf(state).length >= 16, 'the nonce must carry real entropy');
    // Two starts must not hand out the same state; that is the entropy check the
    // branch made against its own helper, now made against the worker itself.
    const secondStart = await worker.fetch(startRequest, env);
    assert.notEqual(state, new URL(secondStart.headers.get('location')).searchParams.get('state'));
    const stateCookie = start.headers.get('set-cookie');
    for (const flag of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/api/auth/google', 'Max-Age=600']) assert.ok(stateCookie.includes(flag));
    const result = await worker.fetch(request(state), env);
    assert.equal(result.status, mode === 'popup' ? 200 : 302);
    const cookies = result.headers.get('set-cookie');
    assert.ok(cookies.includes(session), 'session must survive in both callback modes');
    // Main clears the nonce cookie on the top-level redirect; the popup page
    // leaves it to expire (Max-Age=600) because the opener never navigates.
    // Pinned both ways so a change in either direction shows up here.
    if (mode === 'popup') assert.ok(!cookies.includes('obs_oauth=;'), 'popup path leaves the nonce cookie to expire');
    else assert.ok(cookies.includes('obs_oauth=;'), 'nonce cookie must be consumed on the top-level redirect');
    if (mode === 'popup') assert.match(await result.text(), /obs-oauth/);
    else assert.equal(result.headers.get('location'), '/?signedin=1');
  }
  const freshNonce = () => 'N'.repeat(24) + Math.random().toString(36).slice(2);
  for (const [state, cookie] of [
    ['popup', 'popup'], ['app', 'app'], ['', ''],
    ['app.' + freshNonce(), 'wrong-browser-nonce'],
    ['app.' + freshNonce(), ''],
    ['app.', 'app.'],
    ['app', 'app'],
  ]) {
    const before = calls;
    const result = await worker.fetch(request(state, cookie), env);
    // Main answers a bad state with the popup page (200, it is HTML the opener
    // reads) or the setup page at 400 for a top-level navigation.
    assert.equal(result.status, state.startsWith('popup') ? 200 : 400);
    assert.equal(calls, before, 'invalid browser state must stop before any Google exchange');
    assert.ok(result.headers.get('set-cookie').includes('Max-Age=0'));
  }
  verified = false;
  const beforeUpsert = upserts;
  // A state that came from the worker's own /start, so it is the shape the
  // callback accepts; the point of this case is the unverified email, not state.
  const realStart = await worker.fetch(new Request('https://example.invalid/api/auth/google/start'), env);
  const realState = new URL(realStart.headers.get('location')).searchParams.get('state');
  const rejected = await worker.fetch(request(realState), env);
  assert.equal(rejected.status, 502);
  assert.equal(upserts, beforeUpsert, 'unverified Google email must never link an account');
  assert.match(await rejected.text(), /email-not-verified/);
  // Old standard-base64 account records remain usable without rewriting them.
  const records = new Map();
  const storage = { get: async k => records.get(k), put: async (k, v) => records.set(k, v),
    delete: async k => records.delete(k), list: async o => new Map([...records].filter(([k]) => k.startsWith(o.prefix))) };
  const legacySalt = Buffer.from(Array.from({ length: 16 }, (_, i) => i)).toString('base64');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('test-only-legacy-password'), 'PBKDF2', false, ['deriveBits']);
  const legacyHash = Buffer.from(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: Buffer.from(legacySalt, 'base64'), iterations: 100000, hash: 'SHA-256' }, key, 256)).toString('base64');
  const legacy = { email: 'legacy@example.invalid', name: 'Legacy', salt: legacySalt, hash: legacyHash, provider: 'password', createdAt: 1 };
  records.set('u:' + legacy.email, legacy);
  const vault = new auth.AuthVault({ storage });
  const post = (path, body) => new Request('https://do' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const login = await vault.fetch(post('/api/auth/login', { email: legacy.email, password: 'test-only-legacy-password' }));
  assert.equal(login.status, 200, 'existing standard-base64 password must still work');
  assert.deepEqual(records.get('u:' + legacy.email), legacy, 'sign-in must not migrate or alter user records');
  const badLogin = await vault.fetch(post('/api/auth/login', { email: legacy.email, password: 'wrong-password' }));
  assert.equal(badLogin.status, 401);
  const missingLogin = await vault.fetch(post('/api/auth/login', { email: 'missing@example.invalid', password: 'wrong-password' }));
  assert.equal(missingLogin.status, 401);
  assert.deepEqual(await missingLogin.json(), await badLogin.json(), 'unknown account and wrong password must use the same response');
  const forgot = await vault.fetch(post('/api/auth/forgot', { email: legacy.email }));
  const reset = await forgot.json();
  assert.equal(reset.hasAccount, true, 'Worker needs hasAccount to send reset email');
  assert.ok(reset.token);
  const digest = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(reset.token))).toString('hex');
  assert.ok(records.has('rt:' + digest), 'retain existing hex reset-token storage contract');
  const completed = await vault.fetch(post('/api/auth/reset', { token: reset.token, password: 'test-only-new-password' }));
  assert.equal(completed.status, 200);
  assert.ok(completed.headers.get('set-cookie'));
  assert.equal(records.has('rt:' + digest), false, 'reset token consumed once');
  assert.notEqual((await vault.fetch(post('/api/auth/reset', { token: reset.token, password: 'another-test-password' }))).status, 200);
  records.set('u:google@example.invalid', { email: 'google@example.invalid', name: 'Google', provider: 'google', createdAt: 1 });
  const googleForgot = await (await vault.fetch(post('/api/auth/forgot', { email: 'google@example.invalid' }))).json();
  assert.equal(googleForgot.hasAccount, false, 'do not add a password to a Google-only account through forgot');
  console.warn = originalWarn;
  console.log('PASS Google OAuth runtime state, cookie, expiry, wrong-browser and verified-email checks');
})().catch(error => { console.error(error); process.exitCode = 1; });
