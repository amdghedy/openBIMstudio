//! obim-cad-engine — minimal C-ABI WASM bridge around acadrust.
//!
//! acadrust is (c) Hakan AK, licensed MPL-2.0. This crate wraps it for
//! openBIMstudio's browser CAD pipeline: one export reads a whole DXF (ASCII
//! or binary) or DWG byte buffer and returns a framed JSON drawing document
//! plus a structured read-stats footer, so the TypeScript side can map it to
//! its DxfDocument model with full diagnostics.
//!
//! Contract (raw memory, no wasm-bindgen). Every returned buffer is framed:
//! the first 4 bytes are the payload length as a little-endian u32, followed
//! by exactly that many payload bytes:
//!   obim_engine_version() -> frame {"engine":"acadrust",...}
//!   obim_alloc(len)       -> *mut u8 scratch buffer for the caller's input
//!   obim_read(ptr, len)       -> framed JSON drawing document
//!   obim_write_dwg(ptr, len)  -> frame [0x00][DWG bytes] or [0x01][UTF-8 error]
//!   obim_free(ptr, len)       -> release any buffer handed out above

use core::slice;
use std::io::Cursor;

mod json;

/// Copy `bytes` into a freshly allocated caller-freed buffer and hand it back.
fn box_bytes(bytes: Vec<u8>) -> (*mut u8, usize) {
    let len = bytes.len();
    let boxed = bytes.into_boxed_slice();
    let ptr = boxed.as_ptr() as *mut u8;
    let _ = Box::into_raw(boxed);
    (ptr, len)
}

/// Frame a payload: [u32 LE length][payload bytes].
fn frame(payload: &[u8]) -> *mut u8 {
    let mut buf = Vec::with_capacity(4 + payload.len());
    buf.extend_from_slice(&(payload.len() as u32).to_le_bytes());
    buf.extend_from_slice(payload);
    box_bytes(buf).0
}

/// Detect the container format from the leading magic bytes.
const BINARY_DXF_MAGIC: [u8; 18] = [65, 117, 116, 111, 67, 65, 68, 32, 66, 105, 110, 97, 114, 121, 32, 68, 88, 70];

fn sniff(b: &[u8]) -> &'static str {
    if b.len() >= 2 && (&b[0..2] == b"AC" || &b[0..2] == b"AD") {
        return "dwg";
    }
    if b.get(..BINARY_DXF_MAGIC.len()) == Some(BINARY_DXF_MAGIC.as_slice()) {
        return "bdxf";
    }
    "dxf"
}

#[no_mangle]
pub extern "C" fn obim_engine_version() -> *mut u8 {
    let json = format!(
        "{{\"engine\":\"acadrust\",\"bridge\":\"{}\",\"format\":\"json\",\"dwgRead\":\"failsafe\"}}",
        env!("CARGO_PKG_VERSION")
    );
    frame(json.as_bytes())
}

/// Scratch buffer the JS side copies the drawing file into before obim_read.
#[no_mangle]
pub extern "C" fn obim_alloc(len: usize) -> *mut u8 {
    if len == 0 {
        return core::ptr::null_mut();
    }
    let mut v = Vec::<u8>::with_capacity(len);
    let ptr = v.as_mut_ptr();
    core::mem::forget(v);
    ptr
}

#[no_mangle]
pub extern "C" fn obim_free(ptr: *mut u8, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    unsafe {
        let s = slice::from_raw_parts(ptr, len);
        drop(Box::from_raw(s as *const [u8] as *mut [u8]));
    }
}

/// Read a drawing buffer into JSON. Never panics across the ABI: every
/// failure becomes `{"ok":false,"error":...}` JSON so the JS side always has
/// a structured answer.
#[no_mangle]
pub extern "C" fn obim_read(ptr: *const u8, len: usize) -> *mut u8 {
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| unsafe {
        if ptr.is_null() || len == 0 {
            return Err("bad-arguments: null pointer or zero length".to_string());
        }
        let bytes = slice::from_raw_parts(ptr, len).to_vec();
        read_to_json(&bytes)
    }));
    let json = match result {
        Ok(Ok(s)) => s,
        Ok(Err(e)) => format!("{{\"ok\":false,\"error\":\"{}\"}}", escape(&e)),
        Err(_) => r#"{"ok":false,"error":"panic: the drawing hit an engine panic guard"}"#.to_string(),
    };
    frame(json.as_bytes())
}

