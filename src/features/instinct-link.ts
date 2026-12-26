/**
 * Instinct link — the button that starts a live chat with the user's Instinct
 * from inside OpenBIMStudio.
 *
 * What this is, and what it is not: Instinct has no public API for a third
 * party site, so nothing is embedded and nothing here talks to Instinct. The
 * live chat happens in the messaging app on the user's phone. This button is
 * the one place in the platform that says so and opens it:
 *
 *  - On iPhone and iPad it is an `sms:` link to Instinct's line, which opens
 *    Messages with that conversation, so the chat is the real one the user
 *    already has.
 *  - Everywhere else it offers the number to copy and the Instinct app for
 *    that platform, because a desktop browser has no Messages to open.
 *
 * Linking: a signed-in user enters their mobile number once. It is stored as
 * the account preference `obs.instinct.phone`, so it follows the account
 * (user-state.ts syncs it to the worker's per-account state) and the dialog
 * can say which number is linked.
 */
import { t } from "../core/i18n";
import { openFormModal } from "./form-modal";

/** Instinct's line. One place, so the number is never typed twice. */
export const INSTINCT_NUMBER = "+16283048497";
export const INSTINCT_SMS_HREF = `sms:${INSTINCT_NUMBER}`;
export const INSTINCT_APP_IOS = "https://apps.apple.com/us/app/instinct-personal-assistant/id6759595676";
export const INSTINCT_APP_ANDROID = "https://play.google.com/store/apps/details?id=co.instinct.mobile";
/** Account preference holding the linked mobile number (must be in USER_PREF_KEYS, both sides). */
export const INSTINCT_PHONE_KEY = "obs.instinct.phone";

/** How this browser can reach the chat: an sms: link, or the app store. */
export type ChatTarget = { kind: "sms"; href: string } | { kind: "app"; store: string };

/**
 * The chat route for a browser. iOS (including iPadOS, which reports a Mac
 * user agent with touch) opens Messages; everything else gets the app.
 */
export function chatTargetFor(userAgent: string, platform = "", maxTouchPoints = 0): ChatTarget {
  const ios = /iPad|iPhone|iPod/.test(userAgent) || (platform === "MacIntel" && maxTouchPoints > 1);
  if (ios) return { kind: "sms", href: INSTINCT_SMS_HREF };
  const android = /Android/.test(userAgent);
  return { kind: "app", store: android ? INSTINCT_APP_ANDROID : INSTINCT_APP_IOS };
}

/** The route for this browser. */
export function chatTarget(): ChatTarget {
  const nav = typeof navigator === "undefined" ? null : navigator;
  return chatTargetFor(nav?.userAgent ?? "", (nav as unknown as { platform?: string })?.platform ?? "", nav?.maxTouchPoints ?? 0);
}

/**
 * A mobile number in the one form the platform stores: "+" and digits. Spaces,
 * dashes, dots and brackets are dropped; anything else, or a length outside
 * 8-15 digits, is not a number we keep.
 */
export function normalizePhone(raw: string): string | null {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return null;
  if (!/^[+()\d\s.-]+$/.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 15) return null;
  return `+${digits}`;
}

