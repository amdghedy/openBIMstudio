/**
 * The IFC schema a STEP file declares, read from its FILE_SCHEMA line.
 *
 * Lives here rather than in the importer so the import preflight can run in a
 * worker: the worker reads the file's header for the schema, and it cannot
 * import a feature module that reaches for the document.
 */
export function detectSchema(bytes: Uint8Array): string {
  try {
    const text = new TextDecoder().decode(bytes.subarray(0, 8192));
    const m = text.match(/FILE_SCHEMA\s*\(\s*\(\s*'([^']+)'/i);
    if (m) return m[1].toUpperCase();
    return /ISO-10303-21/i.test(text) ? "STEP (schema not found)" : "unknown";
  } catch { return "unknown"; }
}