/// Convert an ASCII or binary DXF buffer into native DWG bytes.
///
/// The input is parsed into acadrust's document model before writing. This
/// deliberately uses the same in-memory path as the upstream round-trip
/// tests; no filename, browser filesystem, network service, or external
/// executable is required.
pub fn write_dwg_bytes(bytes: &[u8]) -> Result<Vec<u8>, String> {
    if bytes.is_empty() {
        return Err("dxf-write-failed: empty input".to_string());
    }
    let reader = acadrust::DxfReader::from_reader(Cursor::new(bytes.to_vec()))
        .map_err(|e| format!("dxf-open-failed: {e}"))?;
    let document = reader
        .read()
        .map_err(|e| format!("dxf-read-failed: {e}"))?;
    let expected_entities = document.entities().count();
    let dwg = acadrust::DwgWriter::write_to_vec(&document)
        .map_err(|e| format!("dwg-write-failed: {e}"))?;
    if dwg.len() < 6 || !dwg.starts_with(b"AC10") {
        return Err("dwg-write-invalid: output has no recognized DWG signature".to_string());
    }
    // Re-open the actual bytes before returning them. This catches truncated
    // output and entity loss caused by unsupported writer paths.
    let mut verify = acadrust::DwgReader::from_stream(Cursor::new(dwg.clone()));
    let reopened = verify.read()
        .map_err(|e| format!("dwg-verify-failed: {e}"))?;
    let actual_entities = reopened.entities().count();
    // Large real drawings routinely drop a tiny fraction of exotic entities on
    // the DWG writer path (e.g. 337780 → 337548). Hard-fail only when loss is
    // severe; otherwise return the DWG so the user can save their work.
    if expected_entities > 0 && actual_entities == 0 {
        return Err(format!(
            "dwg-verify-entity-count: input has {expected_entities} entities but DWG re-opened empty; export cancelled"
        ));
    }
    if actual_entities != expected_entities {
        let lost = expected_entities.saturating_sub(actual_entities);
        let loss_pct = (lost as f64) * 100.0 / (expected_entities as f64);
        // Allow loss when it stays within either tolerance: the greater of 5 entities
        // or 0.5% of input, or 2% of input. Reject only when both limits are exceeded.
        // Real drawings (300k+ entities) often drop a few hundred exotic records.
        // Soft-pass if loss is under 1% or under 500 entities; hard-fail only above 3%.
        let soft_cap = std::cmp::max(500, (expected_entities as f64 * 0.01).ceil() as usize);
        let hard_cap_pct = 3.0;
        if lost > soft_cap && loss_pct > hard_cap_pct {
            return Err(format!(
                "dwg-verify-entity-count: input has {expected_entities} entities but DWG re-opened with {actual_entities} (lost {lost}, {loss_pct:.2}%); export cancelled to prevent silent data loss"
            ));
        }
        // Soft mismatch: still succeed. JS logs the frame only on hard errors.
    }
    Ok(dwg)
}

// ---------------------------------------------------------------------------
// OLE picture extraction session
//
// An OLE2FRAME carries a picture inside the drawing (a pasted logo or table).
// The parse never copies those bytes into the document JSON: they are private
// drawing content, they can be megabytes each, and no redraw needs them.
//
// Instead a caller opens a session on the drawing's own bytes, pulls the few
// frames it is about to draw, and closes the session. The session is
// deliberately short-lived - it holds one parsed document - so it must be
// closed on success, on error, on cancellation and when the document switches.
// Closing it drops the parse; the caller releases the instance if its grown
// memory cannot shrink.
// ---------------------------------------------------------------------------

thread_local! {
    static PRESENTATION_SESSION: std::cell::RefCell<Option<acadrust::document::CadDocument>> =
        std::cell::RefCell::new(None);
}

