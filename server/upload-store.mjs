/** Upload store for the conversion endpoint (pure, unit-tested). Phase 1.3.
 *
 * Rules:
 *  - Storage keys are server-generated opaque ids (32 chars, URL-safe) —
 *    never client-supplied names.
 *  - The original name is kept in a sidecar metadata file, sanitized, and
 *    only ever echoed back redacted (extension + size) in logs.
 *  - Signature sniffing where a public format allows it:
 *      .ifc  → text starting with ISO-10303-21
 *      .dxf  → printable ASCII control header (0/SECTION/999 comment)
 *      .dwg  → "AC10xx" version magic at offset 0
 *    RVT/NWD/NWC are closed formats with no public magic → accepted with a
 *    recorded `signatureChecked: false` note (documented limitation).
 *  - Retention: sweepExpired() removes uploads older than maxAgeMs (default
 *    24 h) and their sidecars.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

// Explicit dispatch (no dynamic call through a client-influenced lookup):
// each accepted extension is its own case, everything else falls to default.
function verifySignature(e, head, buf) {
  switch (e) {
    case ".ifc":
      return /^ISO-10303-21/.test(head);
    case ".dxf": {
      // DXF is ASCII (or binary with sentinel "AutoCAD Binary DXF"). Accept
      // either a text control pair at the start or the binary sentinel.
      const binarySignature = [65, 117, 116, 111, 67, 65, 68, 32, 66, 105, 110, 97, 114, 121, 32, 68, 88, 70];
      if (buf.length >= binarySignature.length && binarySignature.every((value, index) => buf[index] === value)) return true;
      const text = Buffer.from(buf.subarray(0, 4096)).toString("latin1");
      return /\b0\s*\r?\n\s*SECTION\b/.test(text) || /\b999\b/.test(text.slice(0, 64));
    }
    case ".dwg":
      return /^AC10(1[2-9]|2[0-9]|3[0-9])/.test(head);
    default:
      return null; // no signature rule for this extension
  }
}

export function createUploadId(now = Date.now()) {
  return `${now.toString(36)}${crypto.randomBytes(12).toString("base64url")}`.slice(0, 32);
}

/**
 * Validate the first bytes of an upload against its (already sanitized)
 * extension. Returns { ok, signatureChecked, note? }.
 * `signatureChecked: false` means the format has no public magic to verify.
 */
export function sniffSignature(buf, ext) {
  const e = String(ext || "").toLowerCase();
  if (e === ".rvt" || e === ".nwd" || e === ".nwc") {
    return { ok: true, signatureChecked: false, note: "closed format — signature not verifiable" };
  }
  const head = buf.subarray(0, 64).toString("latin1");
  const ok = verifySignature(e, head, buf);
  if (ok === null) return { ok: false, signatureChecked: false, note: "no signature rule for extension" };
  return { ok, signatureChecked: true, note: ok ? undefined : "file signature does not match extension" };
}

/** Persist an upload under an opaque id + sanitized sidecar. Returns the record. */
export function storeUpload(uploadsDir, { buffer, originalName, ext, note }) {
  fs.mkdirSync(uploadsDir, { recursive: true });
  const id = createUploadId();
  const safeName = String(originalName ?? "upload").split(/[\\/]/).pop().slice(0, 120);
  const meta = {
    id,
    originalName: safeName,
    ext: String(ext || "").toLowerCase(),
    size: buffer.length,
    receivedAt: new Date().toISOString(),
    signatureNote: note ?? null,
  };
  fs.writeFileSync(path.join(uploadsDir, id), buffer);
  fs.writeFileSync(path.join(uploadsDir, `${id}.json`), JSON.stringify(meta, null, 2));
  return meta;
}

/** Total bytes currently stored under `uploadsDir` (upload files only —
 * `.json` sidecars are excluded; in-flight `.tmp` files are included, so
 * a quota check cannot be evaded by starting many uploads at once).
 * Returns 0 when the directory does not exist or cannot be read. */
export function uploadDirUsageBytes(uploadsDir) {
  let entries = [];
  try { entries = fs.readdirSync(uploadsDir); } catch { return 0; }
  let total = 0;
  for (const name of entries) {
    if (name.endsWith(".json")) continue;
    try { total += fs.statSync(path.join(uploadsDir, name)).size; } catch { /* gone mid-scan */ }
  }
  return total;
}

