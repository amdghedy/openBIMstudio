/** Fail-closed startup configuration for the collaboration server (pure, unit-tested).
 *
 * Remediation program Phase 1.2 (docs/engineering/BASELINE.md §8.1):
 * non-loopback binding without a strong token used to print a warning and
 * continue. It must be refused instead.
 *
 * Policy:
 *  - Default bind is loopback (127.0.0.1).
 *  - Any non-loopback bind REQUIRES OBS_SERVER_TOKEN (>= 16 chars) AND an
 *    explicit OBS_ALLOWED_ORIGINS list (no "*", at least one https:// or
 *    explicitly-listed http origin). Missing/weak → startup refused.
 *  - Loopback ALSO requires a strong OBS_SERVER_TOKEN, unless the operator
 *    explicitly opts into unauthenticated local development with
 *    OBS_DEV_UNSAFE_TOKENLESS=1. The flag is loopback-only: it never
 *    bypasses the non-loopback requirements, and the server logs a loud
 *    warning while it is active. Any process on the machine (and, on a
 *    shared machine, any local user) can reach a loopback server, so
 *    "loopback" is not a trust boundary — tokenless loopback was G2.
 *  - HTTPS itself is terminated by a reverse proxy in network deployments
 *    (documented in docs/engineering/BASELINE.md and deployment guide).
 */

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "127.0.0.1.".slice(0, 9)]);

export function isLoopbackHost(host) {
  if (typeof host !== "string") return false;
  const h = host.trim().toLowerCase();
  return LOOPBACK.has(h) || h.startsWith("127.");
}

/** Minimum acceptable token strength: >= 16 chars, not a trivial repeat. */
export function tokenIsStrong(token) {
  if (typeof token !== "string") return false;
  const t = token.trim();
  if (t.length < 16) return false;
  if (/^(.)\1+$/.test(t)) return false; // "aaaaaaaaaaaaaaaa"
  if (/^(1234|password|secret|token|changeme|admin)/i.test(t)) return false;
  return true;
}

/** Parse and validate an explicit origin allow-list. Returns { ok, origins } . */
export function parseExplicitOrigins(raw) {
  const list = String(raw ?? "")
    .split(",")
    .map((s) => s.trim().replace(/\/$/, ""))
    .filter(Boolean);
  if (!list.length) return { ok: false, reason: "OBS_ALLOWED_ORIGINS must list at least one origin" };
  if (list.includes("*")) return { ok: false, reason: "OBS_ALLOWED_ORIGINS must not contain '*'" };
  for (const o of list) {
    if (!/^https?:\/\//.test(o)) return { ok: false, reason: `origin not absolute: ${o}` };
    if (/\s/.test(o)) return { ok: false, reason: "origin contains whitespace" };
  }
  return { ok: true, origins: list };
}

/**
 * Decide whether the server may start. Pure — no process access.
 * @param {{ host?: string, token?: string, allowedOrigins?: string,
 *   devUnsafeTokenless?: boolean | string }} opts — `devUnsafeTokenless`
 *   is OBS_DEV_UNSAFE_TOKENLESS ("1" to enable). It only ever permits
 *   tokenless LOOPBACK; it never bypasses non-loopback requirements.
 * @returns {{ ok: true, host: string, token: string, origins: string[],
 *   devTokenless: boolean }
 *          | { ok: false, reason: string }}
 */
export function resolveStartupConfig({ host, token, allowedOrigins, devUnsafeTokenless }) {
  const h = String(host ?? "127.0.0.1").trim();
  const loopback = isLoopbackHost(h);
  // Explicit opt-in only: the string "1" (or boolean true from a caller
  // that already parsed env). Any other value — including "0", "true",
  // "yes" — is NOT an opt-in, so a stray env value cannot silently
  // disable authentication.
  const devTokenless = devUnsafeTokenless === true || devUnsafeTokenless === "1" || devUnsafeTokenless === 1;

  if (!loopback) {
    if (!token) {
      return {
        ok: false,
        reason:
          `Refusing to bind ${h}: non-loopback bind requires OBS_SERVER_TOKEN. ` +
          `Local development does not need this — remove HOST to bind 127.0.0.1.`,
      };
    }
    if (!tokenIsStrong(token)) {
      return {
        ok: false,
        reason:
          `Refusing to bind ${h}: OBS_SERVER_TOKEN is set but too weak ` +
          `(minimum 16 characters, not a trivial value).`,
      };
    }
    const origins = parseExplicitOrigins(allowedOrigins);
    if (!origins.ok) {
      return {
        ok: false,
        reason:
          `Refusing to bind ${h}: non-loopback mode requires an explicit ` +
          `origin allow-list (${origins.reason}).`,
      };
    }
    return { ok: true, host: h, token, origins: origins.origins, devTokenless: false };
  }

  // Loopback: a token is required unless the operator explicitly opted
  // into unauthenticated local development (G2). A present token must
  // be strong — a weak token on loopback is no better than none, and
  // any local process can reach the server.
  const origins = allowedOrigins ? parseExplicitOrigins(allowedOrigins) : { ok: true, origins: null };
  if (!origins.ok) return { ok: false, reason: origins.reason };
  if (!token) {
    if (!devTokenless) {
      return {
        ok: false,
        reason:
          `Refusing to bind ${h} without OBS_SERVER_TOKEN: even a loopback ` +
          `server is reachable by any process on this machine, so it is ` +
          `not a trust boundary. Set OBS_SERVER_TOKEN (minimum 16 ` +
          `characters, not a trivial value), or set ` +
          `OBS_DEV_UNSAFE_TOKENLESS=1 for local development only — ` +
          `never on a shared machine or with a non-loopback bind.`,
      };
    }
    return { ok: true, host: h, token: "", origins: origins.origins, devTokenless: true };
  }
  if (!tokenIsStrong(token)) {
    return {
      ok: false,
      reason:
        `Refusing to bind ${h}: OBS_SERVER_TOKEN is set but too weak ` +
        `(minimum 16 characters, not a trivial value).`,
    };
  }
  return { ok: true, host: h, token, origins: origins.origins, devTokenless: false };
}