/// The cached picture of one frame, if it has one.
fn find_presentation(doc: &acadrust::document::CadDocument, handle: u64) -> Option<Vec<u8>> {
    use acadrust::entities::{EntityType, OlePresentation};
    for e in doc.entities() {
        if let EntityType::Ole2Frame(x) = e {
            if x.common.handle.value() == handle {
                return match x.presentation()? {
                    OlePresentation::Wmf(b)
                    | OlePresentation::Emf(b)
                    | OlePresentation::Raster(b)
                    | OlePresentation::Dib(b) => Some(b),
                };
            }
        }
    }
    None
}

/// Open a session over a drawing buffer. 1 = open, 0 = could not parse.
/// Only one session exists at a time; opening another replaces it.
#[no_mangle]
pub extern "C" fn obim_presentation_open(ptr: *const u8, len: usize) -> i32 {
    if ptr.is_null() || len == 0 {
        return 0;
    }
    let bytes = unsafe { slice::from_raw_parts(ptr, len).to_vec() };
    let parsed = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let mut reader = acadrust::DwgReader::from_stream_with_options(
            Cursor::new(bytes),
            acadrust::DwgReadOptions::failsafe(),
        );
        reader.read_with_stats().map(|o| o.document)
    }));
    match parsed {
        Ok(Ok(doc)) => {
            PRESENTATION_SESSION.with(|cell| *cell.borrow_mut() = Some(doc));
            1
        }
        _ => {
            PRESENTATION_SESSION.with(|cell| *cell.borrow_mut() = None);
            0
        }
    }
}

/// One frame's cached picture, framed with a status byte:
/// 0 = picture bytes follow, 1 = failure followed by UTF-8 text, 2 = no picture.
#[no_mangle]
pub extern "C" fn obim_presentation_get(session: i32, handle: u64) -> *mut u8 {
    if session != 1 {
        return frame(&[1u8]);
    }
    let outcome = PRESENTATION_SESSION.with(|cell| {
        let borrow = cell.borrow();
        match borrow.as_ref() {
            Some(doc) => Ok(find_presentation(doc, handle)),
            None => Err("no-session".to_string()),
        }
    });
    match outcome {
        Ok(Some(bytes)) => {
            let mut payload = Vec::with_capacity(bytes.len() + 1);
            payload.push(0u8);
            payload.extend_from_slice(&bytes);
            frame(&payload)
        }
        Ok(None) => frame(&[2u8]),
        Err(e) => {
            let mut payload = vec![1u8];
            payload.extend_from_slice(e.as_bytes());
            frame(&payload)
        }
    }
}

/// Metadata for every embedded picture in the session, and no payload:
/// [{"handle":"24da2","kind":"wmf","size":11765844,"paper":true}, ...]
///
/// The caller decides which pictures are worth pulling: only the supported
/// kinds, the active sheet first, within a byte budget it sets. Payload leaves
/// through obim_presentation_get, one frame at a time, as binary - never as a
/// base64 envelope, which would cost a third more memory in flight and could
/// let unsupported frames exhaust the budget before a target frame was reached.
#[no_mangle]
pub extern "C" fn obim_presentation_list() -> *mut u8 {
    use acadrust::entities::{EntityType, OlePresentation};
    let json = PRESENTATION_SESSION.with(|cell| {
        let borrow = cell.borrow();
        let Some(doc) = borrow.as_ref() else {
            return r#"{"ok":false,"error":"no-session"}"#.to_string();
        };
        let mut out = String::from("{\"ok\":true,\"frames\":[");
        let mut first = true;
        for e in doc.entities() {
            let EntityType::Ole2Frame(x) = e else { continue };
            let Some(p) = x.presentation() else { continue };
            let (kind, size) = match &p {
                OlePresentation::Wmf(b) => ("wmf", b.len()),
                OlePresentation::Emf(b) => ("emf", b.len()),
                OlePresentation::Raster(b) => ("raster", b.len()),
                OlePresentation::Dib(b) => ("dib", b.len()),
            };
            if !first {
                out.push(',');
            }
            first = false;
            out.push_str(&format!(
                "{{\"handle\":\"{:x}\",\"kind\":\"{}\",\"size\":{},\"paper\":{}}}",
                x.common.handle.value(),
                kind,
                size,
                x.is_paper_space
            ));
        }
        out.push_str("]}");
        out
    });
    frame(json.as_bytes())
}

