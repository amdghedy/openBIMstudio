/**
 * Cloud account — sign in with an email account or Google, and keep projects
 * in a per-user cloud vault so they can be reopened from any device
 * (desktop, tablet or phone browser).
 *
 * Backend: worker/auth.ts — AuthVault Durable Object on the same origin:
 *   POST /api/auth/register | login | logout | forgot | reset, GET /api/auth/me
 *   GET  /api/auth/google/start → Google consent (when the deployment has
 *         GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET secrets configured); opened
 *         as a popup that messages the opener and closes itself
 *   GET/POST /api/projects, GET/DELETE /api/projects/<id>
 *
 * The session lives in an HttpOnly cookie, so the page scripts can only ask
 * "am I signed in?" — the token itself is never readable from JS. Returning
 * users are signed in automatically for 30 days; the dialog also remembers
 * the last used emails (localStorage) as one-click "Continue as" chips.
 * Forgot password: POST /api/auth/forgot creates a single-use token; the
 * worker emails the link (RESEND_API_KEY) or returns the one-time code,
 * which opens the reset form directly without ever entering a URL;
 * /?reset=<token> (email links only) opens the "choose a new password"
 * dialog and is stripped from the address bar on arrival.
 *
 * UI:
 *   - An account button in the ribbon tab row (next to the brand) and in the
 *     Project Center header: "Sign in" when signed out, the user's name when
 *     signed in. Opens a dropdown menu with the cloud actions.
 *   - Sign in / create account dialog (email + password) with a
 *     "Continue with Google" button.
 *   - "My cloud projects" dialog: save the current project, open it again on
 *     any device, delete old copies.
 *
 * Cloud saves reuse the exact .obsproj project file format (buildProjectFile),
 * and cloud opens go through importProjectFile, so a cloud project is
 * byte-compatible with File → Open.
 */
import { ctx } from "../core/context";
import { registerCommand } from "./command-palette";
import { startUserStateSync, signOutRestoreGuest, stopUserStateSync, endStaleAccountScope, accountScopeDiffers } from "./user-state";
import { importUnassignedLocalFiles, hasUnassignedLocalFiles } from "./local-import";
import { confirmDialog, openFormModal } from "./form-modal";
import { anyUnsavedWork, registerDirtyCheck } from "../core/dirty-registry";
import { getCurrentProject, saveProject, isDirty as projectIsDirty } from "../modules/projects/projects";
import * as store from "../modules/projects/store";
import { buildProjectFile, suggestedFileName } from "../modules/projects/project-file";
import { importProjectFile } from "../modules/projects/project-file-io";
import { fmtDateTime } from "../core/region";

