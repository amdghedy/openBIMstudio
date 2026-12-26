/**
 * Embedded pictures (OLE frames) that a drawing carries inside itself.
 *
 * The bytes never belong to the document: they are drawing content, they can be
 * megabytes each, and nothing about them may reach a save or an autosave. They
 * live here instead, keyed by the digest of the drawing they came from and by
 * the frame's own handle, because a handle is only unique within one drawing -
 * two drawings can both have a frame 24da2, and they are not the same picture.
 *
 * The digest is what makes that safe. A drawing is only ever served the pictures
 * whose source bytes hash to the digest recorded on the document, so a drawing
 * reopened against a same-named file with different content finds nothing
 * rather than the wrong logo.
 */

export type EmbeddedPictureKind = "wmf" | "emf" | "raster" | "dib";

export interface EmbeddedPictureEntry {
  kind: EmbeddedPictureKind;
  bytes: Uint8Array;
}

/** digest -> (handle -> picture) */
const registry = new Map<string, Map<string, EmbeddedPictureEntry>>();
/** digest -> (handle -> decoded bitmap), so a redraw never re-decodes */
const decoded = new Map<string, Map<string, unknown>>();
/**
 * How many open documents hold each digest's pictures. The same drawing can be
 * open twice (the same file opened again, in the same page), and both documents
 * then share one digest. Pictures are released only when the last holder lets
 * go, so closing one document never blanks the other's pictures.
 */
const holders = new Map<string, number>();

/**
 * SHA-256 of the source bytes, lower-case hex, prefixed "sha256:".
 *
 * Returns null when the platform has no SubtleCrypto. That is deliberate: a
 * weaker hash would let a different file of the same name be accepted as the
 * original on reopen, and a wrong logo is worse than a picture that asks for its
 * source. Callers keep rendering the live import in that case and fail closed on
 * automatic reopen, saying the source cannot be verified.
 */
export async function sourceDigest(bytes: Uint8Array): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const buf = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
    ? bytes.buffer
    : bytes.slice().buffer;
  const hash = await subtle.digest("SHA-256", buf as ArrayBuffer);
  return "sha256:" + [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A digest that names this live session only. Used when the source cannot be hashed. */
let sessionSeq = 0;
export function sessionOnlyKey(): string {
  sessionSeq += 1;
  return `session:${Date.now().toString(36)}-${sessionSeq}`;
}

/** True when a key came from SHA-256 and may therefore reattach a persisted source. */
export function isVerifiableDigest(key: string | undefined): boolean {
  return !!key && key.startsWith("sha256:");
}

/**
 * What the Images panel and IMAGELIST say about one embedded frame. Each state
 * is a different fact, and collapsing them into "missing" would tell the user
 * to go looking for a file that does not exist:
 *
 *  - drawn         its bitmap was decoded and is on the canvas
 *  - ready         its bytes are held; it draws when the frame is on screen
 *  - unsupported   a picture format this build cannot draw yet
 *  - budget-skipped the frame is in the drawing but its bytes were not copied
 *  - needs-source  the bytes are not available for this frame (its source is gone)
 *  - undecodable   the bytes were held but the metafile could not be decoded
 */
export type EmbeddedFrameState = "drawn" | "ready" | "unsupported" | "budget-skipped" | "needs-source" | "undecodable";

/** Frames whose bytes were held but could not be decoded. */
const undecodable = new Map<string, Set<string>>();

export function rememberUndecodable(digest: string, handle: string): void {
  const set = undecodable.get(digest) ?? new Set<string>();
  set.add(handle.toLowerCase());
  undecodable.set(digest, set);
}

export function embeddedFrameState(
  digest: string | undefined,
  handle: string | undefined,
  kind: string | undefined,
  skipped: readonly string[] = [],
): EmbeddedFrameState {
  const h = (handle ?? "").toLowerCase();
  if (h && skipped.includes(h)) return "budget-skipped";
  const k = (kind ?? "").toLowerCase();
  // Every kind the drawing carries draws now: the metafile player reads a WMF,
  // the EMF decoder reads the bitmap an EMF carries, and the bitmap decoder
  // reads a raster or dib frame, which is a Windows bitmap on its own.
  if (k !== "wmf" && k !== "emf" && k !== "raster" && k !== "dib") return "unsupported";
  const entry = embeddedPictureFor(digest, handle);
  if (!entry) return "needs-source";
  if (digest && undecodable.get(digest)?.has(h)) return "undecodable";
  if (digest && decodedPictureFor(digest, h)) return "drawn";
  return "ready";
}

/** Hold one drawing's pictures under its source digest. Replaces any earlier batch for the same digest. */
export function registerEmbeddedPictures(digest: string, pictures: Map<string, EmbeddedPictureEntry>): void {
  if (!digest || !pictures.size) return;
  registry.set(digest, new Map(pictures));
  holders.set(digest, (holders.get(digest) ?? 0) + 1);
}

/** How many open documents share this digest's pictures. */
export function embeddedPictureHolders(digest: string | undefined): number {
  return digest ? holders.get(digest) ?? 0 : 0;
}

/**
 * Let go of one document's claim on a digest's pictures. The bytes and decoded
 * bitmaps are dropped only when no document holds them any more.
 */
export function releaseEmbeddedPictures(digest: string | undefined): void {
  if (!digest) return;
  const left = (holders.get(digest) ?? 1) - 1;
  if (left > 0) { holders.set(digest, left); return; }
  holders.delete(digest);
  registry.delete(digest);
  decoded.delete(digest);
  undecodable.delete(digest);
}

/** The picture for one frame, or undefined when the document's digest does not match what is held. */
export function embeddedPictureFor(digest: string | undefined, handle: string | undefined): EmbeddedPictureEntry | undefined {
  if (!digest || !handle) return undefined;
  return registry.get(digest)?.get(handle.toLowerCase());
}

/** A decoded bitmap for one frame, if it was already decoded. */
export function decodedPictureFor(digest: string, handle: string): unknown {
  return decoded.get(digest)?.get(handle.toLowerCase());
}

/** Remember a decoded bitmap so panning and zooming never decode again. */
export function rememberDecodedPicture(digest: string, handle: string, bitmap: unknown): void {
  const forDoc = decoded.get(digest) ?? new Map<string, unknown>();
  forDoc.set(handle.toLowerCase(), bitmap);
  decoded.set(digest, forDoc);
}

/** How many frames one document holds, for the panel's own report. */
export function embeddedPictureCount(digest: string | undefined): number {
  return digest ? registry.get(digest)?.size ?? 0 : 0;
}

/** Payload bytes held for one document. */
export function embeddedPictureBytes(digest: string | undefined): number {
  if (!digest) return 0;
  let total = 0;
  for (const p of registry.get(digest)?.values() ?? []) total += p.bytes.byteLength;
  return total;
}

/**
 * Release a document's pictures and their decoded bitmaps. Called when a
 * document closes or another one takes its place: the bytes are the drawing's
 * own content and are not kept around after it is gone.
 */
export function clearEmbeddedPictures(digest?: string): void {
  if (digest === undefined) { registry.clear(); decoded.clear(); undecodable.clear(); holders.clear(); return; }
  registry.delete(digest);
  decoded.delete(digest);
  undecodable.delete(digest);
  holders.delete(digest);
}
