/**
 * Desktop-app behaviour: installable, offline, opens .obsproj / .ifc / .frag files from the OS.
 * The service worker is only registered in production builds so the dev server keeps hot reload.
 */
import { notify } from "./notify";
import { anyUnsavedWork } from "./dirty-registry";

let installEvent: any = null;
const listeners = new Set<() => void>();

export function canInstallApp(): boolean { return !!installEvent; }
export function isRunningAsApp(): boolean {
  try {
    return window.matchMedia("(display-mode: standalone)").matches ||
      window.matchMedia("(display-mode: window-controls-overlay)").matches ||
      (navigator as any).standalone === true;
  } catch { return false; }
}
export function onInstallStateChange(cb: () => void): () => void { listeners.add(cb); return () => listeners.delete(cb); }

/** Show the browser's install prompt. Returns true when the user accepted. */
export async function installApp(): Promise<boolean> {
  if (isRunningAsApp()) { notify("info", "Already running as an installed app"); return false; }
  if (!installEvent) {
    notify("info", "Use your browser's menu: Install Open BIM Studio (Chrome / Edge: the install icon in the address bar).");
    return false;
  }
  installEvent.prompt();
  const choice = await installEvent.userChoice.catch(() => null);
  installEvent = null;
  listeners.forEach((f) => f());
  return choice?.outcome === "accepted";
}

async function openLaunchedFiles(handles: any[]): Promise<void> {
  for (const h of handles) {
    try {
      const file: File = await h.getFile();
      const name = file.name.toLowerCase();
      if (name.endsWith(".obsproj")) {
        const m = await import("../modules/projects/project-file-io");
        await m.importProjectFile(file, h);
      } else if (name.endsWith(".ifc")) {
        (await import("../features/importer")).loadIfcFiles([file]);
      } else if (name.endsWith(".frag")) {
        await (await import("../features/importer")).loadFragFiles([file]);
      } else {
        notify("info", `Don't know how to open ${file.name}`);
      }
    } catch (e) {
      console.warn("[pwa] could not open launched file", e);
      notify("error", "Could not open that file");
    }
  }
}

/** One-line prompt with a Reload button, shown instead of reloading when there are unsaved changes. */
function showStaleBuildPrompt(): void {
  if (document.getElementById("obs-stale-build-prompt")) return;
  const bar = document.createElement("div");
  bar.id = "obs-stale-build-prompt";
  bar.setAttribute("role", "alert");
  bar.style.cssText =
    "position:fixed;left:50%;bottom:48px;transform:translateX(-50%);z-index:100000;display:flex;gap:10px;" +
    "align-items:center;padding:8px 12px;border-radius:8px;background:#1c1e28;color:#e8eaf0;" +
    "border:1px solid #2a2e3a;font:12px system-ui,sans-serif;box-shadow:0 8px 28px rgba(0,0,0,.5)";
  const msg = document.createElement("span");
  msg.textContent = "The app was updated and part of it did not load. You have unsaved changes, so it has not reloaded. Save first, then reload.";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = "Reload now";
  btn.setAttribute("data-stale-reload", "");
  btn.style.cssText = "padding:4px 10px;border-radius:5px;border:1px solid #0284c7;background:#0369a1;color:#fff;cursor:pointer;font-size:11px";
  btn.onclick = () => window.location.reload();
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "Not now";
  close.style.cssText = "padding:4px 10px;border-radius:5px;border:1px solid #2a2e3a;background:transparent;color:#9ca3af;cursor:pointer;font-size:11px";
  close.onclick = () => bar.remove();
  bar.append(msg, btn, close);
  document.body.appendChild(bar);
}

/**
 * A new service worker installed, so this page is running the previous build.
 * A bare "reload the app" toast ignored unsaved work and offered no button, so
 * the same rule as the stale-build path applies here: with work to lose, say
 * so and let the button save it first.
 */
function promptForNewVersion(): void {
  if (document.getElementById("obs-update-ready-prompt")) return;
  const dirty = anyUnsavedWork();
  const bar = document.createElement("div");
  bar.id = "obs-update-ready-prompt";
  bar.setAttribute("role", "status");
  bar.style.cssText =
    "position:fixed;left:50%;bottom:48px;transform:translateX(-50%);z-index:100000;display:flex;gap:10px;" +
    "align-items:center;padding:8px 12px;border-radius:8px;background:#1c1e28;color:#e8eaf0;" +
    "border:1px solid #2a2e3a;font:12px system-ui,sans-serif;box-shadow:0 8px 28px rgba(0,0,0,.5)";
  const msg = document.createElement("span");
  msg.textContent = dirty
    ? "A new version is ready. You have unsaved changes, so save them before reloading."
    : "A new version is ready. Reload the app to use it.";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.setAttribute("data-update-reload", "");
  btn.textContent = dirty ? "Save and reload" : "Reload now";
  btn.style.cssText = "padding:4px 10px;border-radius:5px;border:1px solid #0284c7;background:#0369a1;color:#fff;cursor:pointer;font-size:11px";
  btn.onclick = async () => {
    btn.disabled = true;
    // Re-check at click time: work saved since the bar appeared needs no save.
    if (anyUnsavedWork()) {
      btn.textContent = "Saving...";
      try {
        const projects = await import("../modules/projects/projects");
        await projects.saveProject(true);
      } catch (e) { console.warn("[pwa] save before reload failed", e); }
      if (anyUnsavedWork()) {
        // Never reload over work the save did not clear.
        btn.disabled = false;
        btn.textContent = "Try save again";
        msg.textContent = "The save did not finish, so the app has not reloaded. Save your work, then reload.";
        return;
      }
    }
    window.location.reload();
  };
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "Not now";
  close.setAttribute("data-update-later", "");
  close.style.cssText = "padding:4px 10px;border-radius:5px;border:1px solid #2a2e3a;background:transparent;color:#9ca3af;cursor:pointer;font-size:11px";
  close.onclick = () => bar.remove();
  bar.append(msg, btn, close);
  document.body.appendChild(bar);
}