const STYLE = `
.obs-acct{position:relative;display:inline-flex;align-items:center;z-index:80;flex:0 0 auto}
.obs-acct__btn{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 9px;
  border-radius:8px;border:1px solid rgba(148,163,184,.28);background:rgba(15,20,28,.72);
  color:#cbd5e1;font:600 11px/1 ui-monospace,SFMono-Regular,Menlo,monospace;cursor:pointer;
  transition:background .15s,border-color .15s,color .15s;max-width:200px;white-space:nowrap}
.obs-acct__btn:hover{background:rgba(56,189,248,.14);border-color:rgba(56,189,248,.5);color:#e2e8f0}
.obs-acct__btn svg{width:14px;height:14px;flex:none;fill:none;stroke:currentColor;stroke-width:1.6;
  stroke-linecap:round;stroke-linejoin:round}
.obs-acct__btn .nm{overflow:hidden;text-overflow:ellipsis;max-width:120px}
.obs-acct__dot{width:7px;height:7px;border-radius:50%;background:#22c55e;flex:none;
  box-shadow:0 0 6px rgba(34,197,94,.7)}
.obs-acct__menu{position:fixed;min-width:240px;padding:6px;
  border-radius:10px;border:1px solid rgba(148,163,184,.25);background:#0d1219;
  box-shadow:0 12px 32px rgba(0,0,0,.55);display:none;z-index:9600}
.obs-acct.is-open .obs-acct__menu{display:block}
.obs-acct__menu-title{padding:6px 8px 4px;font:600 10px/1.3 ui-monospace,monospace;
  letter-spacing:.08em;text-transform:uppercase;color:#64748b;white-space:nowrap}
.obs-acct__item{display:flex;align-items:center;gap:8px;width:100%;padding:7px 8px;border:0;
  border-radius:7px;background:transparent;color:#cbd5e1;font:13px/1.2 system-ui,sans-serif;
  text-align:start;cursor:pointer}
.obs-acct__item:hover{background:rgba(56,189,248,.12)}
.obs-acct__item .k{margin-inline-start:auto;font:600 10px/1 ui-monospace,monospace;color:#64748b}
/* ── dialogs ── */
.obs-acct-overlay{position:fixed;inset:0;z-index:9700;display:flex;align-items:center;
  justify-content:center;background:rgba(4,6,10,.62);backdrop-filter:blur(3px);padding:16px}
.obs-acct-card{width:min(420px,94vw);max-height:86vh;overflow:auto;border-radius:14px;
  border:1px solid rgba(148,163,184,.25);background:#0d1219;color:#e2e8f0;
  box-shadow:0 24px 80px rgba(0,0,0,.6);font:13px/1.45 system-ui,sans-serif}
.obs-acct-card__head{display:flex;align-items:center;justify-content:space-between;
  padding:14px 16px 10px;border-bottom:1px solid rgba(148,163,184,.14)}
.obs-acct-card__title{font:600 15px/1.2 system-ui,sans-serif;color:#f1f5f9}
.obs-acct-card__x{border:0;background:transparent;color:#94a3b8;font:16px/1 system-ui;cursor:pointer;padding:4px}
.obs-acct-card__x:hover{color:#e2e8f0}
.obs-acct-card__body{padding:12px 16px 16px;display:flex;flex-direction:column;gap:10px}
.obs-acct-field{display:flex;flex-direction:column;gap:4px}
.obs-acct-field label{font:600 10px/1 ui-monospace,monospace;letter-spacing:.08em;
  text-transform:uppercase;color:#64748b}
.obs-acct-field input{height:34px;padding:0 10px;border-radius:8px;font:13px system-ui,sans-serif;
  border:1px solid rgba(148,163,184,.3);background:#0a0e14;color:#e2e8f0;outline:none}
.obs-acct-field input:focus{border-color:#38bdf8}
.obs-acct-submit{height:36px;border:0;border-radius:8px;background:#0ea5e9;color:#04121d;
  font:700 13px system-ui,sans-serif;cursor:pointer}
.obs-acct-submit:hover{background:#38bdf8}
.obs-acct-submit[disabled]{opacity:.55;cursor:default}
.obs-acct-google{height:40px;display:flex;align-items:center;justify-content:center;gap:10px;
  border-radius:8px;border:1px solid rgba(148,163,184,.4);background:#fff;color:#1f2937;
  font:700 13px system-ui,sans-serif;cursor:pointer;text-decoration:none;width:100%;box-sizing:border-box}
.obs-acct-google:hover{background:#f3f4f6;border-color:#9ca3af}
.obs-acct-google svg{flex:0 0 auto}
.obs-acct-or{display:flex;align-items:center;gap:10px;color:#64748b;font:11px system-ui;margin:4px 0}
.obs-acct-or::before,.obs-acct-or::after{content:"";flex:1;height:1px;background:rgba(148,163,184,.25)}
.obs-acct-swap{background:transparent;border:0;color:#38bdf8;font:12px system-ui;cursor:pointer;
  text-align:center;padding:2px}
.obs-acct-err{color:#fca5a5;font:12px system-ui;min-height:15px;white-space:pre-wrap}
.obs-acct-ok{color:#86efac;font:12px/1.55 system-ui;white-space:pre-wrap}
.obs-acct-ok a{color:#38bdf8;font-weight:600}
.obs-acct-chip{display:inline-flex;align-items:center;height:28px;padding:0 10px;border-radius:999px;
  border:1px solid rgba(56,189,248,.4);background:rgba(56,189,248,.1);color:#7dd3fc;
  font:600 12px system-ui,sans-serif;cursor:pointer;max-width:100%;overflow:hidden;
  text-overflow:ellipsis;white-space:nowrap}
.obs-acct-chip:hover{background:rgba(56,189,248,.22)}
.obs-acct-chips{display:flex;flex-wrap:wrap;gap:6px}
.obs-acct-forgot{background:transparent;border:0;color:#94a3b8;font:12px system-ui;cursor:pointer;
  text-align:center;padding:2px;text-decoration:underline;text-underline-offset:3px}
.obs-acct-forgot:hover{color:#e2e8f0}
.obs-acct-note{color:#64748b;font:11px/1.5 system-ui,sans-serif}
.obs-acct-hint{border:1px solid rgba(251,191,36,.35);background:rgba(251,191,36,.08);
  color:#fcd34d;font:11px/1.5 system-ui,sans-serif;border-radius:8px;padding:8px 10px}
/* cloud projects list */
.obs-acct-row{display:flex;align-items:center;gap:8px;padding:9px 10px;border-radius:9px;
  border:1px solid rgba(148,163,184,.16);background:rgba(15,20,28,.55)}
.obs-acct-row__main{flex:1;min-width:0}
.obs-acct-row__name{font:600 13px/1.3 system-ui,sans-serif;color:#e2e8f0;overflow:hidden;
  text-overflow:ellipsis;white-space:nowrap}
.obs-acct-row__meta{font:11px/1.3 ui-monospace,monospace;color:#64748b}
.obs-acct-row button{border-radius:7px;border:1px solid rgba(148,163,184,.3);background:transparent;
  color:#cbd5e1;font:600 11px system-ui;padding:6px 10px;cursor:pointer;flex:none}
.obs-acct-row button:hover{border-color:#38bdf8;color:#e2e8f0}
.obs-acct-row button.danger:hover{border-color:#f87171;color:#fecaca}
.obs-acct-row--save{justify-content:center;background:rgba(14,165,233,.12);
  border-color:rgba(14,165,233,.4);color:#7dd3fc;font:600 12px system-ui;cursor:pointer}
.obs-acct-row--save:hover{background:rgba(14,165,233,.2)}
.obs-acct-empty{color:#64748b;font:12px system-ui;text-align:center;padding:14px 0}
`;

type SessionUser = { email: string; name: string; provider: string };

let currentUser: SessionUser | null = null;
let meRequest: Promise<void> | null = null;
let googleReady: boolean | null = null;

/**
 * Probe (and cache) whether this deployment has Google OAuth configured.
 * Lets the UI explain — inside the dialog — instead of navigating away to a
 * bare "not configured" response when the owner has not set the secrets yet.
 */
async function googleConfigured(): Promise<boolean> {
  if (googleReady !== null) return googleReady;
  try {
    const res = await fetch("/api/auth/google/status", { credentials: "same-origin" });
    googleReady = Boolean((await res.json() as { configured?: boolean }).configured);
  } catch {
    googleReady = false;
  }
  return googleReady;
}

/** Amber, once-per-dialog note explaining the state and the owner setup steps. */
function showGoogleSetupHint(anchor: HTMLElement): void {
  if (anchor.parentElement?.querySelector(":scope > .obs-acct-hint")) return;
  const hint = document.createElement("div");
  hint.className = "obs-acct-hint";
  hint.textContent =
    "Google sign-in isn't set up on this deployment yet — email accounts work right now " +
    "(create one above). To enable Google: in Google Cloud Console create an OAuth client ID " +
    "(Web application) with redirect URI " +
    `${location.origin}/api/auth/google/callback` +
    ", then set the GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET Worker secrets. " +
    "The button starts working after the next deploy — no code changes needed.";
  anchor.insertAdjacentElement("afterend", hint);
}

