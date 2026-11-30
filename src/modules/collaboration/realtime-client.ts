// legacy module-local state (formerly on window)
// eslint-disable-next-line no-unused-vars
let obsRealtimeClient: any;

import { decodeShareToken } from "./share-session";

const API_BASE = String(
  (globalThis as any).__OPENBIM_COLLAB_API__ ||
    "http://localhost:4000/api",
);

/**
 * Largest SSE event payload accepted before parsing (issue #90). Mirrors the
 * server's OBS_MAX_CHANGE_PAYLOAD (2 MB, server/index.mjs): the relay
 * bounds what it forwards, and the client drops anything larger rather than
 * parsing an unbounded event into project state.
 */
export const MAX_SSE_EVENT_BYTES = 2 * 1024 * 1024;
/** The collab-server base URL (overridable for tests / deployments). */
export function getCollabApiBase(): string {
  return API_BASE;
}

/* Optional auth for network deployments (remediation Phase 1.2; #92 item 5).
 *  __OPENBIM_COLLAB_TOKEN__             → long-lived token; sent as Bearer on
 *                                         POSTs only — NEVER in a URL.
 *  __OPENBIM_COLLAB_SSE_TOKEN_PROVIDER__ → optional async () => string returning
 *                                         a SHORT-LIVED signed SSE token;
 *                                         overrides the built-in mint below.
 *  Built-in mint: POST /api/rooms/:id/sse-token (Bearer) returns a 5-minute,
 *  room-bound token; the EventSource opens with ?sse=<that token> because
 *  EventSource cannot set headers. If a long-lived token is configured and
 *  the mint fails, join() fails closed (no stream, no ?token= fallback —
 *  the server refuses ?token= on the room events route). Local-first
 *  default (loopback, no token) needs neither and opens the stream bare.
 */
function collabToken(): string {
  return String((globalThis as any).__OPENBIM_COLLAB_TOKEN__ || "");
}
function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const t = collabToken();
  return t ? { Authorization: `Bearer ${t}`, ...extra } : { ...extra };
}

/** Master-token headers for calls that a share token must never make (e.g. minting shares). */
export function collabAuthHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return authHeaders(extra);
}

type Any = Record<string, any>;

export interface PresenceUser {
  clientId: string;
  name: string;
  cursor?: Any | null;
  updatedAt?: number;
}

export interface RemoteChange {
  id?: string;
  clientId: string;
  type: string;
  payload?: Any;
  at?: string;
}

class RealtimeClient {
  roomId = "";
  clientId = "";
  name = "Guest";
  connected = false;
  /**
   * Client-side mirror of the role, for UI gating only — the server
   * assigns and enforces the real role (P0-03 G1/G8). "edit" is the
   * default for an authenticated join: the role is only known after the
   * central join reports it, and "edit" is the least surprising mirror
   * (a viewer still gets a 403 from the server; an editor is never
   * blocked from sending). "view"/"edit" under a share link.
   */
  role: "owner" | "view" | "edit" = "edit";

  private es: EventSource | null = null;
  private hb: number | null = null;
  private shareToken = "";

  /** Headers for room calls: the share token when under a link, else the master token. */
  private roomHeaders(extra: Record<string, string> = {}): Record<string, string> {
    return this.shareToken
      ? { Authorization: `Bearer ${this.shareToken}`, ...extra }
      : authHeaders(extra);
  }

