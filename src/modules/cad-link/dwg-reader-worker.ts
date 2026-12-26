/**
 * DWG reader worker. Thin boundary: bytes in -> DxfDocument JSON out.
 *
 * Runs the @mlightcad/libredwg-web wasm in an isolated module worker so the
 * embind runtime's dynamic invoker generation (`new Function`) never executes
 * under the strict main-document CSP. The worker document is served with its
 * own scoped CSP (see vite.config.ts / vercel.json / public/_headers); the
 * worker has no DOM, no BIM state and no network I/O beyond loading its own
 * wasm asset from the same origin.
 */
import { parseDwgBytes, extractDwgThumbnail, toDwgParseError, blockExpansionOption } from "./dwg-parse-core";
import { sourceDigest, sessionOnlyKey } from "../drawings/embedded-pictures";
import { validateDwgReaderRequest } from "./dwg-reader-protocol";
import type { DwgReaderRequest, DwgReaderResponse } from "./dwg-reader-protocol";

/** Base64 a picture's bytes so they survive postMessage as plain JSON. */
function pictureB64(bytes: Uint8Array): string {
  let s = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(s);
}

self.addEventListener("message", (ev: MessageEvent<DwgReaderRequest>) => {
  const req = ev.data;
  const post = (res: DwgReaderResponse) => (self as unknown as Worker).postMessage(res);
  // Validate the request payload before the bytes reach the wasm parser
  // (issue #90): a malformed request fails as a typed `invalid-file` error
  // instead of crashing the worker or hanging the main thread's timeout.
  // Without a numeric id there is no pending entry to answer, so drop it.
  const checked = validateDwgReaderRequest(req);
  if (checked.ok === false) {
    if (checked.id !== null) {
      post((req as { kind?: unknown } | null)?.kind === "thumbnail"
        ? { id: checked.id, kind: "thumbnail", ok: false, code: "invalid-file", message: checked.message }
        : { id: checked.id, ok: false, code: "invalid-file", message: checked.message });
    }
    return;
  }
  const valid = checked.request;
  if (valid.kind === "thumbnail") {
    post({ id: valid.id, kind: "started" });
    extractDwgThumbnail(valid.bytes, valid.fileName)
      .then((thumb): DwgReaderResponse => ({ id: valid.id, kind: "thumbnail", ok: true, mime: thumb.mime, dataB64: thumb.dataB64 }))
      .catch((e): DwgReaderResponse => {
        const { code, message, detail } = toDwgParseError(e);
        return { id: valid.id, kind: "thumbnail", ok: false, code, message, detail };
      })
      .then(post);
    return;
  }
  // Ack before touching the bytes: the worker processes messages sequentially,
  // so this also tells the main thread when its parse timer actually starts.
  post({ id: valid.id, kind: "started" });
  parseDwgBytes(valid.bytes, valid.fileName, blockExpansionOption(valid.kind === "parse" ? valid.nativeBlocks : undefined))
    .then(async (res): Promise<DwgReaderResponse> => {
      // The drawing's own pictures must leave this worker with the document: the
      // registry they belong in is read by the main thread, and a worker's memory
      // is gone the moment this reply is posted.
      const base = {
        id: valid.id,
        ok: true as const,
        doc: res.doc,
        summary: res.summary,
        version: res.version,
        entityCount: res.entityCount,
      };
      const skipped = res.embeddedPicturesSkipped?.length ? { picturesSkipped: [...res.embeddedPicturesSkipped] } : {};
      if (!res.embeddedPictures?.size) return { ...base, ...skipped };
      const digest = (await sourceDigest(new Uint8Array(valid.bytes))) ?? sessionOnlyKey();
      const pictures = [...res.embeddedPictures].map(([handle, entry]) => ({
        handle,
        kind: entry.kind,
        bytesB64: pictureB64(entry.bytes),
      }));
      return { ...base, ...skipped, pictures, picturesDigest: digest };
    })
    .catch((e): DwgReaderResponse => {
      const { code, message, detail } = toDwgParseError(e);
      return { id: valid.id, ok: false, code, message, detail };
    })
    .then((res) => {
      // Transfer the doc back; DxfDocument is plain JSON data.
      post(res);
    });
});