function toast(kind: string, msg: string): void {
  try {
    window.dispatchEvent(new CustomEvent("obs-toast", { detail: { kind, message: msg, timeout: 2200 } }));
  } catch {
    console.log(`[cloud-acct] ${msg}`);
  }
}

// ── remembered logins ────────────────────────────────────────────────────
// Email addresses are no longer remembered in the browser: anyone using the same
// browser could read them. Any list saved by an older version is deleted.

const REMEMBER_KEY = "obs:acct:emails";
try { localStorage.removeItem(REMEMBER_KEY); } catch { /* private browsing */ }

function rememberedEmails(): string[] {
  return [];
}

function rememberEmail(_email: string): void {
  /* intentionally not stored */
}

// ── Google OAuth popup ────────────────────────────────────────────────────

let googleListenerReady = false;

/**
 * Opens the Google consent as a popup window: Google lists the previously
 * used accounts (select_account), the callback page posts the result back to
 * this window and closes itself — the app never navigates away. Falls back
 * to the classic full-page redirect when the popup is blocked.
 */
/**
 * Prefer full-page Google OAuth. Popups are blocked often and postMessage can
 * fail under COOP/COEP; the full-page callback sets the session cookie and
 * returns to /?signedin=1 which refreshAccountState already handles.
 */
function openGoogleOAuth(onDone?: (ok: boolean, message: string) => void): void {
  if (!googleListenerReady) {
    googleListenerReady = true;
    window.addEventListener("message", (e) => {
      if (e.origin !== location.origin) return;
      const d = e.data as { type?: string; ok?: boolean; message?: string } | null;
      if (!d || d.type !== "obs-oauth") return;
      void refreshAccountState().then(() => {
        remountAll();
        const ok = Boolean(d.ok && currentUser);
        if (ok) {
          rememberEmail(currentUser!.email);
          toast("success", `Welcome, ${buttonLabel()}! Signed in with Google.`);
        } else if (d.ok) {
          toast("error", "Google finished but the session did not stick — try again.");
        } else {
          toast("error", d.message || "Google sign-in failed.");
        }
        onDone?.(ok, d.message ?? "");
      });
    });
  }
  void (async () => {
    try {
      const res = await fetch("/api/auth/google/status", { credentials: "same-origin" });
      if (!res.ok) {
        toast(
          "error",
          "Sign-in API is not on this host. Open https://openbimstudio.amdghedy.workers.dev and try Continue with Google there.",
        );
        onDone?.(false, "auth-api-missing");
        return;
      }
      const body = (await res.json()) as { configured?: boolean };
      if (!body.configured) {
        toast("error", "Google sign-in is not configured on the server yet.");
        onDone?.(false, "not-configured");
        return;
      }
    } catch {
      toast(
        "error",
        "Cannot reach /api/auth. Use https://openbimstudio.amdghedy.workers.dev for Google sign-in.",
      );
      onDone?.(false, "auth-unreachable");
      return;
    }
    // Full-page flow is the reliable path (cookie + /?signedin=1).
    window.location.href = "/api/auth/google/start";
  })();
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  // Fail closed while the page shows another account's scope: only auth calls may pass.
  if (identityLocked && !path.startsWith("/api/auth/")) throw new Error("Account changed: reload the page to continue.");
  const res = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
    credentials: "same-origin",
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body?.error || `Request failed (${res.status})`);
  return body;
}

/** Set when this page load is the return from the Google callback (/?signedin=1): nothing can be unsaved yet. */
let justLanded = false;
let syncedFor: string | null = null;
/** The user declined a reload while the server identity differs from the page's local scope. */
let scopeDeclined = false;
/** Fail-closed lock: the page still shows another scope than the signed-in identity. No cloud calls or sync until resolved. */
let identityLocked = false;
registerDirtyCheck(() => projectIsDirty());

/**
 * Switching account changes which local files and settings the app uses and
 * reloads the page. It is automatic only when nothing can be lost (right after
 * the Google redirect, or no project/drawing reports unsaved changes). Otherwise
 * the user decides, and declining locks the page rather than leaving it usable
 * under the wrong identity.
 */
async function confirmScopeSwitch(what: string): Promise<boolean> {
  if (justLanded || !anyUnsavedWork()) return true;
  return confirmDialog(
    "Switch account?",
    `${what}\n\nThis reloads the app to switch your local files and settings. ` +
    `Unsaved changes in open projects or drawings would be lost, so save them first.\n\nReload now?`,
  );
}

/**
 * The server now knows a different person than the files and settings on screen.
 * Block the whole app (no editing, no cloud calls, no settings sync) until the user
 * reloads into the right scope, or signs the new account out and keeps working locally.
 */