const SNIFF_HEAD_BYTES = 4096; // DXF sniffing reads up to 4 KB; IFC/DWG need far less.

/**
 * Stream an upload straight to disk instead of buffering it in memory
 * (G6). Previously the convert handler buffered up to 200 MB per upload
 * before the signature check — a few concurrent uploads could exhaust
 * the process heap. This function:
 *   - writes to `<id>.tmp` and renames to the opaque id only after the
 *     whole stream is received AND the signature check passes, so a
 *     rejected upload never leaves a readable file behind;
 *   - keeps only the first 4 KB in memory, for the signature sniff;
 *   - enforces `maxBytes` while streaming: on overflow it stops
 *     consuming (the socket is left paused, exactly like the old
 *     readBodyBuffer path — the request stream is NOT destroyed, so the
 *     caller's 413/429 response still arrives) and removes the temp file;
 *   - honours write backpressure (pauses the input when the disk writer
 *     is full), so memory stays bounded regardless of upload size.
 *
 * Returns `{ ok: true, meta, signatureChecked }`, or `{ ok: false, reason:
 * "too-large" | "bad-signature" | "read-failed", note?, size? }`.
 * THROWS only for unexpected storage failures (e.g. the uploads
 * directory cannot be created/written) — the caller lets those reach
 * the handler guard, which answers a generic 500. A client that aborts
 * mid-upload is a `read-failed`, not a server error.
 */
export function storeUploadStream(uploadsDir, input, { originalName, ext, maxBytes = 200 * 1024 * 1024 }) {
  return new Promise((resolve, reject) => {
    // mkdir failure is an unexpected storage error: throw (reject) so the
    // caller answers 500, never a success.
    fs.mkdirSync(uploadsDir, { recursive: true });
    const id = createUploadId();
    const tmpPath = path.join(uploadsDir, `${id}.tmp`);
    const finalPath = path.join(uploadsDir, id);
    const safeName = String(originalName ?? "upload").split(/[\\/]/).pop().slice(0, 120);
    const out = fs.createWriteStream(tmpPath);
    let size = 0;
    let headLen = 0;
    const headChunks = [];
    let settled = false;
    let settling = false;
    let ended = false;

    /* The temp file has to be gone before the caller is told the upload failed,
       and the writer's descriptor has to be closed before the unlink is final:
       destroy() can still complete an open that was already queued, and that
       recreates the path after an immediate rm. That race is how a rejected
       oversize upload left a `.tmp` behind (server-hardening G6). */
    let tmpRemoved = false;
    const rmTmp = () => { if (tmpRemoved) return; try { fs.rmSync(tmpPath, { force: true }); } catch { /* ignore */ } };
    const dropTmp = () => new Promise((done) => {
      const unlink = () => { rmTmp(); tmpRemoved = true; done(); };
      if (out.closed) return unlink();
      try { out.destroy(); } catch { /* ignore */ }
      out.once("close", unlink);
    });
    const detach = () => {
      input.removeAllListeners("data");
      input.removeAllListeners("end");
      input.removeAllListeners("error");
      input.removeAllListeners("close");
    };
    const settle = (result, cleanup) => {
      if (settled || settling) return;
      settling = true;
      detach();
      const finish = () => { settled = true; settling = false; resolve(result); };
      if (cleanup) cleanup().then(finish, finish);
      else finish();
    };
    const failStorage = (error) => {
      if (settled || settling) return;
      settling = true;
      detach();
      const done = () => { settled = true; settling = false; reject(error); };
      dropTmp().then(done, done);
    };
    out.on("error", failStorage);

    input.on("data", (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buf.length;
      if (size > maxBytes) {
        // Stop consuming; do NOT destroy the request stream — destroying
        // the socket would kill the 413/429 response too (see the old
        // readBodyBuffer comment). The handler answers, and Node closes
        // the connection because the request stream is incomplete.
        settle({ ok: false, reason: "too-large", size }, dropTmp);
        return;
      }
      if (headLen < SNIFF_HEAD_BYTES) {
        const take = Math.min(buf.length, SNIFF_HEAD_BYTES - headLen);
        headChunks.push(buf.subarray(0, take));
        headLen += take;
      }
      // Backpressure: pause the socket while the disk writer drains,
      // so a fast client cannot grow the in-memory write buffer.
      if (!out.write(buf)) {
        input.pause();
        out.once("drain", () => { try { input.resume(); } catch { /* ignore */ } });
      }
    });
    input.on("end", () => {
      ended = true;
      input.removeAllListeners("data");
      input.removeAllListeners("error");
      out.end(() => {
        if (settled) return;
        const head = Buffer.concat(headChunks);
        const sig = sniffSignature(head, String(ext || "").toLowerCase());
        if (!sig.ok) {
          settle({ ok: false, reason: "bad-signature", note: sig.note, size }, dropTmp);
          return;
        }
        try {
          fs.renameSync(tmpPath, finalPath);
        } catch (error) {
          failStorage(error);
          return;
        }
        const meta = {
          id,
          originalName: safeName,
          ext: String(ext || "").toLowerCase(),
          size,
          receivedAt: new Date().toISOString(),
          signatureNote: sig.note ?? null,
        };
        try {
          fs.writeFileSync(path.join(uploadsDir, `${id}.json`), JSON.stringify(meta, null, 2));
        } catch (error) {
          try { fs.rmSync(finalPath, { force: true }); } catch { /* ignore */ }
          failStorage(error);
          return;
        }
        settle({ ok: true, meta, signatureChecked: sig.signatureChecked });
      });
    });
    input.on("error", () => settle({ ok: false, reason: "read-failed", size }, dropTmp));
    // A client that aborts the request can close without ever emitting `end` or
    // `error`. Without this the promise never settles and the temp file stays
    // on disk until the retention sweep.
    input.on("close", () => {
      if (!ended && !settled && !settling) settle({ ok: false, reason: "read-failed", size }, dropTmp);
    });
  });
}

