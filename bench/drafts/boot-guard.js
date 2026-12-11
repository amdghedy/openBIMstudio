/*
 * Boot guard — a required chunk that did not arrive must never leave a blank page.
 *
 * Loaded as a classic same-origin script from index.html BEFORE the module
 * entry, so it runs even when the entry chunk itself fails to fetch (a stale
 * cache after a deploy, a 404, a dropped connection). It owns exactly one
 * surface: the plain sentence plus a Retry button, with no stack trace.
 *
 * The entry chunk signals it started by setting window.__OBS_BOOT_STARTED__;
 * the watchdog only fires when that signal never arrives, so a slow boot (the
 * deployed app takes ~30 s on a cold cache) can never be mistaken for a failed
 * one. main.ts calls __OBS_BOOT_GUARD__.fail() for a boot step whose lazy
 * chunk did not load, and __OBS_BOOT_GUARD__.clear() once boot finishes.
 */
(function () {
  var MESSAGE =
    "A part of the app could not be loaded. Reload the page; if it keeps failing, the app was updated while this page was open.";
  var PATTERNS = [
    /Failed to fetch dynamically imported module/i,
    /error loading dynamically imported module/i,
    /Importing a module script failed/i,
    /Cannot read propert(?:y|ies) of (?:undefined|null) \(reading '(?:setup|init|register|install|open|mount)[A-Za-z0-9_]*'\)/,
  ];
  var shown = false;
  var shownByWatchdog = false;
  var booted = false;
  var WATCHDOG_MS = 15000;

  function matches(message) {
    if (!message) return false;
    for (var i = 0; i < PATTERNS.length; i++) if (PATTERNS[i].test(message)) return true;
    return false;
  }

  function card() {
    return document.getElementById("obs-boot-failure");
  }

  function show(byWatchdog) {
    if (shown || booted) return;
    shown = true;
    shownByWatchdog = !!byWatchdog;
    var host = document.getElementById("app") || document.body;
    var wrap = document.createElement("div");
    wrap.id = "obs-boot-failure";
    wrap.setAttribute("role", "alert");
    wrap.style.cssText =
      "position:fixed;inset:0;display:flex;align-items:center;justify-content:center;" +
      "background:#0e1017;color:#e6e9f0;font:14px/1.6 system-ui,sans-serif;padding:24px;z-index:2147483000";
    var box = document.createElement("div");
    box.style.cssText = "max-width:520px;background:#161a24;border:1px solid #2a3040;border-radius:12px;padding:20px 22px";
    var title = document.createElement("h1");
    title.textContent = "Open BIM Studio could not start";
    title.style.cssText = "margin:0 0 10px;font-size:16px;font-weight:600";
    var body = document.createElement("p");
    body.id = "obs-boot-failure-message";
    body.textContent = MESSAGE;
    body.style.cssText = "margin:0 0 16px";
    var retry = document.createElement("button");
    retry.id = "obs-boot-failure-retry";
    retry.type = "button";
    retry.textContent = "Retry";
    retry.style.cssText =
      "background:#2563eb;color:#fff;border:0;border-radius:8px;padding:8px 16px;cursor:pointer;font:inherit";
    retry.onclick = function () {
      // A stale cached chunk is the usual cause: reload past it once.
      try {
        var url = new URL(location.href);
        url.searchParams.set("obs-reload", String(Date.now()));
        location.replace(url.toString());
        return;
      } catch (e) {
        location.reload();
      }
    };
    box.appendChild(title);
    box.appendChild(body);
    box.appendChild(retry);
    wrap.appendChild(box);
    host.appendChild(wrap);
    if (typeof window.reportError === "function") {
      try {
        window.reportError(new Error("boot-guard: " + (byWatchdog ? "entry chunk never started" : "module load failed")));
      } catch (e) {}
    }
  }

  window.__OBS_BOOT_GUARD__ = {
    fail: function () {
      show(false);
    },
    clear: function () {
      booted = true;
      var el = card();
      if (el && shownByWatchdog) el.remove();
    },
    isShown: function () {
      return !!card();
    },
    message: MESSAGE,
  };

  // 1. The entry chunk itself, or any chunk it statically imports, failed to
  //    fetch: the browser fires an error event on the script element.
  window.addEventListener(
    "error",
    function (event) {
      var target = event && event.target;
      if (target && target.tagName === "SCRIPT") show(false);
      else if (matches(event && event.message)) show(false);
    },
    true,
  );
  window.addEventListener("unhandledrejection", function (event) {
    var reason = event && event.reason;
    var message = reason && (reason.message || String(reason));
    if (matches(message)) show(false);
  });

  // 2. The entry chunk never executed at all (blocked, 404 with no error
  //    event, or a CSP refusal): nothing else would ever tell the user.
  window.setTimeout(function () {
    if (!window.__OBS_BOOT_STARTED__ && !booted) show(true);
  }, WATCHDOG_MS);
})();
