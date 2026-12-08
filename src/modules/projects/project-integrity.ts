/**
 * Stored save checksum — P0-02 residual.
 *
 * P0-02's verifySavedProject() re-reads a saved project and checks id,
 * updatedAt, element count and model-blob sizes. That catches a truncated
 * or half-written save, but a save whose bytes are silently corrupted
 * while keeping the same sizes passes every one of those checks. This
 * module closes that hole: every save stamps a SHA-256 of the document
 * over the exact bytes about to be written, and the re-read (save
 * verification, project open, file import) recomputes it.
 *
 * Design invariants — read before changing anything here:
 *
 * 1. The hash covers the doc WITHOUT its `integrity` field, over a
 *    canonical JSON form (object keys sorted recursively). Key order in
 *    memory is meaningless; element/model array order is meaningful and
 *    is preserved.
 * 2. Canonicalization uses JSON.stringify semantics: undefined /
 *    function / symbol-valued keys are DROPPED (not mapped to null),
 *    undefined inside arrays becomes null, NaN/Infinity become null.
 *    This is what makes the hash identical across the three forms a doc
 *    takes — the in-memory object, the IndexedDB structured clone, and
 *    the .obsproj JSON round-trip (JSON.stringify drops undefined keys).
 *    Do NOT reuse the `canonicalJson` in native-ifc-versions.ts: it maps
 *    undefined to "null", so a key that JSON drops would hash differently
 *    after a file round-trip.
 * 3. The hash is computed over the STORED form, not the normalized form.
 *    `normalizeProjectDoc` can change a doc (backfilled arrays, defaulted
 *    name, model-name defaults, schema migrations), so hashing the
 *    normalized doc would make a later migration look like corruption.
 *    `stampProjectIntegrity` therefore repairs the doc to its stored form
 *    (`repairProjectDocInPlace`, idempotent — the same repair `putProject`
 *    applies before writing) BEFORE hashing, so the hashed form is
 *    exactly what lands in storage. Verification hashes the raw stored
 *    record (`store.readProjectRecord`), never the normalized doc.
 * 4. Model blobs are NOT hashed in v1 — hashing multi-GB blobs on every
 *    save is too expensive (in-tab direct-conversion limit ~120 MB,
 *    files up to 2500 MB). Blob sizes are still checked by
 *    verifySavedProject. Blob hashing belongs to a later step or Save As.
 * 5. When WebCrypto is unavailable (non-secure context) stamping returns
 *    false and verification returns "unavailable": the save still works,
 *    the doc stays legacy, and nothing is ever reported as verified
 *    without a hash. A stale integrity field is always removed when a
 *    fresh hash cannot be computed — a stale checksum is worse than none.
 */
import type { ProjectDoc, ProjectIntegrity } from "./types";
import { repairProjectDocInPlace } from "./project-schema";

export type ProjectIntegrityStatus =
  | "ok" // a checksum is present and matches the stored bytes
  | "legacy" // no checksum — saved before integrity checks existed
  | "mismatch" // a checksum is present but does not match the bytes
  | "unavailable"; // WebCrypto missing — the bytes cannot be proven either way

const SHA256_HEX = /^[a-f0-9]{64}$/;

/**
 * Canonical JSON: object keys sorted recursively, JSON.stringify
 * semantics for everything else (see the module header for why undefined
 * keys are dropped rather than mapped to null).
 */
export function canonicalProjectJson(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) return `[${value.map(canonicalProjectJson).join(",")}]`;
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort().filter((k) => {
      const v = obj[k];
      return v !== undefined && typeof v !== "function" && typeof v !== "symbol";
    });
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalProjectJson(obj[k])}`).join(",")}}`;
  }
  // Primitives: JSON.stringify gives "null" for NaN/Infinity, "0" for -0,
  // and undefined only for undefined/function/symbol (already filtered).
  return JSON.stringify(value) ?? "null";
}

/**
 * The document's comparable form: canonical JSON without its `integrity`
 * field. Two documents with the same comparable JSON store the same bytes
 * (modulo the checksum), which is how a save decides whether what is in
 * memory is what was just written.
 */
export function projectDocComparableJson(doc: ProjectDoc): string {
  return hashableProjectJson(doc);
}

/** The exact bytes the checksum covers: the doc without its integrity field. */
function hashableProjectJson(doc: ProjectDoc): string {
  const { integrity: _omit, ...rest } = doc as ProjectDoc & { integrity?: unknown };
  return canonicalProjectJson(rest);
}

/**
 * SHA-256 hex of the doc's canonical serialization (integrity field
 * excluded). Returns null when WebCrypto is unavailable — callers must
 * treat null as "cannot prove", never as proof.
 */
export async function computeProjectDocChecksum(doc: ProjectDoc): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const digest = await subtle.digest("SHA-256", new TextEncoder().encode(hashableProjectJson(doc)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Check a doc's stored checksum against its own bytes.
 * - No `integrity` field → "legacy".
 * - Malformed integrity (wrong algorithm, non-hex hash) → "mismatch":
 *   a checksum that cannot be what the saver wrote is itself corruption.
 * - Hash cannot be computed (no WebCrypto) → "unavailable".
 */
export async function checkProjectDocIntegrity(doc: unknown): Promise<ProjectIntegrityStatus> {
  if (!doc || typeof doc !== "object") return "mismatch";
  const integrity = (doc as { integrity?: unknown }).integrity;
  if (integrity === undefined || integrity === null) return "legacy";
  if (
    typeof integrity !== "object" ||
    (integrity as ProjectIntegrity).algorithm !== "SHA-256" ||
    typeof (integrity as ProjectIntegrity).docSha256 !== "string" ||
    !SHA256_HEX.test((integrity as ProjectIntegrity).docSha256)
  ) {
    return "mismatch";
  }
  const actual = await computeProjectDocChecksum(doc as ProjectDoc);
  if (actual === null) return "unavailable";
  return actual === (integrity as ProjectIntegrity).docSha256 ? "ok" : "mismatch";
}

/**
 * Stamp a fresh checksum on the doc. Repairs the doc to its stored form
 * first (idempotent — the same repair `putProject` applies), so the
 * hashed form is exactly what will be written; without this, a doc whose
 * arrays `normalizeProjectDoc` would backfill hashes differently after a
 * re-read. Returns true when stamped; false when WebCrypto is
 * unavailable, in which case any stale integrity is removed and the doc
 * stays legacy.
 */
/**
 * Stamp a document whose canonical JSON the caller already computed.
 *
 * The bytes hashed are exactly the ones stampProjectIntegrity would hash:
 * `canonicalProjectJson` is untouched and the caller must pass its output for
 * this same document. This exists only so a save does not walk a multi-megabyte
 * document twice to produce one hash and one comparison.
 */
export async function stampProjectIntegrityFromCanonical(
  doc: ProjectDoc,
  canonicalJson: string,
): Promise<boolean> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    delete (doc as { integrity?: unknown }).integrity;
    return false;
  }
  const digest = await subtle.digest("SHA-256", new TextEncoder().encode(canonicalJson));
  const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  doc.integrity = { algorithm: "SHA-256", docSha256: hash, savedAt: doc.updatedAt };
  return true;
}

export async function stampProjectIntegrity(doc: ProjectDoc): Promise<boolean> {
  repairProjectDocInPlace(doc);
  const hash = await computeProjectDocChecksum(doc);
  if (hash === null) {
    delete (doc as { integrity?: unknown }).integrity;
    return false;
  }
  doc.integrity = { algorithm: "SHA-256", docSha256: hash, savedAt: doc.updatedAt };
  return true;
}
