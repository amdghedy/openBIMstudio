/**
 * What the user can do when a project fails its stored checksum.
 *
 * `openProject` used to answer that with a `uiAlert`: the project is damaged,
 * your data was not deleted, go and find File -> Menu -> Recovery checkpoints. True, and
 * useless in the moment — the one thing the user needs is the way back, offered
 * where the refusal happens, with the damaged record left exactly as it is.
 *
 * The offer is built from what actually exists:
 *   - a verified checkpoint, listed newest first by the project store, which is
 *     the last known-good state. It is the primary action when present and is
 *     absent, not disabled, when there is none: a dead button teaches the user
 *     the feature is broken.
 *   - exporting the damaged record as a file, always available, so nothing he
 *     may want to keep is trapped in the browser.
 *   - a read-only quarantine open, last, behind a clear warning that anything
 *     on screen may be wrong. The damaged record is never written: Save As is
 *     the only way forward from it.
 */
import { t } from "../core/i18n";
import { fmtDateTime } from "../core/region";
import { fillLabel, offeredIntegrityRecoveryActions, type IntegrityRecoveryAction } from "./project-integrity-actions";

export type { IntegrityRecoveryAction };

export interface IntegrityRecoveryOffer {
  projectName: string;
  /** Newest checkpoint that validated, or null when the project has none. */
  checkpoint: { at: number; elementCount: number } | null;
}

const CARD_CSS = `
  min-width: 420px; max-width: 620px; background: #ffffff; color: #111827;
  border-radius: 10px; box-shadow: 0 18px 48px rgba(0,0,0,.35);
  padding: 20px 22px 16px; font: 13px/1.55 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
`;
const BTN_CSS = `
  display: block; width: 100%; text-align: start; margin: 0 0 8px; padding: 10px 12px;
  border: 1px solid #d1d5db; border-radius: 8px; background: #f9fafb; color: #111827;
  font: inherit; cursor: pointer;
`;
const PRIMARY_CSS = `${BTN_CSS} border-color: #1d4ed8; background: #1d4ed8; color: #ffffff; font-weight: 600;`;
const QUIET_CSS = `${BTN_CSS} border-color: transparent; background: transparent; color: #4b5563; text-align: end;`;

function formatWhen(at: number): string {
  // The app's own date formatter: a browser-locale toLocaleString in UI code is
  // what test:region-format exists to catch.
  try {
    return fmtDateTime(at);
  } catch {
    return new Date(at).toISOString();
  }
}

/**
 * Show the offer and resolve to what the user chose. Never rejects: a dialog
 * that fails to render resolves "dismiss", so the caller's refusal path always
 * completes and never leaves the click doing nothing.
 */
export function showIntegrityRecoveryOffer(offer: IntegrityRecoveryOffer): Promise<IntegrityRecoveryAction> {
  return new Promise((resolve) => {
    try {
      const rtl = document.documentElement.dir === "rtl";
      const overlay = document.createElement("div");
      overlay.className = "obs-integrity-offer-overlay";
      overlay.setAttribute("role", "dialog");
      overlay.setAttribute("aria-modal", "true");
      overlay.style.cssText = `
        position: fixed; inset: 0; z-index: 100001; background: rgba(0,0,0,.55);
        backdrop-filter: blur(2px); display: flex; align-items: center; justify-content: center;
        direction: ${rtl ? "rtl" : "ltr"};
      `;

      const card = document.createElement("div");
      card.className = "obs-integrity-offer";
      card.style.cssText = CARD_CSS;

      const para = (text: string, css = "") => {
        const p = document.createElement("p");
        p.textContent = text;
        p.style.cssText = `margin: 0 0 10px;${css}`;
        card.appendChild(p);
      };

      const heading = document.createElement("div");
      heading.textContent = offer.projectName;
      heading.style.cssText = "font-weight: 700; font-size: 15px; margin: 0 0 10px;";
      card.appendChild(heading);

      para(t("The saved file no longer matches the checksum recorded when it was saved, so part of it may be damaged."));
      para(t("Nothing was deleted. Your project is still stored exactly as it is."), " font-weight: 600;");
      para(t("What you can do:"), " margin-top: 14px; font-weight: 600;");

      const done = (action: IntegrityRecoveryAction) => {
        overlay.remove();
        document.removeEventListener("keydown", onKey);
        resolve(action);
      };

      const button = (label: string, css: string, action: IntegrityRecoveryAction) => {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = label;
        b.style.cssText = css;
        b.addEventListener("click", () => done(action));
        card.appendChild(b);
        return b;
      };

      // The offered set is decided by the pure helper, not by the markup, so the
      // "absent, not greyed" rule has a test that does not need a browser.
      const offered = offeredIntegrityRecoveryActions(offer.checkpoint);
      if (offered.includes("restore") && offer.checkpoint) {
        const when = formatWhen(offer.checkpoint.at);
        const count = offer.checkpoint.elementCount;
        button(
          fillLabel(
            t("Open the newest verified checkpoint (saved {when}, {count} elements) - the damaged record stays untouched.", { when, count }),
            { when, count },
          ),
          PRIMARY_CSS, "restore",
        );
      }
      button(
        t("Export the damaged record as a file, so you can keep it or send it."),
        offer.checkpoint ? BTN_CSS : PRIMARY_CSS, "export",
      );

      button(
        t("Open it read-only after a clear warning - anything you see may be wrong - and use Save As to make a new copy."),
        BTN_CSS, "quarantine",
      );

      const foot = document.createElement("p");
      foot.textContent = t("Fastest way back: open a .obsproj backup through File then Open File.");
      foot.style.cssText = "margin: 12px 0 6px; color: #4b5563;";
      card.appendChild(foot);

      button(t("Not now"), QUIET_CSS, "dismiss");

      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") done("dismiss");
      };
      document.addEventListener("keydown", onKey);
      overlay.appendChild(card);
      document.body.appendChild(overlay);
      (card.querySelector("button") as HTMLButtonElement | null)?.focus();
    } catch (error) {
      console.error("[projects] integrity offer failed to render", error);
      resolve("dismiss");
    }
  });
}