/** One reload per tab session when a page asks for a script that the server no longer has (an old page after a new deploy). */
function reloadOnceForStaleBuild(): boolean {
  // Never reload over unsaved work: say so in one line and let the person choose.
  if (anyUnsavedWork()) {
    showStaleBuildPrompt();
    return true;
  }
  try {
    const k = "obs-stale-build-reload";
    if (sessionStorage.getItem(k)) return false;
    sessionStorage.setItem(k, String(Date.now()));
  } catch { return false; }
  const go = () => window.location.reload();
  try {
    navigator.serviceWorker?.getRegistration().then((r) => (r ? r.update() : undefined)).catch(() => { /* offline */ }).finally(go);
  } catch { go(); }
  return true;
}

/** Exported so a boot step whose lazy chunk did not load can use the same one-shot recovery. */
export function recoverStaleBuildOnce(): boolean {
  return reloadOnceForStaleBuild();
}

export function setupPwa(): void {
  // A lazy script that fails to load because the build changed under an open tab: refresh once
  // to get the new page. If that already happened this session, say so instead of looping.
  window.addEventListener("vite:preloadError", (e) => {
    e.preventDefault();
    if (!reloadOnceForStaleBuild()) notify("error", "A part of the app could not be loaded. Reload the page; if it keeps failing, the app was updated while this page was open.");
  });
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    installEvent = e;
    listeners.forEach((f) => f());
  });
  window.addEventListener("appinstalled", () => {
    installEvent = null;
    notify("info", "Installed. Open BIM Studio now runs like a desktop app and works offline.");
    listeners.forEach((f) => f());
  });

  // files double-clicked in the OS file manager
  const lq = (window as any).launchQueue;
  if (lq?.setConsumer) lq.setConsumer((params: any) => { if (params?.files?.length) void openLaunchedFiles(params.files); });

  // keep project data safe from automatic browser cleanup
  try { void navigator.storage?.persist?.(); } catch { /* */ }

  if (!("serviceWorker" in navigator) || !(import.meta as any).env?.PROD) return;
  // A published page is a static snapshot hosted anywhere: it carries no
  // sw.js and must not register the app's service worker (which would
  // 404 and spam the console on every load).
  if ((window as any).__OBS_PUBLISHED__) return;
  // The boot steps run long after window load on a cold start, so a bare
  // load listener misses its event and the worker never registers (proven
  // 2026-11-21: no registration 20 s after load in the production preview).
  // Register immediately when the document is already complete.
  const register = () => {
    // updateViaCache:"none" — /sw.js must never be resolved from the browser HTTP
    // cache, otherwise a new deploy can ship while the old worker keeps serving
    // stale (mismatched) assets like the web-ifc WASM.
    navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).then((reg) => {
      reg.addEventListener("updatefound", () => {
        const w = reg.installing;
        w?.addEventListener("statechange", () => {
          if (w.state === "installed" && navigator.serviceWorker.controller) {
            promptForNewVersion();
          }
        });
      });
      // The browser's automatic update check on navigation is throttled (up
      // to 24 h between checks), so a redeploy can sit unnoticed for a day
      // in an installed PWA — proven 2026-11-21: a rebuilt sw.js was served
      // for minutes with no automatic install, while an explicit update()
      // installed it at once. Check on every return to the tab, and once at
      // boot so the next visit after a deploy picks it up immediately.
      const checkForUpdate = () => { reg.update().catch(() => { /* offline: keep the current worker */ }); };
      checkForUpdate();
      document.addEventListener("visibilitychange", () => { if (!document.hidden) checkForUpdate(); });
      window.addEventListener("focus", checkForUpdate);
    }).catch((e) => console.warn("[pwa] service worker not registered", e));
  };
  // Defer registration a few seconds past load: the worker's install kicks
  // off a background precache of every built asset (~80 MB), which otherwise
  // competes with the cold boot for bandwidth (live-site remark: slow first
  // load). Offline support still kicks in on the same visit, just later.
  const scheduleRegister = () => setTimeout(register, 3000);
  if (document.readyState === "complete") scheduleRegister();
  else window.addEventListener("load", scheduleRegister);
}
