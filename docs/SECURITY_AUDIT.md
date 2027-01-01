# Security audit

Status: **first consolidated audit**. Written 1 January 2027 against `main`
at `6592c8d2` (the commit that merged #1186). Every finding below states its
status, the evidence behind that status, and what would close it. Nothing in
this document is a claim about a system that was not inspected: the method is
listed at the end, together with what this pass did not cover.

Scope: the application's untrusted input boundaries (file import, network
responses, worker messages), the client storage layer, the server and edge
surface, the rendering surface, and the dependency tree.

Legend for status:

- **Mitigated** - a control is in place and a test or a read of the code
  proves it.
- **Open** - a real gap with a named fix that has not been made yet.
- **Accepted** - a real property of the system, recorded so nobody has to
  rediscover it, that the product does not intend to change.
- **Not covered** - named so the absence of a finding is not read as a pass.

## Summary

| ID | Surface | Severity | Status |
| --- | --- | --- | --- |
| S-1 | File import boundaries (37 boundaries, one guarded pipeline) | High if unguarded | Mitigated |
| S-2 | JSON project/document loading (`safeLoad`) | High if unguarded | Mitigated |
| S-3 | STEP/IFC preflight before web-ifc | High if unguarded | Mitigated |
| S-4 | WASM staleness guard | Medium | Mitigated |
| S-5 | Framing and document headers on the live host (meta CSP cannot set `frame-ancestors`) | Medium | **Open** |
| S-6 | Dependency advisories | Low to medium | Mitigated (closed 1 Jan) |
| S-7 | `innerHTML` rendering surface | Medium | **Partly mitigated** (ratchet gate) |
| S-8 | Credentials in the repository; cloud-AI redaction | High if present | Mitigated |
| S-9 | Server API input validation, CORS, cache headers | High if absent | Mitigated |
| S-10 | Client storage of project data | Low | Accepted |
| S-11 | Autodesk/APS access tokens | High if persisted | Mitigated |

## S-1 File import boundaries - Mitigated

Every place a file, archive, worker message or URL response can reach
application state is inventoried in
[`docs/security/FILE_IMPORT_BOUNDARY_INVENTORY.md`](security/FILE_IMPORT_BOUNDARY_INVENTORY.md)
(boundaries B1-B37), with the entry point, the validator, the size and
complexity limits, the parser, the isolation strategy and the regression test
for each.

The pipeline is one path, not per-format copies:

1. Size bound from metadata before any read (`guardSize` / `assertFileAllowed`
   in `src/core/file-guard.ts`, `FILE_LIMITS` per format).
2. Content guard before the parser (`guardSignature`, `guardZipDirectory` -
   central directory audited without inflating, ZIP64 rejected,
   `guardXmlText` - no `<!ENTITY`, no inline DOCTYPE subset, `guardLasHeader`).
3. JSON through `src/core/safeLoad.ts`: byte limit, `JSON.parse`, an iterative
   (non-recursive) depth and node walk, then a zod schema; returns a typed
   rejection rather than throwing into state.
4. STEP preflight (`src/modules/ifc-semantics/step-preflight.ts`) before
   web-ifc runs.
5. Fail-closed: a rejected file leaves the active project unchanged, and the
   message names the file and the limit without exposing internals.

Evidence, re-run 1 January 2027 on `6592c8d2`:

```
node --test tests/file-guard.test.cjs              # 1 pass, 0 fail
node --test tests/file-import-boundaries.test.cjs  # 1 pass, 0 fail
node --test tests/file-import-hostile.test.cjs     # 1 pass, 0 fail
```

## S-2 JSON loading - Mitigated

`safeLoad` bounds bytes, parses, walks iteratively so deep nesting cannot
overflow the stack, then validates with zod. Prototype-pollution keys
(`__proto__`, `constructor`, `prototype`) are rejected in the loader and again
where server-supplied ids become object keys (`RESERVED` in
`server/security.mjs`). Evidence: `tests/file-import-hostile.test.cjs`,
`tests/server-security.test.cjs`, both green.

## S-3 STEP/IFC preflight - Mitigated

`preflightStep` bounds the STEP structure before web-ifc runs (issue #231: the
parser hangs on an unterminated string). Evidence: the preflight is exercised
by `tests/file-import-boundaries.test.cjs`, green.

## S-4 WASM staleness guard - Mitigated

The guard that refuses a stale or mismatched WASM build is covered by
`tests/wasm-staleness-guard.test.cjs`, green. This audit did not change it.

## S-5 Framing and document headers on the live host - Open

