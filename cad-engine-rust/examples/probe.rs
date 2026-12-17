//! Measurement probe for a DWG/DXF read: what the crate itself costs, before the
//! bridge serialises anything, and what a multileader's content actually is.
//!
//!   cargo build --release --example probe --manifest-path cad-engine-rust/Cargo.toml
//!   ./cad-engine-rust/target/release/examples/probe <file.dwg>
//!
//! Prints one JSON line so a caller can record it (#866, #882):
//!   peakRssMb      the process's peak resident set (VmHWM) for the whole read
//!   docRssMb       peak at the moment the document is parsed and before any
//!                  serialisation, which is the split that decides whether the
//!                  wasm heap is mostly the document or mostly the JSON text
//!   jsonBytes      the size of the bridge JSON this document would produce
//!   mleaders       counts, and how many carry block content
use std::io::Read;

fn rss_mb() -> u64 {
    // VmHWM is the high-water mark; VmRSS the current size.
    let mut s = String::new();
    if let Ok(mut f) = std::fs::File::open("/proc/self/status") {
        let _ = f.read_to_string(&mut s);
    }
    let field = |name: &str| -> u64 {
        s.lines()
            .find(|l| l.starts_with(name))
            .and_then(|l| l.split_whitespace().nth(1))
            .and_then(|v| v.parse::<u64>().ok())
            .unwrap_or(0)
            / 1024
    };
    let _ = field("VmHWM:");
    field("VmHWM:")
}

fn main() {
    let path = std::env::args().nth(1).expect("usage: probe <file.dwg|file.dxf>");
    let mut bytes = Vec::new();
    std::fs::File::open(&path)
        .and_then(|mut f| f.read_to_end(&mut bytes))
        .expect("read file");
    let input_bytes = bytes.len();

    let t0 = std::time::Instant::now();
    let is_dwg = path.to_ascii_lowercase().ends_with(".dwg");
    let outcome = if is_dwg {
        let mut reader = acadrust::DwgReader::from_stream_with_options(
            std::io::Cursor::new(bytes.clone()),
            acadrust::DwgReadOptions::failsafe(),
        );
        reader.read_with_stats().expect("dwg read")
    } else {
        let mut reader = acadrust::DxfReader::from_reader(std::io::Cursor::new(bytes.clone())).expect("dxf open");
        reader.read_with_stats().expect("dxf read")
    };
    let parse_ms = t0.elapsed().as_millis();
    let doc_rss = rss_mb();

    // The bridge serialises the document to JSON; measure that text on its own.
    let t1 = std::time::Instant::now();
    let json = obim_cad_engine::read_bytes_to_json(&bytes).expect("bridge json");
    let json_ms = t1.elapsed().as_millis();

    let mut total = 0usize;
    let mut empty = 0usize;
    let mut block_content = 0usize;
    for e in outcome.document.entities() {
        if let acadrust::EntityType::MultiLeader(m) = e {
            total += 1;
            let c = &m.context;
            let lines: usize = c.leader_roots.iter().map(|r| r.lines.len()).sum();
            if c.text_string.trim().is_empty() && lines == 0 {
                empty += 1;
                if c.has_block_contents {
                    block_content += 1;
                }
            }
        }
    }

    println!(
        "{{\"file\":\"{}\",\"inputMb\":{},\"entities\":{},\"parseMs\":{},\"jsonMs\":{},\"jsonMb\":{},\"docRssMb\":{},\"peakRssMb\":{},\"mleaders\":{},\"mleadersEmpty\":{},\"mleadersWithBlockContent\":{}}}",
        path.rsplit('/').next().unwrap_or(&path),
        input_bytes / 1_048_576,
        outcome.document.entities().count(),
        parse_ms,
        json_ms,
        json.len() / 1_048_576,
        doc_rss,
        rss_mb(),
        total,
        empty,
        block_content,
    );
}