/**
 * A persistent read-only marker for a quarantined project.
 *
 * The dialog warns once, and then it is gone: the title bar went on saying
 * "SAVED" for a project that cannot be saved, which leaves the user to find out
 * at the moment they lose work. This bar stays for as long as the project is
 * open read-only and says the same thing the dialog did.
 *
 * The bar reserves its own height at the top of the shell. It used to be laid
 * over the ribbon, and because the tab row starts at the same top edge it
 * covered the File tab: the bar said "File -> Save As keeps a copy" and then
 * swallowed the click on File, so the one way out of a read-only project was
 * unreachable from the bar that announced it. `#app` is a column flex, so its
 * own top padding moves the ribbon, the model row and the status bar down
 * together and the flex row absorbs the difference.
 */
const BANNER_ID = "obs-readonly-banner";

/** Keep the shell clear of the bar: its height as `#app`'s top padding, or none. */
function syncBannerSpace(): void {
  const app = document.getElementById("app");
  if (!app) return;
  const bar = document.getElementById(BANNER_ID);
  app.style.paddingTop = bar ? `${Math.ceil(bar.getBoundingClientRect().height)}px` : "";
}

/** The bar's height depends on its wrapped text, so re-measure when the width changes. */
const syncBannerSpaceOnResize = () => syncBannerSpace();
let bannerResizeBound = false;

export function setReadOnlyBanner(active: boolean, projectName?: string): void {
  try {
    const existing = document.getElementById(BANNER_ID);
    if (!active) {
      existing?.remove();
      syncBannerSpace();
      if (bannerResizeBound) {
        window.removeEventListener("resize", syncBannerSpaceOnResize);
        bannerResizeBound = false;
      }
      return;
    }
    const bar = existing ?? document.createElement("div");
    bar.id = BANNER_ID;
    bar.setAttribute("role", "status");
    bar.style.cssText = `
      position: fixed; top: 0; inset-inline: 0; z-index: 100002;
      padding: 6px 12px; text-align: center;
      background: #b45309; color: #ffffff;
      font: 600 12px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    `;
    // t() hands back the source sentence with its placeholders intact, so the
    // name is filled here rather than trusted to the catalogue.
    bar.textContent = fillLabel(
      t("Read-only: {project} failed its checksum, so anything you see may be wrong. File → Save As… keeps a copy — the damaged record is not modified."),
      { project: projectName || t("this project") },
    );
    if (!existing) document.body.appendChild(bar);
    syncBannerSpace();
    if (!bannerResizeBound) {
      window.addEventListener("resize", syncBannerSpaceOnResize);
      bannerResizeBound = true;
    }
  } catch {
    /* a missing banner must never block opening */
  }
}
