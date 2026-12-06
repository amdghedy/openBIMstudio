/**
 * "Bringing your session back" notice.
 *
 * A reload into a session with no project open restores its work from the
 * session mirrors (geometry, levels, grids, plan dimensions and annotations).
 * That restore lands a few seconds into the boot chain, and until it does the
 * viewport is empty — which reads as "my work is gone", not as "wait".
 *
 * This notice says what is happening, in plain words, and only ever appears
 * when there is something to restore: `hasSessionMirror()` decides that, so a
 * first visit and a session with nothing in it show nothing at all. No spinner:
 * a silent animation is what the user was looking at before.
 */
const NOTICE_ID = "obs-session-restore-notice";

/** Show the notice. Idempotent; a second call does nothing. */
export function showSessionRestoreNotice(text = "Bringing your session back…"): void {
  try {
    if (typeof document === "undefined" || !document.body) return;
    if (document.getElementById(NOTICE_ID)) return;
    const el = document.createElement("div");
    el.id = NOTICE_ID;
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    el.textContent = text;
    el.style.cssText = [
      "position:fixed",
      "left:50%",
      "top:14px",
      "transform:translateX(-50%)",
      "z-index:2147483000",
      "max-width:min(90vw,460px)",
      "padding:8px 14px",
      "border-radius:999px",
      "background:rgba(17,24,39,0.92)",
      "color:#f9fafb",
      "font:500 13px/1.35 system-ui,-apple-system,Segoe UI,Roboto,sans-serif",
      "box-shadow:0 6px 20px rgba(0,0,0,0.28)",
      "pointer-events:none",
      "text-align:center",
    ].join(";");
    document.body.appendChild(el);
  } catch {
    /* the notice is a nicety; boot must never depend on it */
  }
}

/** Remove the notice. Safe to call when it was never shown. */
export function hideSessionRestoreNotice(): void {
  try {
    document.getElementById(NOTICE_ID)?.remove();
  } catch {
    /* */
  }
}

/** Test hook: is the notice on screen right now? */
export function sessionRestoreNoticeShown(): boolean {
  try {
    return !!document.getElementById(NOTICE_ID);
  } catch {
    return false;
  }
}
