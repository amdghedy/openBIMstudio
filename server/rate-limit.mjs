/** Sliding-window rate limiter (pure, unit-tested). Remediation Phase 1.2.
 *
 * Keys are opaque (caller chooses: ip, token hash, route+ip, ...). The limiter
 * is deliberately generic so the server can layer several budgets:
 *   general HTTP requests, mutation-heavy room actions, SSE connections.
 *
 * SINGLE-INSTANCE LIMITATION (G3/G4): every limiter in this module — and
 * every other in-memory budget in the server (SSE connection counts,
 * conversion jobs, pending agent orders, the daily upload quota below) —
 * lives in this process only. Behind a load balancer, or with two server
 * processes sharing one data directory, each instance enforces its own
 * budget: an attacker can multiply their allowance by the number of
 * instances, and one instance cannot see another's state. Production
 * multi-instance deployments need a shared store (e.g. Redis) for these
 * budgets, or sticky routing to a single instance. Do not rely on
 * per-instance budgets as a global limit.
 */
import crypto from "node:crypto";

export function createRateLimiter({ windowMs = 60_000, max = 120, maxKeys = 10_000 } = {}) {
  const hits = new Map(); // key -> number[] (timestamps, ascending)

  function sweep(now) {
    for (const [k, arr] of hits) {
      const kept = arr.filter((t) => now - t < windowMs);
      if (kept.length) hits.set(k, kept);
      else hits.delete(k);
    }
  }

  return {
    /** Record a hit for `key` at `now` and return the decision. */
    check(key, now = Date.now()) {
      if (typeof key !== "string" || !key) key = "(anonymous)";
      let arr = hits.get(key);
      if (!arr) { arr = []; hits.set(key, arr); }
      arr.push(now);
      // Bound memory: drop old entries; if a single key floods, cap the array.
      if (arr.length > max * 4) hits.set(key, arr.slice(-max * 4));
      if (hits.size > maxKeys) sweep(now);
      const window = arr.filter((t) => now - t < windowMs);
      const allowed = window.length <= max;
      const oldest = window.length ? window[0] : now;
      const retryAfterMs = allowed ? 0 : Math.max(0, windowMs - (now - oldest));
      return { allowed, count: window.length, retryAfterMs };
    },
    /** Current count for a key without recording a hit. */
    peek(key, now = Date.now()) {
      const arr = hits.get(key) || [];
      return arr.filter((t) => now - t < windowMs).length;
    },
    reset() { hits.clear(); },
  };
}

/**
 * Fail-closed rate-limit check (#92). The in-memory limiter has no backend
 * to fail, but a limiter that throws (bug, corrupted state, out-of-memory
 * guard) must refuse traffic, not silently un-limit it: an exception here
 * used to propagate out of the request handler and crash the process, or —
 * if ever caught upstream — could have admitted unlimited requests. Callers
 * use this instead of calling `limiter.check` directly.
 */
export function safeRateCheck(limiter, key, retryAfterMs = 1000) {
  try {
    const r = limiter.check(key);
    if (r && typeof r.allowed === "boolean") return r;
    return { allowed: false, count: 0, retryAfterMs };
  } catch {
    return { allowed: false, count: 0, retryAfterMs };
  }
}

/** Stable, non-reversible rate-limit key for a request. Never log the token itself.
 * `trustedProxies` is the set parsed from OBS_TRUSTED_PROXY (see
 * resolveClientIp): X-Forwarded-For is honoured only from those peers. */
export function clientKey(req, { route = "", trustedProxies } = {}) {
  const ip = resolveClientIp(req, trustedProxies);
  return route ? `${route}|${ip}` : ip;
}

/** Parse OBS_TRUSTED_PROXY: comma-separated IPs (or hostnames) of reverse
 * proxies this server sits behind. Empty = trust no proxy: X-Forwarded-For
 * is ignored entirely and the socket peer is the client. */
export function parseTrustedProxies(env = process.env.OBS_TRUSTED_PROXY) {
  const list = String(env ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return new Set(list);
}

function isValidIp(s) {
  if (typeof s !== "string" || !s) return false;
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(s)) {
    return s.split(".").every((part) => Number(part) <= 255);
  }
  // IPv6 (optionally with a zone id, e.g. fe80::1%eth0).
  const bare = s.split("%")[0];
  return bare.includes(":") && /^[0-9a-fA-F:.]+$/.test(bare);
}