function lockForIdentityMismatch(email: string): void {
  identityLocked = true;
  stopUserStateSync();
  if (document.getElementById("obs-identity-lock")) return;
  const wrap = document.createElement("div");
  wrap.id = "obs-identity-lock";
  wrap.setAttribute("role", "alertdialog");
  wrap.style.cssText = "position:fixed;inset:0;z-index:2147483000;background:rgba(10,14,24,.88);display:flex;align-items:center;justify-content:center;padding:24px";
  const box = document.createElement("div");
  box.style.cssText = "max-width:460px;background:#fff;color:#111;border-radius:12px;padding:22px;font:14px/1.5 system-ui,sans-serif;box-shadow:0 10px 40px rgba(0,0,0,.4)";
  const h = document.createElement("div");
  h.style.cssText = "font-weight:600;font-size:16px;margin-bottom:8px";
  h.textContent = "Account changed";
  const p = document.createElement("p");
  p.style.margin = "0 0 14px";
  p.textContent = `This browser is now signed in as ${email}, but this page still shows files and settings from another account. ` +
    `Editing and saving are paused so nothing is mixed between accounts.`;
  const row = document.createElement("div");
  row.style.cssText = "display:flex;gap:8px;flex-wrap:wrap";
  const reload = document.createElement("button");
  reload.textContent = "Reload and switch (unsaved changes are lost)";
  reload.onclick = () => { void startUserStateSync(email).catch(() => false).then(() => location.reload()); };
  const out = document.createElement("button");
  out.textContent = "Sign out the new account and keep working here";
  out.onclick = async () => {
    try { await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }); } catch { /* */ }
    currentUser = null;
    identityLocked = false;
    scopeDeclined = true;
    wrap.remove();
    toast("info", "Signed out. You are back in the files and settings that were open on this page.");
  };
  for (const b of [reload, out]) b.style.cssText = "padding:8px 12px;border-radius:8px;border:1px solid #888;background:#f4f4f4;cursor:pointer;font:inherit";
  row.append(reload, out);
  box.append(h, p, row);
  wrap.append(box);
  document.body.appendChild(wrap);
}

/** Ask the server who we are (once at a time — renderTabs can call freely). */
export function refreshAccountState(): Promise<void> {
  if (meRequest) return meRequest;
  meRequest = api<{ user: SessionUser | null }>("/api/auth/me")
    .then(async (r) => {
      currentUser = r.user;
      if (r.user) {
        const email = r.user.email.trim().toLowerCase();
        if (syncedFor === email) return; // already synced in this page load; never reload mid-session
        // Tie local preferences and local file lists to this account (see user-state.ts).
        if (accountScopeDiffers(email) && !(await confirmScopeSwitch(`You are signed in as ${email}.`))) {
          lockForIdentityMismatch(email);
          return;
        }
        syncedFor = email;
        if (await startUserStateSync(email)) location.reload();
      } else {
        stopUserStateSync();
        syncedFor = null;
        // The server says nobody is signed in: leave any previous account's local scope.
        if (accountScopeDiffers(null) && !scopeDeclined) {
          if (await confirmScopeSwitch("Your session has ended.")) { if (endStaleAccountScope()) location.reload(); }
          else { scopeDeclined = true; toast("info", "Session ended. Cloud sync is off. Save your work, then reload to return to your device's own files."); }
        }
      }
    })
    .catch(() => {
      currentUser = null;
    })
    .finally(() => {
      meRequest = null;
    });
  return meRequest;
}

function ensureStyle(): void {
  if (document.getElementById("obs-acct-style")) return;
  const style = document.createElement("style");
  style.id = "obs-acct-style";
  style.textContent = STYLE;
  document.head.appendChild(style);
}

const PERSON_SVG =
  `<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="3.6"/><path d="M4.5 20c1.2-3.6 4-5.4 7.5-5.4s6.3 1.8 7.5 5.4"/></svg>`;

function buttonLabel(): string {
  if (!currentUser) return "Sign in";
  return currentUser.name || currentUser.email.split("@")[0];
}

/**
 * Mount (or re-mount) the account button into the given host. Called from the
 * ribbon tab row renderer and the Project Center header, both of which rebuild
 * their DOM freely — so this stays cheap and side-effect-free.
 */
export function mountAccountButton(host: HTMLElement): void {
  ensureStyle();
  void refreshAccountState().then(() => {
    // Re-render once the session check resolves so the label is accurate.
    if (!host.isConnected) return;
    renderButton(host);
  });
  if (host.querySelector(":scope > .obs-acct")) return;
  renderButton(host);
}

function renderButton(host: HTMLElement): void {
  const old = host.querySelector(":scope > .obs-acct");
  const wrap = document.createElement("div");
  wrap.className = "obs-acct";
  const btn = document.createElement("button");
  btn.className = "obs-acct__btn";
  btn.type = "button";
  btn.title = currentUser ? `Account: ${currentUser.email}` : "Sign in to save your projects to the cloud";
  btn.innerHTML =
    PERSON_SVG +
    (currentUser ? `<span class="obs-acct__dot"></span>` : "") +
    `<span class="nm"></span>`;
  (btn.querySelector(".nm") as HTMLElement).textContent = buttonLabel();
  btn.onclick = (e) => {
    e.stopPropagation();
    const open = wrap.classList.toggle("is-open");
    if (open) positionMenu(btn, wrap);
  };
  wrap.appendChild(btn);
  const menu = document.createElement("div");
  menu.className = "obs-acct__menu";
  buildMenu(menu);
  wrap.appendChild(menu);
  if (old) old.replaceWith(wrap);
  else host.appendChild(wrap);
  // The Instinct button used to be mounted here, beside the account button. The
  // owner asked for it off the platform ("remove instinct button from my platform
  // because it is not working as i want"), so it is unhooked rather than fixed:
  // features/instinct-link.ts is left in place, unimported and dormant, and can be
  // re-mounted here if it is ever wanted again.
}

function positionMenu(btn: HTMLButtonElement, wrap: HTMLElement): void {
  const menu = wrap.querySelector(".obs-acct__menu") as HTMLElement;
  const r = btn.getBoundingClientRect();
  menu.style.top = `${r.bottom + 6}px`;
  menu.style.left = `${Math.min(r.left, window.innerWidth - 260)}px`;
}

function menuItem(menu: HTMLElement, label: string, onClick: () => void, keyHint = ""): void {
  const item = document.createElement("button");
  item.className = "obs-acct__item";
  item.type = "button";
  item.innerHTML = `<span></span>${keyHint ? `<span class="k"></span>` : ""}`;
  (item.firstChild as HTMLElement).textContent = label;
  if (keyHint) (item.querySelector(".k") as HTMLElement).textContent = keyHint;
  item.onclick = () => {
    closeMenus();
    onClick();
  };
  menu.appendChild(item);
}