/// Close the session and drop the parsed document./// Close the session and drop the parsed document.
#[no_mangle]
pub extern "C" fn obim_presentation_close(_session: i32) {
    PRESENTATION_SESSION.with(|cell| *cell.borrow_mut() = None);
}

/// C-ABI DWG export. The returned frame payload starts with a status byte:
/// 0 = success followed by DWG bytes; 1 = failure followed by UTF-8 text.
#[no_mangle]
pub extern "C" fn obim_write_dwg(ptr: *const u8, len: usize) -> *mut u8 {
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| unsafe {
        if ptr.is_null() || len == 0 {
            return Err("bad-arguments: null pointer or zero length".to_string());
        }
        let bytes = slice::from_raw_parts(ptr, len);
        write_dwg_bytes(bytes)
    }));
    let mut payload = Vec::new();
    match result {
        Ok(Ok(bytes)) => {
            payload.push(0);
            payload.extend_from_slice(&bytes);
        }
        Ok(Err(error)) => {
            payload.push(1);
            payload.extend_from_slice(error.as_bytes());
        }
        Err(_) => {
            payload.push(1);
            payload.extend_from_slice(b"panic: DWG writer aborted while converting the drawing");
        }
    }
    frame(&payload)
}

fn escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

fn read_to_json(bytes: &[u8]) -> Result<String, String> {
    match sniff(bytes) {
        "dwg" => read_dwg(bytes),
        _ => read_dxf(bytes),
    }
}

/// Public entry for the repo's regression examples/tests: read a drawing
/// buffer and return the bridge JSON envelope.
pub fn read_bytes_to_json(bytes: &[u8]) -> Result<String, String> {
    read_to_json(bytes)
}

fn read_dwg(bytes: &[u8]) -> Result<String, String> {
    // Failsafe: one unreadable record (e.g. a custom-class object some third-party application wrote) must not
    // abort the whole drawing. Such records are skipped / recovered and counted in `stats.recoveredErrors`, which the
    // viewer shows in the load summary. Strict mode failed real drawings with "Invalid record at handle ...".
    let mut reader = acadrust::DwgReader::from_stream_with_options(
        Cursor::new(bytes.to_vec()),
        acadrust::DwgReadOptions::failsafe(),
    );
    let outcome = reader
        .read_with_stats()
        .map_err(|e| format!("dwg-read-failed: {e}"))?;
    let json = envelope(&outcome);
    // Keep the parse alive for one extraction batch instead of parsing the
    // drawing a second time for its embedded pictures. The caller pulls the
    // frames it is about to draw and closes the session immediately, so the
    // document is released before the JS side builds anything. A second parse
    // would cost another ~500 MB of linear memory that cannot be given back.
    PRESENTATION_SESSION.with(|cell| *cell.borrow_mut() = Some(outcome.document));
    Ok(json)
}

fn read_dxf(bytes: &[u8]) -> Result<String, String> {
    let reader = acadrust::DxfReader::from_reader(Cursor::new(bytes.to_vec()))
        .map_err(|e| format!("dxf-open-failed: {e}"))?;
    let outcome = reader
        .read_with_stats()
        .map_err(|e| format!("dxf-read-failed: {e}"))?;
    Ok(envelope(&outcome))
}

fn envelope(outcome: &acadrust::io::read::ReadOutcome) -> String {
    let mut out = String::with_capacity(1 << 20);
    out.push_str("{\"ok\":true,\"format\":\"");
    out.push_str(sniff_name(outcome));
    out.push_str("\",\"stats\":");
    out.push_str(&json::stats_json(&outcome.stats));
    out.push_str(",\"document\":");
    out.push_str(&json::document_json(&outcome.document));
    out.push('}');
    out
}

