/**
 * File names for the text a panel exports.
 *
 * Several panels hand out a block of text a person attaches to an email or a
 * transmittal cover. The file should say which project and which day it
 * describes without anyone retyping that, and the name has to be safe on
 * Windows, macOS and a phone, so it is slugged to [a-z0-9-].
 */

/** `<project-slug>-<kind>-<yyyy-mm-dd>.txt`, safe on any filesystem. */
export function projectExportFileName(projectName: string, kind: string, at: Date = new Date()): string {
  const slug =
    String(projectName ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "project";
  const safeKind =
    String(kind ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "export";
  const ymd = [
    at.getFullYear(),
    String(at.getMonth() + 1).padStart(2, "0"),
    String(at.getDate()).padStart(2, "0"),
  ].join("-");
  return `${slug}-${safeKind}-${ymd}.txt`;
}