/** Read an upload + metadata by opaque id (ids are strict-validated by caller). */
export function readUpload(uploadsDir, id) {
  const metaPath = path.join(uploadsDir, `${id}.json`);
  if (!fs.existsSync(metaPath)) return null;
  try {
    const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    const dataPath = path.join(uploadsDir, id);
    if (!fs.existsSync(dataPath)) return null;
    return { meta, buffer: fs.readFileSync(dataPath) };
  } catch {
    return null;
  }
}

/** Delete an upload and its sidecar. Idempotent. */
export function deleteUpload(uploadsDir, id) {
  for (const suffix of ["", ".json"]) {
    try { fs.rmSync(path.join(uploadsDir, id + suffix), { force: true }); } catch { /* ignore */ }
  }
}

/** Remove leftover `<id>.tmp` files. Called at startup, where nothing can be in
 * flight, so the default age is 0: every temp file there is litter from a
 * process that died between write and rename. Returns the removed names. */
export function sweepTempFiles(uploadsDir, maxAgeMs = 0, now = Date.now()) {
  const removed = [];
  let entries = [];
  try { entries = fs.readdirSync(uploadsDir); } catch { return removed; }
  for (const name of entries) {
    if (!name.endsWith(".tmp")) continue;
    const full = path.join(uploadsDir, name);
    try {
      // maxAgeMs 0 means "everything here is litter": compare nothing, because
      // a file written a fraction of a millisecond before the scan can carry an
      // mtime that rounds into the future and would otherwise be skipped.
      if (maxAgeMs > 0 && now - fs.statSync(full).mtimeMs < maxAgeMs) continue;
      fs.rmSync(full, { force: true });
      removed.push(name);
    } catch { /* gone mid-scan */ }
  }
  return removed;
}

/** Remove uploads (and sidecars) older than maxAgeMs. Returns removed ids. */
export function sweepExpired(uploadsDir, maxAgeMs = 24 * 60 * 60_000, now = Date.now()) {
  const removed = [];
  let entries = [];
  try { entries = fs.readdirSync(uploadsDir); } catch { return removed; }
  for (const name of entries) {
    if (name.endsWith(".json")) continue;
    const full = path.join(uploadsDir, name);
    try {
      const st = fs.statSync(full);
      if (now - st.mtimeMs > maxAgeMs) {
        fs.rmSync(full, { force: true });
        fs.rmSync(path.join(uploadsDir, `${name}.json`), { force: true });
        removed.push(name);
      }
    } catch { /* ignore */ }
  }
  return removed;
}
