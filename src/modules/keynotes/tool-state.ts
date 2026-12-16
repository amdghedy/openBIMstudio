/**
 * The keynote the plan's keynote tool will attach on the next click.
 *
 * The panel picks a keynote; the tool attaches it. They are separate surfaces
 * (a floating panel and the plan canvas), so the selection lives here rather
 * than inside either one — the same shape the dimension and tag tools use for
 * their own defaults.
 */

let toolKeynoteCode: string | null = null;

export function setToolKeynote(code: string | null | undefined): void {
  toolKeynoteCode = code ? String(code) : null;
}

export function getToolKeynote(): string | null {
  return toolKeynoteCode;
}