function closeMenus(): void {
  document.querySelectorAll(".obs-acct.is-open").forEach((el) => el.classList.remove("is-open"));
}

document.addEventListener("click", closeMenus);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeMenus();
});

function buildMenu(menu: HTMLElement): void {
  if (!currentUser) {
    const title = document.createElement("div");
    title.className = "obs-acct__menu-title";
    title.textContent = "Account — sign in to sync projects";
    menu.appendChild(title);
    menuItem(menu, "Continue with Google", () => {
      void (async () => {
        if (await googleConfigured()) {
          openGoogleOAuth();
        } else {
          // Google isn't configured on this deployment: /api/auth/google/start
          // only opens a blank popup that never reaches Google. Go straight
          // to the email dialog — it shows the owner setup hint itself.
          void openAuthDialog(false);
        }
      })();
    });
    menuItem(menu, "Sign in with email…", () => void openAuthDialog(false));
    menuItem(menu, "Create account…", () => void openAuthDialog(true));
  } else {
    const title = document.createElement("div");
    title.className = "obs-acct__menu-title";
    title.textContent = `Signed in: ${currentUser.email}`;
    menu.appendChild(title);
    menuItem(menu, "Save current project to cloud", () => void saveCurrentProjectToCloud());
    menuItem(menu, "My cloud projects…", () => void openCloudProjectsDialog());
    menuItem(menu, "Copy this device's earlier local files into this account…", () => void (async () => {
      try {
        if (!(await hasUnassignedLocalFiles())) { toast("info", "No earlier local files were found on this device."); return; }
        if (!(await confirmDialog("Copy earlier local files?", "Copy the local projects and drawings that were on this device before accounts into your account's local lists?\n\nThe originals stay where they are (visible when signed out). Nothing is deleted or overwritten."))) return;
        const n = await importUnassignedLocalFiles();
        toast("success", n ? `Copied ${n} item(s) into this account. Reloading…` : "Everything was already copied.");
        if (n) setTimeout(() => location.reload(), 600);
      } catch (err) {
        toast("error", err instanceof Error ? err.message : "Copy failed. Nothing was changed or deleted.");
      }
    })());
    menuItem(menu, "Sign out", async () => {
      try {
        if (!(await confirmDialog("Sign out?", "Sign out?\n\nThis reloads the app to switch back to this device's own files and settings. Unsaved changes in open projects or drawings would be lost, so save them first."))) return;
        // Sync + back up this account's settings BEFORE the session ends (needs the cookie).
        const restore = signOutRestoreGuest();
        const changed = await restore;
        await api("/api/auth/logout", { method: "POST" });
        stopUserStateSync();
        currentUser = null;
        remountAll();
        toast("success", "Signed out. Projects stay on this device.");
        if (changed) setTimeout(() => location.reload(), 400);
      } catch (err) {
        toast("error", err instanceof Error ? err.message : "Sign out failed.");
      }
    });
    menuItem(menu, "Delete my account…", () => void deleteMyAccount());
  }
  menuItem(menu, "Privacy & terms", () => { window.open("/legal/privacy.html", "_blank", "noopener"); });
}

/** Permanent self-service erasure of the cloud account (cloud data only; files on this device stay). */
async function deleteMyAccount(): Promise<void> {
  const user = currentUser;
  if (!user) return;
  try {
    const isPassword = user.provider === "password";
    const values = await openFormModal({
      title: "Delete my account",
      fields: [
        isPassword
          ? { kind: "text", key: "password", label: "Enter your password to confirm", secret: true, hint: "This permanently deletes your account, saved cloud projects and synced settings from our servers. It cannot be undone. Projects and drawings stored on this device are not touched." }
          : { kind: "text", key: "confirmEmail", label: `Type ${user.email} to confirm`, placeholder: user.email, hint: "This permanently deletes your account, saved cloud projects and synced settings from our servers. It cannot be undone. Projects and drawings stored on this device are not touched." },
      ],
    });
    if (!values) return;
    if (!(await confirmDialog("Delete account forever?", "Last chance: this erases your cloud account and cannot be undone.\n\nThis reloads the app afterwards. Save any open work first."))) return;
    await api("/api/auth/delete-account", {
      method: "POST",
      body: JSON.stringify(isPassword ? { password: String(values.password ?? "") } : { confirmEmail: String(values.confirmEmail ?? "") }),
    });
    stopUserStateSync();
    currentUser = null;
    remountAll();
    toast("success", "Your account was deleted. Projects on this device are untouched.");
    setTimeout(() => location.reload(), 800);
  } catch (err) {
    toast("error", err instanceof Error ? err.message : "Account deletion failed. Nothing was deleted.");
  }
}

/** Re-render every mounted account button (state changed). */
function remountAll(): void {
  document.querySelectorAll(".obs-acct").forEach((el) => {
    const host = el.parentElement;
    if (host) renderButton(host);
  });
}

// ── dialogs ───────────────────────────────────────────────────────────────

function closeOverlay(overlay: HTMLElement): void {
  overlay.remove();
}

function dialogShell(title: string): { overlay: HTMLElement; body: HTMLElement; close: () => void } {
  const overlay = document.createElement("div");
  overlay.className = "obs-acct-overlay";
  const card = document.createElement("div");
  card.className = "obs-acct-card";
  const head = document.createElement("div");
  head.className = "obs-acct-card__head";
  const h = document.createElement("div");
  h.className = "obs-acct-card__title";
  h.textContent = title;
  const x = document.createElement("button");
  x.className = "obs-acct-card__x";
  x.textContent = "✕";
  x.onclick = () => closeOverlay(overlay);
  head.append(h, x);
  const body = document.createElement("div");
  body.className = "obs-acct-card__body";
  card.append(head, body);
  overlay.appendChild(card);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) closeOverlay(overlay);
  });
  document.body.appendChild(overlay);
  return { overlay, body, close: () => closeOverlay(overlay) };
}

