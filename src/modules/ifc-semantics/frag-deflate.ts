/**
 * Deflate a raw FRAG buffer with the platform's own zlib.
 *
 * `@thatopen/fragments` finishes a conversion by compressing the flatbuffer
 * with pako, which is pure JavaScript: on the 40k-wall / 18 MB benchmark the
 * conversion takes ~5.3 s and ~560 ms of it is that pako pass. The browser's
 * own zlib (CompressionStream) compresses the same 9.5 MB in ~125 ms.
 *
 * The bytes stay a zlib stream, which is exactly what the fragments loader
 * expects — it inflates anything that carries a zlib header and treats the
 * rest as raw (`isRawBuffer`) — so the stored FRAG format does not change and
 * the cache keeps working. When the platform has no CompressionStream the
 * caller asks the converter for compressed output instead, so an unsupported
 * browser still gets a normal (pako-compressed) FRAG rather than an
 * uncompressed one.
 */

/** True when this environment can deflate a FRAG without pako. */
export function canDeflateNatively(): boolean {
  return typeof CompressionStream === "function" && typeof Response === "function";
}

/** zlib-compress a raw FRAG buffer. Throws if the platform gives nothing back. */
export async function deflateRawFrag(raw: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([raw as unknown as BlobPart]).stream().pipeThrough(new CompressionStream("deflate"));
  const out = new Uint8Array(await new Response(stream).arrayBuffer());
  if (!out.byteLength) throw new Error("native deflate returned no data");
  return out;
}