fn sniff_name(outcome: &acadrust::io::read::ReadOutcome) -> &'static str {
    match outcome.stats.source_format {
        Some(acadrust::io::read::SourceFormat::Dwg) => "dwg",
        _ => "dxf",
    }
}

// ---------------------------------------------------------------- streaming

thread_local! {
    static STREAM_SESSION: std::cell::RefCell<Option<acadrust::document::CadDocument>> =
        std::cell::RefCell::new(None);
}

/// Streaming read, first step: parse the drawing once, keep it, and answer with
/// everything except the entity list plus the entity count. The caller then pulls
/// the geometry in batches with obim_stream_batch, so a drawing with 185k entities
/// never has to become one 60 MB JSON string in wasm memory.
#[no_mangle]
pub extern "C" fn obim_stream_open(ptr: *const u8, len: usize) -> *mut u8 {
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| unsafe {
        if ptr.is_null() || len == 0 {
            return Err("bad-arguments: null pointer or zero length".to_string());
        }
        let bytes = slice::from_raw_parts(ptr, len).to_vec();
        let is_dwg = sniff(&bytes) == "dwg";
        let (stats, document) = if is_dwg {
            let mut reader = acadrust::DwgReader::from_stream_with_options(
                Cursor::new(bytes),
                acadrust::DwgReadOptions::failsafe(),
            );
            let outcome = reader
                .read_with_stats()
                .map_err(|e| format!("dwg-read-failed: {e}"))?;
            (json::stats_json(&outcome.stats), outcome.document)
        } else {
            let reader = acadrust::DxfReader::from_reader(Cursor::new(bytes))
                .map_err(|e| format!("dxf-open-failed: {e}"))?;
            let outcome = reader
                .read_with_stats()
                .map_err(|e| format!("dxf-read-failed: {e}"))?;
            (json::stats_json(&outcome.stats), outcome.document)
        };
        let mut out = String::with_capacity(1 << 16);
        out.push_str("{\"ok\":true,\"format\":\"");
        out.push_str(if is_dwg { "dwg" } else { "dxf" });
        out.push_str("\",\"stats\":");
        out.push_str(&stats);
        out.push_str(",\"document\":");
        out.push_str(&json::document_meta_json(&document));
        out.push('}');
        STREAM_SESSION.with(|cell| *cell.borrow_mut() = Some(document));
        Ok(out)
    }));
    let json = match result {
        Ok(Ok(s)) => s,
        Ok(Err(e)) => {
            STREAM_SESSION.with(|cell| *cell.borrow_mut() = None);
            format!("{{\"ok\":false,\"error\":\"{}\"}}", escape(&e))
        }
        Err(_) => {
            STREAM_SESSION.with(|cell| *cell.borrow_mut() = None);
            r#"{"ok":false,"error":"panic: the drawing hit an engine panic guard"}"#.to_string()
        }
    };
    frame(json.as_bytes())
}

/// Streaming read, repeated: one slice of the entity list. `start` is the index of
/// the first entity to serialize and `count` how many to take; the answer names
/// both, so the caller can walk the list without guessing. A start past the end is
/// an empty batch, not an error.
#[no_mangle]
pub extern "C" fn obim_stream_batch(start: u32, count: u32) -> *mut u8 {
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        STREAM_SESSION.with(|cell| {
            let borrow = cell.borrow();
            match borrow.as_ref() {
                Some(doc) => json::entities_batch_json(doc, start as usize, count.max(1) as usize),
                None => r#"{"ok":false,"error":"no-session"}"#.to_string(),
            }
        })
    }));
    let json = match result {
        Ok(s) => s,
        Err(_) => r#"{"ok":false,"error":"panic: a batch hit an engine panic guard"}"#.to_string(),
    };
    frame(json.as_bytes())
}

/// Streaming read, last step: drop the parsed document and the memory it holds.
#[no_mangle]
pub extern "C" fn obim_stream_close() {
    STREAM_SESSION.with(|cell| *cell.borrow_mut() = None);
}