function field(body: HTMLElement, labelText: string, type: string, autocomplete: string): HTMLInputElement {
  const wrap = document.createElement("div");
  wrap.className = "obs-acct-field";
  const label = document.createElement("label");
  label.textContent = labelText;
  const input = document.createElement("input");
  input.type = type;
  input.setAttribute("autocomplete", autocomplete);
  input.spellcheck = false;
  wrap.append(label, input);
  body.appendChild(wrap);
  return input;
}

async function openAuthDialog(registerMode: boolean): Promise<void> {
  const { body, close } = dialogShell(registerMode ? "Create your account" : "Sign in");
  let isRegister = registerMode;

  const nameInput = field(body, "Name", "text", "name");
  const emailInput = field(body, "Email", "email", "email");
  const passInput = field(body, "Password", "password", "current-password");

  // Remembered logins — prefill the last email and offer one-click chips so
  // returning users only type their password.
  const remembered = rememberedEmails();
  if (remembered.length) {
    emailInput.value = remembered[0];
    const chips = document.createElement("div");
    chips.className = "obs-acct-chips";
    for (const em of remembered) {
      const chip = document.createElement("button");
      chip.className = "obs-acct-chip";
      chip.type = "button";
      chip.textContent = `Continue as ${em}`;
      chip.onclick = (e) => {
        e.preventDefault();
        emailInput.value = em;
        err.textContent = "";
        passInput.focus();
      };
      chips.appendChild(chip);
    }
    body.appendChild(chips);
  }

  const err = document.createElement("div");
  err.className = "obs-acct-err";
  const submit = document.createElement("button");
  submit.className = "obs-acct-submit";
  const forgot = document.createElement("button");
  forgot.className = "obs-acct-forgot";
  forgot.type = "button";
  forgot.textContent = "Forgot password?";
  forgot.onclick = (e) => {
    e.preventDefault();
    close();
    void openForgotDialog(emailInput.value);
  };
  const swap = document.createElement("button");
  swap.className = "obs-acct-swap";
  const google = document.createElement("a");
  google.className = "obs-acct-google";
  google.href = "/api/auth/google/start";
  google.innerHTML =
    `<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">` +
    `<path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>` +
    `<path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>` +
    `<path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>` +
    `<path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>` +
    `</svg><span>Continue with Google</span>`;
  google.addEventListener("click", (e) => {
    e.preventDefault();
    void (async () => {
      if (await googleConfigured()) {
        // Popup window → Google account chooser → posts back + closes itself.
        openGoogleOAuth((ok) => {
          if (ok) close();
        });
      } else {
        showGoogleSetupHint(google);
      }
    })();
  });
  const note = document.createElement("div");
  note.className = "obs-acct-note";
  note.textContent = "Your projects are stored in your account's private vault — sign in on any device to open them.";
  const legal = document.createElement("div");
  legal.className = "obs-acct-note";
  legal.dataset.obsLegal = "account";
  legal.innerHTML = 'By continuing you agree to the <a href="/legal/terms.html" target="_blank" rel="noopener">Terms</a> and have read the <a href="/legal/privacy.html" target="_blank" rel="noopener">Privacy statement</a>.';

  function render(): void {
    nameInput.parentElement!.style.display = isRegister ? "" : "none";
    submit.textContent = isRegister ? "Create account" : "Sign in";
    forgot.style.display = isRegister ? "none" : "";
    swap.textContent = isRegister
      ? "Already have an account? Sign in"
      : "New here? Create an account";
  }
  swap.onclick = (e) => {
    e.preventDefault();
    isRegister = !isRegister;
    err.textContent = "";
    render();
  };
  async function doSubmit(): Promise<void> {
    submit.disabled = true;
    err.textContent = "";
    try {
      // Friendly pre-flight check — mirrors the server's validEmail rule — so a
      // mistyped value (e.g. "gemini-3.6-flash") gets a helpful inline message
      // instead of a generic "Wrong email or password." from the server.
      const email = emailInput.value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) {
        err.textContent = "Enter a valid email address — for example you@example.com";
        return;
      }
      const payload = isRegister
        ? { email, password: passInput.value, name: nameInput.value }
        : { email, password: passInput.value };
      const res = await api<{ ok: true }>(isRegister ? "/api/auth/register" : "/api/auth/login", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      void res;
      rememberEmail(email);
      await refreshAccountState();
      remountAll();
      close();
      toast("success", `Welcome, ${buttonLabel()}! Your projects now sync to your account.`);
    } catch (e) {
      err.textContent = e instanceof Error ? e.message : "Something went wrong.";
    } finally {
      submit.disabled = false;
    }
  }
  submit.onclick = () => void doSubmit();
  passInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") void doSubmit();
  });
  emailInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      passInput.focus();
    }
  });
  nameInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      emailInput.focus();
    }
  });

  const orLine = document.createElement("div");
  orLine.className = "obs-acct-or";
  orLine.textContent = "or use email";
  body.append(google, orLine, err, submit, forgot, swap, note);
  body.appendChild(legal);
  render();
  emailInput.focus();
  void googleConfigured().then((ok) => {
    if (!ok && document.contains(google)) showGoogleSetupHint(google);
  });
}

// ── forgot password ───────────────────────────────────────────────────────