The application document carries a strict CSP, but as a `<meta http-equiv>`
tag in `index.html` (line 11), not as a response header:

```
default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:;
style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:;
connect-src 'self' <24 named hosts: Autodesk, Graph, SharePoint, Dalux, Google,
Gemini, OpenAI, Anthropic, Groq, OpenRouter, Cerebras, DeepSeek, Mistral, Together,
xAI, Fireworks, SambaNova, Hyperbolic, NVIDIA, Moonshot, DashScope, Dropbox, ipapi,
plus localhost dev ports>; frame-src 'none'; object-src 'none'; base-uri 'self';
form-action 'self'
```

So script execution is constrained to same-origin plus `wasm-unsafe-eval`, the
connect allowlist is explicit and maintained in the app, and the two worker
bundles get their own scoped policies from `public/_headers`.

An earlier draft of this audit said the document had no `script-src` at all.
That was wrong: it read the `vercel.json` header block and stopped there. The
error is recorded here rather than quietly removed, because a register that
rewrites its own findings is worth less than one that says what it got wrong.

What is genuinely open is what a meta tag cannot do, plus the absence of any
security header on the production host (Cloudflare Workers sends none on the
document; checked with `curl -sI` on 1 January 2027):

- `frame-ancestors` is **ignored in a meta tag**, and the `vercel.json` header
  that carries it is not what serves production. The live document can
  therefore be framed by any site: a real clickjacking exposure.
- `X-Content-Type-Options: nosniff` and `Referrer-Policy` are absent on the
  document.
- A meta policy applies only once the parser reaches the tag, and cannot
  report violations.

What closes it: a `/*` block in `public/_headers` (the file exists and already
carries the two scoped worker policies) carrying a header CSP of just
`frame-ancestors 'none'`, `X-Content-Type-Options: nosniff` and
`Referrer-Policy: strict-origin-when-cross-origin`. Multiple CSP headers
intersect, so a `frame-ancestors`-only header adds the framing rule without
altering `script-src`, `worker-src` or `connect-src`, and the worker bundles
keep their own policies. That change is its own pull request with a served
proof on a branch preview, because a wrong policy here takes the product down.

## S-6 Dependency advisories - Mitigated (closed 1 January 2027)

First measurement, on `6592c8d2`: `npm audit` reported 5 vulnerabilities
(4 moderate, 1 low, none high or critical) - `axios`, `fast-xml-parser` (through
`@thatopen/components`), `minimatch` and `@isaacs/nonrecursive-glob-match` -
where Dependabot reported 7 (3 moderate, 4 low) for the same branch.

Closed the same day by taking the three dependency pull requests through their
own green checks and merging them one at a time:

| PR | Bump | Squash merge |
| --- | --- | --- |
| #1036 | axios 1.21.1 -> 1.22.0 | `05f8c70dc29f136602511ad2f3d9f5c92c44caf8` |
| #1121 | minimatch 11.0.9 -> 11.0.33 | `d38d58e716613d77d4dc7c1633573de9a4c0897b` |
| #1166 | fast-xml-parser and @thatopen/components | `7f9cad15cb275c957365960b34da9f1d8d2558a9` |

`npm audit` on `7f9cad15` (the merge of the third) returns:

```
0 vulnerabilities (0 low, 0 moderate, 0 high, 0 critical)
```

The reachability notes from the first measurement are kept because they stay
true of any future advisory in these packages: `axios` is imported in exactly
one place, `src/services/rfaImport.ts`, which calls it with absolute URLs and
no baseURL; `fast-xml-parser` is transitive through the `@thatopen` packages
and imported nowhere in our own code; `minimatch` is build and test tooling.

## S-7 `innerHTML` rendering surface - Partly mitigated, with a ratchet gate

The UI builds its DOM from template strings: **326** assignments of the form
`innerHTML = \`...\`` across `src/`, and inside them **383** `${...}`
interpolations that are not wrapped in `escapeHtml()` or `esc()` (measured by
`scripts/innerhtml-escape-scan.mjs`; an earlier draft of this document said
193, which was a `grep` that missed the assignments written with different
spacing). Model-supplied and file-supplied strings do reach those templates -
element names, layer names, property values, imported text - so the safety of
each site depends on escaping at that site. A shared escaper exists
(`escapeHtml` in `src/core/html-escape.ts`) and is called 271 times across
`src/`.

**The gate.** `tests/innerhtml-escape-gate.test.cjs` scans the tree on every
run and fails when a file gains an unescaped interpolation, when a new file
appears with one, or when the tree total rises above
`tests/innerhtml-escape-baseline.json`. Lowering a file's number is allowed
and expected as sites are fixed; the baseline is edited down in the same
commit. Mutation-checked: adding one probe file with a raw `${name}` inside an
`innerHTML` template fails the suite, and removing it passes.

