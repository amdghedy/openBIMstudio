/**
 * App Loader — blocking progress overlay for long operations.
 *
 * Usage:
 *   appLoader.begin("Opening project…");
 *   appLoader.set("Loading models", 0.4);
 *   appLoader.set("Rebuilding", 0.8);
 *   appLoader.finish();
 *
 * While active, the overlay:
 *   • Covers the entire app with a dim + blurred backdrop
 *   • Shows a spinner + progress bar + status line
 *   • Captures pointer events on the capture phase so no underlying button
 *     can be clicked (prevents duplicate operations and hangs)
 *   • Cancels wheel/scroll outside the overlay
 *
 * The overlay is fully self-contained; nothing else in the app has to change.
 */
import { ctx } from "../core/context";
import { register, type AppLoaderService } from "../core/services";

class AppLoader {
  private overlay: HTMLDivElement | null = null;
  private messageEl: HTMLDivElement | null = null;
  private statusEl: HTMLDivElement | null = null;
  private progressEl: HTMLDivElement | null = null;
  private spinner: HTMLDivElement | null = null;
  private cancelBtn: HTMLButtonElement | null = null;
  private percentEl: HTMLDivElement | null = null;
  private cancelCb: (() => void) | null = null;
  /**
   * Nested runs, outermost first. The import queue opens one long run
   * ("Linking IFC · N file(s)…") and the per-file prepare opens a short one
   * inside it ("Preparing IFC…"). Without a stack the inner finish() closed
   * the queue's overlay about 1 ms into the import — measured live on the
   * deployed build: begin(Preparing) → begin(Linking, cancellable) →
   * finish() with displayBefore "flex" — so the overlay never reached the
   * screen and its Cancel button was unreachable.
   */
  private stack: { message: string; cancellable: boolean; onCancel?: () => void }[] = [];
  private active = false;
  private lockedRoots: HTMLElement[] = [];

