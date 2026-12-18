# Large-model baseline: parse, geometry and memory beyond the 2,036-element tier

`bench/BENCHMARKS.md` stops at the checked-in `large` fixture (2,036 elements)
and an on-demand `xlarge` tier (20,398). The models that have ended in a dead
tab are an order of magnitude past that. This page is the repeatable baseline
for that class, and the evidence behind the density-aware admission estimate in
`src/modules/ifc-semantics/heap-budget.ts`.

## What it measures, and what it does not

Measured, on the production parser (`web-ifc` node WASM build, version read from
`node_modules`, not hardcoded), doing the work the import pipeline does:

1. `OpenModel` — parse.
2. `LoadAllGeometry` — tessellation.
3. Walk every mesh and read its vertex/index buffers — what the FRAG conversion
   copies out.
4. `CloseModel`, then read what stayed resident.

Peak memory is `process.resourceUsage().maxRSS`, the real high-water mark, so a
transient blow-up cannot hide between samples. `heapUsed` / `external` are
reported separately because they answer different questions: the JS heap is
what `performance.memory` describes, and it is not where the memory goes.

**Not measured here:** the browser. No page, no tab limit, no FRAG conversion,
no fragments load, no GPU. Every number below is Node on one machine
(1 core, 1.9 GB) with one fixture family. Treat them as a floor for what the
parser needs, not as a browser process budget.

## How to reproduce

```bash
npm install
# 14,876 elements / 17.6 MiB
node bench/gen-scale-fixture.mjs --tag big --floors 8  --colsX 20 --colsY 16
# same element and record counts, 49.2 MiB: the density control
node bench/gen-scale-fixture.mjs --tag pad --floors 8  --colsX 20 --colsY 16 --pad 2000
# 102,484 elements / 124.8 MiB: the class that killed the tab
node bench/gen-scale-fixture.mjs --tag xxl --floors 14 --colsX 40 --colsY 32

node --expose-gc bench/bench-scale.mjs --only big,pad,xxl --repeats 2 --label base
```

Fixtures land in `bench/fixtures/scale-<tag>.ifc` (gitignored: reproducible
byte-for-byte from the generator, too large to check in) with their SHA-256 in
`bench/fixtures/scale-manifest.json`. Results land in
`bench/results/scale-<label>.json`.

## Measured (2026-12-18, node v22.24.0, web-ifc 0.0.81)

Each fixture runs in its own process: `maxRSS` is a process-wide high-water
mark, so a single process measuring three fixtures would charge the later ones
for what the earlier ones left behind (that mistake read 1,089 MB for `xxl`
instead of 963 MB). Peak is shown as the range over repeated runs; times are
one representative run.

| fixture | elements | STEP records | file | parse | geometry | extract | total | peak RSS |
|---|---|---|---|---|---|---|---|---|
| big | 14,876 | 291,566 | 17.6 MiB | 0.28 s | 1.66 s | 0.22 s | 2.2 s | 330-357 MB |
| pad | 14,876 | 291,566 | 49.2 MiB | 0.31 s | 1.15 s | 0.17 s | 1.6 s | 427-494 MB |
| xxl | 102,484 | 2,003,223 | 124.8 MiB | 1.5 s | 7.3 s | 1.2 s | 10.1 s | 944-1,110 MB |

Run-to-run variance is real (up to ~15% on the largest point; WASM allocation is
not deterministic). Treat a single run as an observation, not a constant.

Reading:

- Geometry load is 72% of the time at the 102k point; parse is 16%. Optimising
  the STEP parser would not move the total.
- `pad` and `big` carry identical element and record counts and differ only in
  bytes. The 136 MB difference is what source size alone costs. A byte-only
  model of conversion memory is therefore not wrong, it is incomplete.
- Time scales roughly with elements (6.9x elements, ~4.5x time). Memory grows
  with both terms, which is why the estimate keeps both.

## Where the memory actually goes (xxl, 124.8 MiB)

| point | JS heap | external (WASM) | RSS |
|---|---|---|---|
| after reading the file | 33 MB | 143 MB | 263 MB |
| after OpenModel | 30 MB | 324 MB | 465 MB |
| after LoadAllGeometry | 24 MB | 828 MB | 959 MB |
| after CloseModel | 24 MB | 828 MB | 926 MB |

The JS heap never moves. The growth is WASM linear memory, and `CloseModel`
does not give it back. That is why a guard that compares an estimate against
`performance.memory.jsHeapSizeLimit` is describing a different memory from the
one that fills up: the tab can have gigabytes of JS-heap limit left and still
die.

## Repeated imports (same process)

Eight sequential `OpenModel` / `LoadAllGeometry` / `CloseModel` cycles of the
17.6 MiB `big` fixture:

| cycle | external after close | RSS after close |
|---|---|---|
| 1 | 180 MB | 318 MB |
| 2 | 232 MB | 338 MB |
| 3 | 296 MB | 356 MB |
| 4-8 | 296 MB (flat) | 364 -> 402 MB |

WASM memory is retained (296 MB for a 17.6 MiB file, about 17x) and reaches its
high-water mark after three cycles, then stays flat: repeated imports of a
model of the same size do not accumulate without bound. RSS still creeps about
10 MB per cycle, which is worth watching but is not a linear leak in WASM.

Consequence for the split path (which converts part after part in one tab):
memory is bounded by the largest part, not by the sum of parts, provided the
parts are a similar size. This was measured by proxy (repeat cycles of one
fixture), not by running `ifc-splitter` end to end.

## What this changes in the code

`estimateConversionHeapMB` (fixed + 2x source) is untouched, so
`checkHeapBeforeConversion` refuses exactly what it refused before. The
measured model lives beside it as `estimateConversionAdmissionMB`:

```
~250 MB fixed + ~4.4 MB per MiB of source + ~0.17 MB per 1,000 STEP records
```

That is a two-term fit through the three points above, set to the UPPER end of
each observed range (the record term is the weakly constrained one: three noisy
points put it anywhere between 0.09 and 0.17 MB per 1,000 records). It puts
every measured point 3-18% below the estimate. It is an
**admission estimate**, not a ceiling: one machine, one fixture family, Node
rather than a browser. It is used for messaging (`conversionPressure`) and
never to refuse an import that the byte check allowed. The record count comes
from `preflightStep`, which already counted DATA records and now returns the
count (`StepPreflightResult.dataRecords`).

Whether the tighter model should ever gate or split an import is a decision
for a browser-measured follow-up. It needs a production build, a real tab, and
`performance.memory` sampled through a real import, none of which this
environment can produce.