/** Step 1 of the reset: ask for the email and request a one-time reset link. */
async function openForgotDialog(presetEmail = ""): Promise<void> {
  const { body, close } = dialogShell("Reset your password");
  const info = document.createElement("div");
  info.className = "obs-acct-note";
  info.textContent =
    "Enter the email you signed up with — we create a one-time reset link that works for 30 minutes.";
  const emailInput = field(body, "Email", "email", "email");
  emailInput.value = presetEmail;
  const out = document.createElement("div");
  out.className = "obs-acct-err";
  const submit = document.createElement("button");
  submit.className = "obs-acct-submit";
  submit.textContent = "Send reset link";
  const back = document.createElement("button");
  back.className = "obs-acct-swap";
  back.textContent = "← Back to sign in";
  back.onclick = (e) => {
    e.preventDefault();
    void openAuthDialog(false);
  };
  async function doSend(): Promise<void> {
    submit.disabled = true;
    out.textContent = "";
    out.classList.remove("obs-acct-ok");
    try {
      const email = emailInput.value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) {
        out.textContent = "Enter a valid email address — for example you@example.com";
        return;
      }
      const res = await api<{ ok: true; mailSent?: boolean }>("/api/auth/forgot", {
        method: "POST",
        body: JSON.stringify({ email }),
      });
      out.classList.add("obs-acct-ok");
      if (res.mailSent) {
        out.textContent = `Reset link sent to ${email} — check your inbox (and spam). It works once and expires in 30 minutes.`;
      } else {
        // Uniform wording — never confirms whether the address exists.
        // The reset token is never returned to the requester (anyone can
        // ask for anyone's email), so when mail is not configured there
        // is no self-service reset; say so plainly. Points Google-only
        // accounts at the Google button instead.
        out.textContent =
          "If that email has an account, a reset link has been sent to it. Nothing arrived? This deployment may not have email configured — contact its owner. Signed up with Google? Just use “Continue with Google”.";
      }
      submit.style.display = "none";
      emailInput.parentElement!.style.display = "none";
      info.textContent = "Keep this dialog open if you still need the link.";
    } catch (e) {
      out.textContent = e instanceof Error ? e.message : "Something went wrong.";
    } finally {
      submit.disabled = false;
    }
  }
  submit.onclick = () => void doSend();
  emailInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void doSend();
    }
  });
  body.append(out, submit, back);
  emailInput.focus();
}

/** Step 2 (landed from /?reset=<token>): pick a new password, auto sign-in. */
async function openResetDialog(token: string): Promise<void> {
  const { body, close } = dialogShell("Choose a new password");
  const info = document.createElement("div");
  info.className = "obs-acct-note";
  info.textContent = "Your reset link is valid. Pick a new password (at least 6 characters) — you'll be signed in automatically.";
  const passInput = field(body, "New password", "password", "new-password");
  const confirmInput = field(body, "Repeat the new password", "password", "new-password");
  const err = document.createElement("div");
  err.className = "obs-acct-err";
  const submit = document.createElement("button");
  submit.className = "obs-acct-submit";
  submit.textContent = "Save password & sign in";
  async function doReset(): Promise<void> {
    submit.disabled = true;
    err.textContent = "";
    try {
      if (passInput.value.length < 6) {
        err.textContent = "Password must be at least 6 characters.";
        return;
      }
      if (passInput.value !== confirmInput.value) {
        err.textContent = "The two passwords don't match.";
        return;
      }
      await api<{ ok: true }>("/api/auth/reset", {
        method: "POST",
        body: JSON.stringify({ token, password: passInput.value }),
      });
      await refreshAccountState();
      remountAll();
      close();
      toast("success", `Password updated — welcome back, ${buttonLabel()}!`);
    } catch (e) {
      err.textContent = e instanceof Error ? e.message : "Something went wrong.";
    } finally {
      submit.disabled = false;
    }
  }
  submit.onclick = () => void doReset();
  const onEnter = (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void doReset();
    }
  };
  passInput.addEventListener("keydown", onEnter);
  confirmInput.addEventListener("keydown", onEnter);
  body.append(err, submit);
  passInput.focus();
}

// ── URL landings ──────────────────────────────────────────────────────────

/**
 * Reacts to the two app landings, then cleans the address bar:
 *   /?reset=<token>  → open the "choose a new password" dialog (email link
 *                      or the inline link from the forgot dialog)
 *   /?signedin=1     → returning from the full-page Google callback: greet
 *                      the user and remember the account
 */
export function handleAuthUrlParams(): void {
  const url = new URL(location.href);
  const clean = () => {
    url.searchParams.delete("reset");
    url.searchParams.delete("signedin");
    history.replaceState(null, "", `${url.pathname}${url.searchParams.toString() ? `?${url.searchParams}` : ""}${url.hash}`);
  };
  const reset = url.searchParams.get("reset");
  if (reset) {
    clean();
    void openResetDialog(reset);
    return;
  }
  if (url.searchParams.get("signedin") === "1") {
    justLanded = true;
    clean();
    void refreshAccountState().then(() => {
      remountAll();
      if (currentUser) {
        rememberEmail(currentUser.email);
        toast("success", `Welcome back, ${buttonLabel()}! Signed in with Google.`);
      }
    });
  }
}

// ── cloud project vault ───────────────────────────────────────────────────

async function blobToBase64(blob: Blob): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read the project data."));
    reader.readAsDataURL(blob);
  });
  const comma = dataUrl.indexOf(",");
  return comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
}

function formatSize(b64: number): string {
  const raw = Math.floor((b64 * 3) / 4);
  if (raw < 1024) return `${raw} B`;
  if (raw < 1024 * 1024) return `${(raw / 1024).toFixed(1)} KB`;
  return `${(raw / 1024 / 1024).toFixed(2)} MB`;
}