/** The number linked to this account on this browser, or "" when none is. */
export function readLinkedPhone(): string {
  try {
    return localStorage.getItem(INSTINCT_PHONE_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Store the linked number. user-state.ts uploads it as part of the account's preferences. */
export function saveLinkedPhone(phone: string): void {
  try {
    if (phone) localStorage.setItem(INSTINCT_PHONE_KEY, phone);
    else localStorage.removeItem(INSTINCT_PHONE_KEY);
  } catch { /* private mode: the dialog still works for this session */ }
}

type SessionUser = { email: string; name?: string };
let sessionUser: SessionUser | null = null;
let sessionAsked: Promise<SessionUser | null> | null = null;

/** Who is signed in, asked once per page load (the account UI reloads the page on a change). */
function signedInUser(): Promise<SessionUser | null> {
  if (sessionAsked) return sessionAsked;
  sessionAsked = fetch("/api/auth/me", { credentials: "same-origin" })
    .then((r) => (r.ok ? r.json() : { user: null }))
    .then((body: { user?: SessionUser | null }) => {
      sessionUser = body?.user ?? null;
      return sessionUser;
    })
    .catch(() => null)
    .finally(() => { sessionAsked = null; });
  return sessionAsked;
}

const STYLE_ID = "obs-instinct-style";
const STYLE = `
.obs-inst{position:relative;display:inline-flex;align-items:center;flex:0 0 auto;margin-inline-start:6px}
.obs-inst__btn{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 9px;
  border-radius:8px;border:1px solid rgba(56,189,248,.45);background:rgba(14,30,44,.8);
  color:#bfe6ff;font:600 11px/1 ui-monospace,SFMono-Regular,Menlo,monospace;cursor:pointer;
  white-space:nowrap;transition:background .15s,border-color .15s,color .15s}
.obs-inst__btn:hover{background:rgba(56,189,248,.2);border-color:rgba(56,189,248,.75);color:#eaf6ff}
.obs-inst__btn svg{width:13px;height:13px;flex:none;fill:none;stroke:currentColor;stroke-width:1.7;
  stroke-linecap:round;stroke-linejoin:round}
.obs-inst__dot{width:7px;height:7px;border-radius:50%;background:#38bdf8;flex:none;
  box-shadow:0 0 6px rgba(56,189,248,.8)}
.obs-inst-ov{position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,.55);
  backdrop-filter:blur(2px);display:flex;align-items:center;justify-content:center;
  font:13px system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.obs-inst-card{width:420px;max-width:calc(100vw - 32px);background:#11161d;color:#dbe4ee;
  border:1px solid rgba(148,163,184,.3);border-radius:12px;padding:18px 18px 14px;
  box-shadow:0 24px 64px rgba(0,0,0,.55)}
.obs-inst-card h3{margin:0 0 4px;font-size:15px;color:#e8f2fb}
.obs-inst-card p{margin:8px 0;line-height:1.45;color:#aebbcb}
.obs-inst-card .lnk{display:inline-flex;align-items:center;gap:6px;margin:6px 0;
  padding:9px 12px;border-radius:9px;border:1px solid rgba(56,189,248,.5);
  background:rgba(56,189,248,.14);color:#dff1ff;font:600 12px/1 inherit;text-decoration:none;cursor:pointer}
.obs-inst-card .lnk:hover{background:rgba(56,189,248,.24)}
.obs-inst-card .num{font:700 15px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace;color:#eaf6ff}
.obs-inst-card .row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:10px 0 2px}
.obs-inst-card .ghost{padding:7px 10px;border-radius:8px;border:1px solid rgba(148,163,184,.4);
  background:transparent;color:#c7d3e0;font:600 11px/1 inherit;cursor:pointer;text-decoration:none}
.obs-inst-card .ghost:hover{border-color:rgba(148,163,184,.75);color:#eaf6ff}
.obs-inst-card .foot{display:flex;justify-content:flex-end;margin-top:14px}
.obs-inst-card .foot .ghost{padding:8px 14px;font-size:12px}
.obs-inst-card .who{color:#8fa3b8;font-size:12px}
`;

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = STYLE;
  document.head.appendChild(style);
}

const LINK_SVG = `<svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 1 1 8 8H8l-4 3z"/></svg>`;

function renderButton(host: HTMLElement): void {
  const old = host.querySelector(":scope > .obs-inst");
  const wrap = document.createElement("div");
  wrap.className = "obs-inst";
  const btn = document.createElement("button");
  btn.className = "obs-inst__btn";
  btn.type = "button";
  btn.title = t("instinct.button.title");
  btn.innerHTML = `${LINK_SVG}<span class="obs-inst__dot"></span><span class="nm"></span>`;
  (btn.querySelector(".nm") as HTMLElement).textContent = t("instinct.button.label");
  btn.onclick = (e) => {
    e.stopPropagation();
    void openInstinctDialog();
  };
  wrap.appendChild(btn);
  if (old) old.replaceWith(wrap);
  else host.appendChild(wrap);
}

/**
 * Put the Instinct button into a host that also carries the account button.
 * Rendered only when someone is signed in, because the number is stored
 * against an account. Cheap and idempotent: the ribbon and the Project Center
 * header rebuild their DOM freely.
 */
export function mountInstinctButton(host: HTMLElement): void {
  ensureStyle();
  const draw = () => { if (host.isConnected && sessionUser) renderButton(host); };
  draw();
  if (!sessionUser) {
    void signedInUser().then((user) => { if (user) draw(); });
  }
}

function closeDialog(): void {
  document.querySelectorAll(".obs-inst-ov").forEach((el) => el.remove());
}

/** Copy text, falling back to a selection when the clipboard API is unavailable. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

function chatDialog(): void {
  closeDialog();
  const phone = readLinkedPhone();
  const target = chatTarget();
  const ov = document.createElement("div");
  ov.className = "obs-inst-ov";
  const card = document.createElement("div");
  card.className = "obs-inst-card";

  const h = document.createElement("h3");
  h.textContent = t("instinct.dialog.title");
  card.appendChild(h);

  const who = document.createElement("p");
  who.className = "who";
  who.textContent = phone ? t("instinct.dialog.linked", { phone }) : t("instinct.dialog.notLinked");
  card.appendChild(who);

  const explain = document.createElement("p");
  explain.textContent = target.kind === "sms" ? t("instinct.dialog.smsBody") : t("instinct.dialog.appBody");
  card.appendChild(explain);

  const row = document.createElement("div");
  row.className = "row";
  if (target.kind === "sms") {
    const a = document.createElement("a");
    a.className = "lnk";
    a.href = target.href;
    a.textContent = t("instinct.dialog.openMessages");
    row.appendChild(a);
  } else {
    const num = document.createElement("span");
    num.className = "num";
    num.textContent = INSTINCT_NUMBER;
    row.appendChild(num);
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "ghost";
    copy.textContent = t("instinct.dialog.copyNumber");
    copy.onclick = () => {
      void copyText(INSTINCT_NUMBER).then((ok) => {
        copy.textContent = ok ? t("instinct.dialog.copied") : t("instinct.dialog.copyFailed");
      });
    };
    row.appendChild(copy);
    const app = document.createElement("a");
    app.className = "lnk";
    app.href = target.store;
    app.target = "_blank";
    app.rel = "noopener noreferrer";
    app.textContent = t("instinct.dialog.getApp");
    row.appendChild(app);
  }
  card.appendChild(row);

  const links = document.createElement("div");
  links.className = "row";
  if (target.kind !== "sms") {
    const ios = document.createElement("a");
    ios.className = "ghost";
    ios.href = INSTINCT_SMS_HREF;
    ios.textContent = t("instinct.dialog.iphoneLink");
    ios.title = t("instinct.dialog.iphoneHint");
    links.appendChild(ios);
  }
  const change = document.createElement("button");
  change.type = "button";
  change.className = "ghost";
  change.textContent = phone ? t("instinct.dialog.changeNumber") : t("instinct.dialog.linkNumber");
  change.onclick = () => { void linkNumberDialog(chatDialog); };
  links.appendChild(change);
  card.appendChild(links);

  const foot = document.createElement("div");
  foot.className = "foot";
  const close = document.createElement("button");
  close.type = "button";
  close.className = "ghost";
  close.textContent = t("app.close");
  close.onclick = closeDialog;
  foot.appendChild(close);
  card.appendChild(foot);

  ov.appendChild(card);
  ov.addEventListener("pointerdown", (e) => { if (e.target === ov) closeDialog(); });
  document.body.appendChild(ov);
}

/** Ask for the mobile number once, then hand back to the caller. */
async function linkNumberDialog(after: () => void): Promise<void> {
  const values = await openFormModal({
    title: t("instinct.link.title"),
    subtitle: t("instinct.link.subtitle"),
    width: 460,
    submitLabel: t("instinct.link.save"),
    fields: [{
      kind: "text",
      key: "phone",
      label: t("instinct.link.phoneLabel"),
      placeholder: "+20 100 000 0000",
      hint: t("instinct.link.phoneHint"),
      validate: (v) => (normalizePhone(String(v)) ? null : t("instinct.link.phoneInvalid")),
    }],
  });
  if (!values) return;
  const phone = normalizePhone(String(values.phone ?? ""));
  if (!phone) return;
  saveLinkedPhone(phone);
  after();
}

/** The button's action: link the number the first time, then show the chat route. */
export async function openInstinctDialog(): Promise<void> {
  ensureStyle();
  if (!readLinkedPhone()) {
    await linkNumberDialog(chatDialog);
    return;
  }
  chatDialog();
}