/**
 * Resolve the client IP for rate limiting / quotas (G3/G4).
 *
 * X-Forwarded-For is attacker-controlled input: any client can send it.
 * It is honoured ONLY when the direct socket peer (remoteAddress) is a
 * configured trusted proxy (OBS_TRUSTED_PROXY). Otherwise the socket
 * peer is the client, and a spoofed X-Forwarded-For is ignored — so an
 * attacker cannot evade a per-IP budget by rotating a header, and cannot
 * frame another IP by claiming to be it. When the peer IS trusted, the
 * leftmost entry is the original client; an invalid entry falls back to
 * the peer instead of trusting garbage.
 */
export function resolveClientIp(req, trustedProxies) {
  const remote = req.socket?.remoteAddress || "unknown";
  if (!trustedProxies || trustedProxies.size === 0) return remote;
  const trusted = trustedProxies instanceof Set
    ? trustedProxies.has(remote)
    : Array.from(trustedProxies).includes(remote);
  if (!trusted) return remote;
  const xff = String(req.headers?.["x-forwarded-for"] || "");
  const first = xff.split(",")[0]?.trim();
  if (first && isValidIp(first)) return first;
  return remote;
}

/**
 * Per-IP daily byte quota (pure, unit-tested). Used for upload bytes (G6):
 * `remaining(ip)` is the headroom before a transfer starts, `record(ip,
 * bytes)` books completed bytes. The day boundary is UTC midnight; the
 * quota is in-memory per process (see the single-instance note above).
 * `check` does not book anything — callers reserve by passing the smaller
 * of the remaining quota and the transfer size as a streaming cap, then
 * `record` the actual bytes received.
 */
export function createDailyByteQuota({ maxBytesPerDay = 2 * 1024 * 1024 * 1024 } = {}) {
  const usage = new Map(); // ip -> { day: "YYYY-MM-DD", bytes: number }
  const dayOf = (now) => new Date(now).toISOString().slice(0, 10);
  const msUntilMidnightUtc = (now) => {
    const d = new Date(now);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) - now;
  };
  function entryFor(ip, now) {
    const day = dayOf(now);
    let entry = usage.get(ip);
    if (!entry || entry.day !== day) {
      entry = { day, bytes: 0 };
      usage.set(ip, entry);
    }
    return entry;
  }
  return {
    /** Bytes the ip may still send today (0 when exhausted). */
    remaining(ip, now = Date.now()) {
      const entry = entryFor(ip, now);
      return Math.max(0, maxBytesPerDay - entry.bytes);
    },
    /** Book `bytes` received from `ip`. Returns { allowed, remaining,
     * retryAfterMs } — `allowed` is false when the booking would exceed
     * the quota (nothing is booked in that case). */
    record(ip, bytes, now = Date.now()) {
      const entry = entryFor(ip, now);
      if (entry.bytes + bytes > maxBytesPerDay) {
        return { allowed: false, remaining: Math.max(0, maxBytesPerDay - entry.bytes), retryAfterMs: msUntilMidnightUtc(now) };
      }
      entry.bytes += bytes;
      return { allowed: true, remaining: maxBytesPerDay - entry.bytes, retryAfterMs: 0 };
    },
    /** Ms until the quota resets (UTC midnight), for Retry-After. */
    retryAfterMs(now = Date.now()) { return msUntilMidnightUtc(now); },
    reset() { usage.clear(); },
  };
}

/** Correlation id: honour an incoming x-request-id, else mint one. */
export function correlationId(req) {
  const incoming = String(req.headers["x-request-id"] || "").trim();
  if (/^[A-Za-z0-9._-]{1,64}$/.test(incoming)) return incoming;
  return `req-${Date.now().toString(36)}-${crypto.randomBytes(6).toString("hex")}`;
}

/**
 * Structured security log. One JSON line per event.
 * Field hygiene (Phase 1.2): never include bearer tokens, query tokens,
 * APS credentials, project contents, or full client file names — callers
 * pass pre-sanitized fields only (this helper also truncates values).
 */
export function securityLog(logger, event, fields = {}) {
  const safe = {};
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined || v === null) continue;
    if (typeof v === "boolean" || typeof v === "number") { safe[k] = v; continue; }
    let s = typeof v === "string" ? v : JSON.stringify(v);
    if (s && s.length > 120) s = s.slice(0, 117) + "...";
    safe[k] = s;
  }
  logger(JSON.stringify({ ts: new Date().toISOString(), level: "security", event, ...safe }));
}

/** Redact a file name for logs: keep extension + length, drop the name. */
export function redactFileName(name) {
  const n = String(name ?? "");
  const dot = n.lastIndexOf(".");
  const ext = dot >= 0 ? n.slice(dot).toLowerCase() : "(none)";
  return `${ext}(len=${n.length})`;
}
