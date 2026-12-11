/**
 * The app shell sits behind the landing screen.
 *
 * While the Project Center is open it covers the whole viewport, so the
 * ribbon, the status bar and everything else in `#app` cannot be seen. They
 * were still reachable all the same: a keyboard user could tab into a control
 * that is not on screen, and a screen reader or an automation tool that walks
 * the accessibility tree found two language buttons, the first of them the
 * invisible one. Clicking that one did nothing, because the overlay swallowed
 * the click — which is exactly how a QA pass reported that the globe menu did
 * not switch the language.
 *
 * `inert` is the right tool: it removes the subtree from hit-testing, from
 * sequential focus and from the accessibility tree in one attribute, and it
 * needs no per-control bookkeeping as the shell is rebuilt.
 *
 * The boot-failure screen used to be mounted inside `#app`; it now mounts on
 * `body` (see core/errors.ts) so a failure stays readable and clickable while
 * the shell is inert.
 */

const SHELL_ID = "app";

/** Make the shell behind the landing screen unreachable, or give it back. */
export function setShellInert(on: boolean): void {
  const app = document.getElementById(SHELL_ID);
  if (!app) return;
  if (on) {
    // Focus cannot stay inside a subtree that is about to be hidden from
    // assistive technology: browsers refuse the aria-hidden in that case and
    // the control would keep keyboard focus while invisible.
    const active = document.activeElement as HTMLElement | null;
    if (active && app.contains(active) && typeof active.blur === "function") active.blur();
    app.setAttribute("inert", "");
    app.setAttribute("aria-hidden", "true");
    return;
  }
  app.removeAttribute("inert");
  app.removeAttribute("aria-hidden");
}

/** True while the shell is inert — used by specs and by the shell itself. */
export function isShellInert(): boolean {
  return !!document.getElementById(SHELL_ID)?.hasAttribute("inert");
}