  async join(roomId: string, name = "Guest", opts: { shareToken?: string } = {}): Promise<boolean> {
    this.stop();

    this.roomId = String(roomId || "").trim();
    this.name = String(name || "Guest").trim() || "Guest";
    this.clientId =
      this.clientId ||
      `u-${Date.now()}-${Math.random().toString(16).slice(2)}`;

    // Share-link join: the token is the credential and the role. The server
    // verifies it; the decoded role here only drives client-side mirrors.
    // Otherwise the role is the server-assigned one (unknown until the
    // central join reports it); "edit" is the mirror default, see the
    // field comment.
    this.shareToken = String(opts.shareToken || "");
    this.role = "edit";
    if (this.shareToken) {
      const decoded = decodeShareToken(this.shareToken);
      if (!decoded || decoded.room !== this.roomId) {
        this.shareToken = "";
        return false;
      }
      this.role = decoded.role;
    }

    if (!this.roomId) {
      return false;
    }

    try {
      await fetch(`${API_BASE}/rooms/${encodeURIComponent(this.roomId)}/join`, {
        method: "POST",
        headers: this.roomHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          clientId: this.clientId,
          name: this.name,
        }),
      });
    } catch {
      // Server may be offline; still attempt SSE.
    }

    let sseQuery = "";
    try {
      const provider = (globalThis as any).__OPENBIM_COLLAB_SSE_TOKEN_PROVIDER__;
      if (typeof provider === "function") {
        const sse = await provider();
        if (sse) sseQuery = `?sse=${encodeURIComponent(String(sse))}`;
      }
    } catch { /* fall through to the built-in mint below */ }
    if (!sseQuery && this.shareToken) {
      // Share links authenticate the event stream with ?share= (the server
      // verifies the token + the revocation registry per connection).
      sseQuery = `?share=${encodeURIComponent(this.shareToken)}`;
    }
    if (!sseQuery && collabToken()) {
      // Mint a short-lived, room-bound token (Bearer auth). The long-lived
      // token never goes in the URL — it would leak into history, server
      // logs and proxies — and the server refuses ?token= on this route.
      const minted = await fetch(`${API_BASE}/rooms/${encodeURIComponent(this.roomId)}/sse-token`, {
        method: "POST",
        headers: authHeaders(),
      }).catch(() => null);
      const data = minted && minted.ok ? await minted.json().catch(() => null) : null;
      const sse = data && typeof data.sseToken === "string" ? data.sseToken : "";
      if (!sse) {
        // Fail closed: no short-lived token, no stream. The room join above
        // is rolled back so presence does not claim a live client.
        this.stop();
        return false;
      }
      sseQuery = `?sse=${encodeURIComponent(sse)}`;
    }
    // No long-lived token configured: loopback default, open the stream bare.

    const url = `${API_BASE}/rooms/${encodeURIComponent(this.roomId)}/events${sseQuery}`;

    try {
      this.es = new EventSource(url);
    } catch {
      this.connected = false;
      return false;
    }

    this.es.onopen = () => {
      this.connected = true;
      this.dispatch("obs:live-connected", { roomId: this.roomId });
    };

    this.es.onerror = () => {
      this.connected = false;
      this.dispatch("obs:live-disconnected", { roomId: this.roomId });
    };

    this.es.addEventListener("presence", (ev: MessageEvent) => {
      try {
        // Size bound before parse (issue #90): the server caps change
        // payloads at 2 MB (OBS_MAX_CHANGE_PAYLOAD); anything larger from
        // the relay is dropped, and a non-array presence payload is ignored.
        const raw = String(ev.data || "[]");
        if (raw.length > MAX_SSE_EVENT_BYTES) return;
        const presence = JSON.parse(raw) as PresenceUser[];
        if (!Array.isArray(presence)) return;
        this.dispatch("obs:presence", { presence, roomId: this.roomId });
      } catch {
        // ignore malformed event
      }
    });

    this.es.addEventListener("change", (ev: MessageEvent) => {
      try {
        const raw = String(ev.data || "{}");
        if (raw.length > MAX_SSE_EVENT_BYTES) return;
        const change = JSON.parse(raw) as RemoteChange;
        if (!change || typeof change !== "object" || Array.isArray(change)) return;
        if (typeof change.clientId !== "string" || typeof change.type !== "string") return;

        if (change.clientId === this.clientId) {
          return;
        }

        this.dispatch("obs:remote-change", { change, roomId: this.roomId });
      } catch {
        // ignore malformed event
      }
    });

    this.hb = window.setInterval(() => {
      void fetch(
        `${API_BASE}/rooms/${encodeURIComponent(this.roomId)}/heartbeat`,
        {
          method: "POST",
          headers: this.roomHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({
            clientId: this.clientId,
            name: this.name,
          }),
        },
      ).catch(() => {
        // offline tolerant
      });
    }, 10000);

    return true;
  }

  stop(): void {
    if (this.hb !== null) {
      window.clearInterval(this.hb);
      this.hb = null;
    }

    if (this.es) {
      try {
        this.es.close();
      } catch {
        // ignore
      }

      this.es = null;
    }

    if (this.roomId && this.clientId) {
      void fetch(
        `${API_BASE}/rooms/${encodeURIComponent(this.roomId)}/leave`,
        {
          method: "POST",
          headers: this.roomHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ clientId: this.clientId }),
        },
      ).catch(() => {
        // offline tolerant
      });
    }

    this.connected = false;
    this.shareToken = "";
    this.role = "edit";
    this.dispatch("obs:live-disconnected", { roomId: this.roomId });
  }

  async sendChange(type: string, payload: Any = {}): Promise<boolean> {
    if (!this.roomId || !this.clientId) {
      return false;
    }

    // Client mirror of the server rule: a view-only link may still send
    // selection locks (presence), but no model change. The server enforces
    // this with 403; refusing here keeps the UI honest before the round trip.
    if (this.role === "view" && type !== "lock" && type !== "unlock") {
      return false;
    }

    try {
      const res = await fetch(
        `${API_BASE}/rooms/${encodeURIComponent(this.roomId)}/change`,
        {
          method: "POST",
          headers: this.roomHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({
            clientId: this.clientId,
            type,
            payload,
          }),
        },
      );

      return res.ok;
    } catch {
      return false;
    }
  }

  getPresenceUrl(): string {
    return `${API_BASE}/rooms/${encodeURIComponent(this.roomId)}`;
  }

  private dispatch(name: string, detail: Any): void {
    try {
      window.dispatchEvent(new CustomEvent(name, { detail }));
    } catch {
      // ignore
    }
  }
}

export const realtimeClient = new RealtimeClient();

obsRealtimeClient = realtimeClient;

export function setupRealtimeClient(): void {
  console.log("[realtime-client] ready. Use the realtime client join(roomId, name)");
}