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

/** SHA-256 of the source bytes, lower-case hex. Falls back to a length+hash sketch only if the platform has no crypto.subtle. */
export async function sourceDigest(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const buf = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
      ? bytes.buffer
      : bytes.slice().buffer;
    const hash = await subtle.digest("SHA-256", buf as ArrayBuffer);
    return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  // No SubtleCrypto (some test runners): a non-cryptographic sketch is enough to
  // keep two different files from sharing a key, which is all this is for.
  let h1 = 0x811c9dc5, h2 = 0x1000193;
  for (let i = 0; i < bytes.length; i++) {
    h1 = (h1 ^ bytes[i]) * 0x01000193 >>> 0;
    h2 = (h2 + bytes[i] * (i + 1)) >>> 0;
  }
  return `nw-${bytes.length.toString(16)}-${h1.toString(16)}-${h2.toString(16)}`;
}

/** Hold one drawing's pictures under its source digest. Replaces any earlier batch for the same digest. */
export function registerEmbeddedPictures(digest: string, pictures: Map<string, EmbeddedPictureEntry>): void {
  if (!digest || !pictures.size) return;
  registry.set(digest, new Map(pictures));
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
  if (digest === undefined) { registry.clear(); decoded.clear(); return; }
  registry.delete(digest);
  decoded.delete(digest);
}