**What the gate is not.** It counts, it does not judge. An interpolation
holding `renderList()` or `tabBtn(...)` may already return escaped markup and
is counted like any other, so the 383 is an upper bound on the work, not a
list of 383 defects. The 383 sites have not been triaged one by one.

What closes it further: triage the baseline file by file, lowering the number
as each site is either fixed or shown to be escaped upstream, until the file
is empty. That is incremental work with a gate holding the line meanwhile.

## S-8 Credentials and cloud-AI redaction - Mitigated

- No credential material in the repository: a scan of `src/`, `server/`,
  `scripts/` and `tests/` for AWS key ids, GitHub tokens, `sk-` keys and PEM
  private-key blocks returns only two deliberate fixtures inside
  `tests/ai-privacy.test.cjs`, which exist to prove the redactor removes them.
- Cloud-AI payloads pass through `redactForCloud`, which strips those shapes
  before a request leaves the browser; `tests/ai-privacy.test.cjs` pins it.

## S-9 Server API surface - Mitigated

`server/security.mjs` and the worker routes:

- ids that become object keys are restricted to `[A-Za-z0-9][A-Za-z0-9._-]{0,63}`
  and reject the prototype-pollution names (`validId`); collaboration client
  ids get the same treatment (`validClientId`);
- presence display names are bounded and stripped of control characters
  (`safeDisplayName`);
- CORS echoes only an allowlisted origin, with `Vary: Origin`;
- responses carry `X-Content-Type-Options: nosniff`, `Referrer-Policy:
  no-referrer`, `Cache-Control: no-store`, `Cross-Origin-Resource-Policy:
  same-site` and `default-src 'none'; frame-ancestors 'none'`.

Evidence: `tests/server-security.test.cjs`, green.

## S-10 Client storage - Accepted

Project documents, preferences and recovery markers live in `localStorage` and
IndexedDB in the user's own browser profile (139 source files touch one of the
two). Nothing in that set is a credential: the keys written are preferences,
the last project id, theme, locale, team members, sheet sets and the project
journal. The data is not encrypted at rest; it is protected by the browser
profile's own isolation, the same way any local-first tool's working data is.
Recorded as accepted rather than fixed, because encrypting it would require a
key the product has nowhere to keep.

## S-11 Autodesk/APS access tokens - Mitigated

`src/services/rfaImport.ts` and `src/services/bimRoundTrip.ts` obtain an
access token from the app's own token endpoint and use it for the immediate
request. Neither module writes the token to `localStorage` or
`sessionStorage` (grep for both in those two files returns nothing), so the
token does not outlive the tab's memory beyond the request.

## Method

Inspected on 1 January 2027 against `main` @ `6592c8d2`:

- read `docs/security/FILE_IMPORT_BOUNDARY_INVENTORY.md` and
  `docs/security/SECURITY_GAP_CLOSURE.md`;
- read `index.html` (the document's meta CSP) and `public/_headers`;
- read `src/core/file-guard.ts`, `src/core/safeLoad.ts`,
  `src/modules/ifc-semantics/step-preflight.ts`, `server/security.mjs`,
  `vercel.json`, `src/core/html-escape.ts`, `src/services/rfaImport.ts`,
  `src/services/bimRoundTrip.ts`;
- ran the six security test files listed above, all green;
- ran `curl -sI` against the production host to read the headers it actually sends;
- ran `npm audit` on 6592c8d2 and again on 7f9cad15 after the three bumps, `npm ls axios minimatch fast-xml-parser`, and grepped for
  each of those packages across `src/`, `server/` and `scripts/` to establish
  reachability, then compared the count with Dependabot's for the branch;
- counted the `innerHTML` and `escapeHtml` call sites with `grep -rn` and
  sampled them, then wrote `scripts/innerhtml-escape-scan.mjs` to measure the
  template assignments and their unescaped interpolations exactly.

## Not covered

- **No penetration test and no fuzzing run.** The import guards are proven by
  their own regression tests, not by an adversarial campaign against the
  parsers.
- **No exhaustive `innerHTML` review** (S-7 says what that means).
- **No dependency licence or supply-chain review** beyond advisories: no
  provenance check of the npm tree, no review of the WASM binaries' build.
- **No mobile or offline-storage threat model**: the browser profile is
  trusted, and what happens when it is copied is not addressed.
- **No review of the collaboration relay's data retention** beyond the cache
  and CORS headers.