/** Serialize the open project (same format as Save to File) and upload it. */
export async function saveCurrentProjectToCloud(): Promise<boolean> {
  if (!currentUser) {
    await openAuthDialog(false);
    return false;
  }
  const cur = getCurrentProject();
  if (!cur) {
    toast("warn", "Open or create a project first.");
    return false;
  }
  try {
    toast("success", "Preparing the project…");
    await saveProject(true); // flush live state into the project database
    const doc = (await store.getProject(cur.id)) ?? cur;
    const blobs = await store.getModelBlobs(cur.id);
    const blob = buildProjectFile(doc, blobs);
    const data = await blobToBase64(blob);
    const res = await api<{ project: { id: string; name: string } }>("/api/projects", {
      method: "POST",
      body: JSON.stringify({ id: doc.id, name: doc.name || suggestedFileName(doc), data }),
    });
    toast("success", `Saved "${res.project.name}" to your cloud vault.`);
    return true;
  } catch (err) {
    toast("error", err instanceof Error ? err.message : "Cloud save failed.");
    return false;
  }
}

interface CloudProject {
  openedAt?: number;
  id: string;
  name: string;
  updatedAt: number;
  size: number;
}

async function openCloudProjectsDialog(): Promise<void> {
  if (!currentUser) {
    await openAuthDialog(false);
    return;
  }
  const { body, close, overlay } = dialogShell("My cloud projects");
  const saveRow = document.createElement("button");
  saveRow.className = "obs-acct-row--save obs-acct-row";
  saveRow.textContent = "＋ Save current project to cloud";
  saveRow.onclick = async () => {
    const ok = await saveCurrentProjectToCloud();
    if (ok) {
      close();
      setTimeout(() => void openCloudProjectsDialog(), 150);
    }
  };
  body.appendChild(saveRow);
  const list = document.createElement("div");
  list.style.display = "flex";
  list.style.flexDirection = "column";
  list.style.gap = "6px";
  body.appendChild(list);
  const status = document.createElement("div");
  status.className = "obs-acct-empty";
  status.textContent = "Loading…";
  list.appendChild(status);

  let projects: CloudProject[];
  try {
    projects = (await api<{ projects: CloudProject[] }>("/api/projects")).projects;
  } catch (err) {
    status.textContent = err instanceof Error ? err.message : "Could not load your projects.";
    return;
  }
  list.innerHTML = "";
  if (!projects.length) {
    const empty = document.createElement("div");
    empty.className = "obs-acct-empty";
    empty.textContent = "No cloud projects yet. Save the open project to your vault — then open it from any device.";
    list.appendChild(empty);
    return;
  }
  for (const p of projects) {
    const row = document.createElement("div");
    row.className = "obs-acct-row";
    const main = document.createElement("div");
    main.className = "obs-acct-row__main";
    const nm = document.createElement("div");
    nm.className = "obs-acct-row__name";
    nm.textContent = p.name;
    nm.title = p.name;
    const meta = document.createElement("div");
    meta.className = "obs-acct-row__meta";
    const opened = p.openedAt ? ` · opened ${fmtDateTime(p.openedAt)}` : "";
    meta.textContent = `saved ${fmtDateTime(p.updatedAt)}${opened} · ${formatSize(p.size)}`;
    main.append(nm, meta);
    const openBtn = document.createElement("button");
    openBtn.textContent = "Open";
    openBtn.onclick = async () => {
      openBtn.disabled = true;
      try {
        const res = await api<{ data: string }>(`/api/projects/${encodeURIComponent(p.id)}`);
        const bytes = Uint8Array.from(atob(res.data), (c) => c.charCodeAt(0));
        const file = new File([bytes], `${p.name}.obsproj`, { type: "application/vnd.openbimstudio.project" });
        close();
        await importProjectFile(file);
        try {
          overlay.remove();
        } catch { /* already closed */ }
      } catch (err) {
        openBtn.disabled = false;
        toast("error", err instanceof Error ? err.message : "Could not open the cloud project.");
      }
    };
    const delBtn = document.createElement("button");
    delBtn.textContent = "Delete";
    delBtn.className = "danger";
    delBtn.onclick = async () => {
      delBtn.disabled = true;
      try {
        await api(`/api/projects/${encodeURIComponent(p.id)}`, { method: "DELETE" });
        row.remove();
        if (!list.querySelector(".obs-acct-row:not(.obs-acct-row--save)")) {
          const empty = document.createElement("div");
          empty.className = "obs-acct-empty";
          empty.textContent = "No cloud projects left.";
          list.appendChild(empty);
        }
        toast("success", `Deleted "${p.name}" from the cloud.`);
      } catch (err) {
        delBtn.disabled = false;
        toast("error", err instanceof Error ? err.message : "Delete failed.");
      }
    };
    row.append(main, openBtn, delBtn);
    list.appendChild(row);
  }
}

// ── setup ─────────────────────────────────────────────────────────────────

let installed = false;

export function setupCloudAccount(): void {
  if (installed) return;
  installed = true;
  ensureStyle();
  void refreshAccountState();
  // Password-reset links (/?reset=…) and Google full-page returns (/?signedin=1).
  handleAuthUrlParams();
  try {
    (ctx.features as Record<string, unknown>).cloudAccount = {
      open: () => void openCloudProjectsDialog(),
      save: () => void saveCurrentProjectToCloud(),
      signIn: () => void openAuthDialog(false),
      forgot: () => void openForgotDialog(),
      refresh: () => refreshAccountState(),
    };
  } catch { /* features registry unavailable during early boot */ }
  try {
    registerCommand({ id: "acct.signin", label: "Account — Sign in / Create account", category: "Account", run: () => void openAuthDialog(!currentUser) });
    registerCommand({ id: "acct.forgot", label: "Account — Forgot password (reset link)", category: "Account", run: () => void openForgotDialog() });
    registerCommand({ id: "acct.projects", label: "Cloud — My projects (open from any device)", category: "Account", run: () => void openCloudProjectsDialog() });
    registerCommand({ id: "acct.save", label: "Cloud — Save current project", category: "Account", run: () => void saveCurrentProjectToCloud() });
  } catch { /* command palette deferred */ }
}
