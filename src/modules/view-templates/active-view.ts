/**
 * The view the user is looking at, for dialogs that act on "this view".
 *
 * Visibility/Graphics edits a view's local overrides, so it has to know which
 * view that is. The app context carries a view only when the Views panel has
 * one open; the live plan canvas is a different surface with its own view id
 * (the plan view of the level on screen). Without this handshake the dialog
 * fell back to a literal "default" view, so a rule the user added in the dialog
 * was saved to a view no renderer draws.
 *
 * The canvas publishes its id on every render; the dialog reads it before the
 * context, so the two surfaces agree on which view a dialog change lands in.
 */
let activeViewId: string | null = null;

export function setActiveViewIdForDialogs(id: string | null | undefined): void {
  activeViewId = id ? String(id) : null;
}

export function getActiveViewIdForDialogs(): string | null {
  return activeViewId;
}