  private ensure(): void {
    if (this.overlay) return;

    const ov = document.createElement("div");
    ov.id = "obs-app-loader";
    ov.style.cssText =
      "position:fixed;inset:0;z-index:99998;display:none;" +
      "align-items:center;justify-content:center;background:rgba(8,9,12,.72);" +
      "backdrop-filter:blur(6px);cursor:progress;user-select:none;" +
      // begin() locks the shell with pointer-events:none on <body>, which this
      // overlay is a child of, so without this line the overlay and its Cancel
      // button inherit pointer-events:none and no click can reach them
      // (measured: document.elementFromPoint at the button centre returned the
      // document root, and a real mouse click did nothing while the button
      // looked perfectly normal on screen).
      "pointer-events:auto;";

    const card = document.createElement("div");
    card.style.cssText =
      "width:min(440px,90vw);background:var(--bg-floating,#1c1e28);" +
      "border:1px solid var(--border-default,#2a2e3a);border-radius:12px;" +
      "padding:22px;box-shadow:0 24px 64px rgba(0,0,0,.65);" +
      "display:flex;flex-direction:column;gap:14px;align-items:center;" +
      "font:13px system-ui,sans-serif;color:var(--text-primary,#e8eaf0)";

    const spinner = document.createElement("div");
    spinner.style.cssText =
      "width:36px;height:36px;border-radius:50%;" +
      "border:3px solid rgba(56,189,248,.2);border-top-color:#38bdf8;" +
      "animation:obs-spin 0.9s linear infinite";
    const styleEl = document.createElement("style");
    styleEl.textContent =
      "@keyframes obs-spin { to { transform: rotate(360deg); } }";
    document.head.appendChild(styleEl);

    const message = document.createElement("div");
    message.style.cssText =
      "font-weight:700;font-size:14px;text-align:center";

    const progress = document.createElement("div");
    progress.style.cssText =
      "width:100%;height:6px;background:rgba(255,255,255,.06);border-radius:3px;" +
      "overflow:hidden";
    const bar = document.createElement("div");
    bar.style.cssText =
      "height:100%;width:0%;background:linear-gradient(90deg,#38bdf8,#818cf8);" +
      "transition:width .18s ease-out";
    progress.appendChild(bar);

    const status = document.createElement("div");
    status.style.cssText =
      "font-size:11.5px;opacity:.7;text-align:center;min-height:16px;line-height:1.5";

    const cancel = document.createElement("button");
    cancel.textContent = "Cancel";
    cancel.style.cssText =
      "display:none;padding:6px 14px;background:transparent;color:#fca5a5;" +
      "border:1px solid rgba(239,68,68,.6);border-radius:6px;cursor:pointer;" +
      "font:600 11.5px system-ui;margin-top:4px";

    const percent = document.createElement("div");
    percent.id = "obs-app-loader-pct";
    percent.style.cssText =
      "font:700 22px var(--font-mono,ui-monospace,monospace);color:#38bdf8;letter-spacing:.04em";
    percent.textContent = "0%";

    card.append(spinner, message, percent, progress, status, cancel);
    ov.appendChild(card);
    document.body.appendChild(ov);

    // ── Block underlying interaction while the overlay is visible ──
    const blockEvent = (e: Event) => {
      if (!this.active) return;
      const target = e.target as Node | null;
      if (target && this.overlay && this.overlay.contains(target)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    // Capture-phase listeners on the whole window.
    window.addEventListener("pointerdown", blockEvent, true);
    window.addEventListener("mousedown", blockEvent, true);
    window.addEventListener("click", blockEvent, true);
    window.addEventListener("touchstart", blockEvent, true);
    window.addEventListener("wheel", blockEvent, { capture: true, passive: false });
    window.addEventListener("contextmenu", blockEvent, true);
    window.addEventListener("keydown", (e) => {
      if (!this.active) return;
      // Allow Escape to trigger cancel.
      if (e.key === "Escape" && this.cancelCb) {
        e.preventDefault();
        try { this.cancelCb(); } catch { /* */ }
        return;
      }
      // Swallow everything else so hotkeys don't fire mid-load.
      e.preventDefault();
      e.stopImmediatePropagation();
    }, true);

    this.overlay = ov;
    this.messageEl = message;
    this.statusEl = status;
    this.progressEl = bar;
    this.percentEl = percent;
    this.spinner = spinner;
    this.cancelBtn = cancel;
    cancel.onclick = () => { try { this.cancelCb?.(); } catch { /* */ } };
  }

  begin(message: string, opts: { cancellable?: boolean; onCancel?: () => void } = {}): void {
    this.ensure();
    if (!this.overlay) return;
    this.stack.push({ message, cancellable: !!opts.cancellable, onCancel: opts.onCancel });
    this.active = true;
    // Only the outermost begin resets progress: a nested begin (the per-file
    // "Preparing IFC…") must not wipe the queue's progress and status.
    if (this.stack.length === 1) {
      if (this.statusEl) this.statusEl.textContent = "Starting…";
      if (this.progressEl) this.progressEl.style.width = "0%";
      if (this.percentEl) this.percentEl.textContent = "0%";
    }
    this.applyStack();
    this.overlay.style.display = "flex";
    this.overlay.setAttribute("aria-busy", "true");
    this.overlay.setAttribute("aria-live", "polite");

    // Freeze the whole shell: no ribbon / panel / viewport clicks until finish().
    // Nested begin() (e.g. "Preparing IFC" then the link queue) must KEEP the
    // elements the first call locked: they are already pointer-events:none, so
    // this call skips them, and resetting the list would orphan them forever
    // (UI frozen after finish()).
    try {
      for (const el of [
        document.body,
        ctx.rightHost as HTMLElement | undefined,
        document.querySelector(".obs-ribbon") as HTMLElement | null,
        document.getElementById("viewport"),
      ]) {
        if (!el || el === this.overlay) continue;
        if (el.style.pointerEvents === "none") continue;
        el.style.pointerEvents = "none";
        this.lockedRoots.push(el);
      }
    } catch { /* */ }
    try { document.documentElement.style.cursor = "progress"; } catch { /* */ }
  }

  set(status: string, progress?: number): void {
    if (!this.active) return;
    if (this.statusEl) this.statusEl.textContent = status;
    if (typeof progress === "number") {
      const pct = Math.max(0, Math.min(100, Math.round(progress * 100)));
      if (this.progressEl) this.progressEl.style.width = `${pct}%`;
      if (this.percentEl) this.percentEl.textContent = `${pct}%`;
    }
  }

  /**
   * Show the innermost message, and keep Cancel available while ANY active
   * begin() asked for it. A nested non-cancellable begin must not hide the
   * outer Cancel: that button is the only escape from a wedged conversion.
   */
  private applyStack(): void {
    const top = this.stack[this.stack.length - 1];
    if (top && this.messageEl) this.messageEl.textContent = top.message;
    const cancellable = [...this.stack].reverse().find((e) => e.cancellable) ?? null;
    this.cancelCb = cancellable ? (cancellable.onCancel ?? null) : null;
    if (this.cancelBtn) this.cancelBtn.style.display = cancellable ? "inline-block" : "none";
  }

  finish(): void {
    if (!this.overlay) return;
    // A nested run ending restores the outer run instead of closing the
    // overlay: only the outermost finish() hides it and unlocks the shell.
    if (this.stack.length > 1) {
      this.stack.pop();
      this.applyStack();
      return;
    }
    this.stack.pop();
    this.active = false;
    this.cancelCb = null;
    if (this.cancelBtn) this.cancelBtn.style.display = "none";
    this.overlay.style.display = "none";
    this.overlay.removeAttribute("aria-busy");
    for (const el of this.lockedRoots) {
      try { el.style.pointerEvents = ""; } catch { /* */ }
    }
    this.lockedRoots = [];
    try { (ctx.rightHost as HTMLElement).style.pointerEvents = ""; } catch { /* */ }
    try { document.documentElement.style.cursor = ""; } catch { /* */ }
  }

  isActive(): boolean {
    return this.active;
  }
}

export const appLoader = new AppLoader();

export function setupAppLoader(): void {
  // Pre-warm the DOM so the first show is instant.
  (appLoader as any).ensure?.();
  const svc: AppLoaderService = {
    begin: (msg, opts) => appLoader.begin(msg, opts),
    set: (s, p) => appLoader.set(s, p),
    finish: () => appLoader.finish(),
    isActive: () => appLoader.isActive(),
  };
  ctx.features.appLoader = svc;
  register("appLoader", svc);
  console.log("[app-loader] ready");
}