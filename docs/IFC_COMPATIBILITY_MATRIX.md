# IFC Compatibility Matrix

Transparent, evidence-backed capability statement for OpenBIMStudio's IFC
data model and semantic intelligence. Every row names the test(s) that prove
it — nothing on this page is aspirational. Last verified: 2026-11-15.

## Stack inventory

| Layer | Component | Version | Role |
|---|---|---|---|
| Parse / geometry | `web-ifc` (vendored, `public/web-ifc/`) | 0.0.77 | IFC2X3 / IFC4 / IFC4X1–4X3 schema decoding, geometry streaming |
| Model runtime | `@thatopen/fragments` + `components` | 3.4.7 / 3.4.9 | FRAG model container, `getItemsData`, `getSpatialStructure` |
| Writer — authored model | `src/modules/bim-gaps/authored-ifc.ts` | — | Full-model IFC4 **and** IFC2X3 SPF writer (pure TS, no three.js) |
| Writer — native twins | `src/modules/export/native-twin-ifc.ts` | — | Federated IFC4 writer for Native Twin edits |
| Semantic intelligence | `src/modules/ifc-semantics/` | — | Independent STEP reader + typed semantic index + validation |
| Golden gate | `scripts/golden-roundtrip.mjs` | — | Parse-twice + snapshot diff over the corpus (CI: `unit-tests.yml`) |
| Fuzz gate | `scripts/fuzz-ifc-corpus.mjs` | — | Mutated-corpus parser robustness in isolated capped children |
| Schema-coverage generator | `scripts/generate-ifc-schema-coverage.py` | — | Enumerates the whole IFC4 schema with IfcOpenShell and classifies every entity (requires: `pip install ifcopenshell`) |
| External round-trip gate (authored) | `tests/ifc-authored-external-roundtrip.test.cjs` + `scripts/validate_authored_ifc_export.py` | — | Authored IFC4/IFC2X3 exports validated by IfcOpenShell, not by the repo's own reader (skips with a reason when IfcOpenShell is unavailable) |
| External round-trip gate (twin) | `tests/native-ifc-independent-validation.test.cjs` + `scripts/validate_native_ifc_export.py` | — | Twin IFC4 exports validated by IfcOpenShell (skips with a reason when IfcOpenShell is unavailable) |

## Schema coverage (IFC4) — the real table

Supporting an IFC file extension is **not** supporting the complete
IFC schema. The full, machine-readable table is
[`docs/ifc-schema-coverage.json`](ifc-schema-coverage.json), generated
from the whole IFC4 schema by
`scripts/generate-ifc-schema-coverage.py` (IfcOpenShell
`schema_by_name("IFC4")`: **776 entities, 123 abstract supertypes that
are never instantiated, 653 concrete entities**). The supported sets
are derived from the writers' source (not hand-typed): authored
emission is parsed from `classFor()` + every `f.add("IFC…")` call in
`authored-ifc.ts`, and the twin map is parsed from
`NATIVE_IFC_ENTITY_MAP` in `native-twin-ifc.ts`.

Definitions — `full`: emitted/converted with the correct IFC4 type,
attributes and placement, proven by a named test or corpus report.
`partial`: decoded/emitted only in a mapped or approximated form, or
decoded but never proven as a FRAG product. `unsupported`: not emitted
/ not converted on that path (twin write: emitted as
`IfcBuildingElementProxy`). `n/a`: abstract supertype.

| Path | Full | Partial | Unsupported | Of |
|---|---|---|---|---|
| Read (web-ifc decode + FRAG conversion) | 41 | 609 | 3 | 653 concrete entities |
| Authored write (`authored-ifc.ts`) | 69 | 5 | 579 | 653 concrete entities |
| Twin write (`native-twin-ifc.ts`) | 25 | 10 | 618 | 653 concrete entities |

The 25 twin-write "full" rows are the 18 typed entities in
`NATIVE_IFC_ENTITY_MAP`, the 4 spatial-skeleton entities
(Project/Site/Building/Storey), and 3 relationships. The 5
authored-write "partial" rows are `IfcWallStandardCase`,
`IfcFlowSegment` (IFC2X3-only mappings), `IfcRoof` (written as
`IfcSlab` `.ROOF.`), `IfcStairFlight` (written as `IfcStair`), and
`IfcRelDefinesByType` (not emitted for doors/windows).

Relationships (42 concrete `IfcRel*` entities):

| Path | Full | Partial | Unsupported |
|---|---|---|---|
| Read (semantic reader) | 8 | 34 | 0 |
| Authored write | 7 | 1 | 34 |
| Twin write | 3 | 0 | 39 |

In particular, `IfcRelConnectsPorts` is **unsupported on both write
paths**: MEP topology does not survive an authored or twin round-trip
(see P0-05).

### What the per-entity corpus report is — and is not

The per-entity corpus report
(`tests/fixtures/ifc-corpus/per-entity-reports/summary.json`: 42 files,
2,602 of 2,740 products preserved, 95.0%) is **per-file evidence
only**: which products in which files were preserved, transformed,
approximated, unsupported or failed. It is used in the table above
solely as the evidence for the `read` column of the 37 product types
it actually saw. It is **not** schema coverage, and the 95.0% figure
must never be quoted as schema coverage. Schema coverage is the table
above: 41 of 653 concrete entities proven on read, 69 of 653 on
authored write, 25 of 653 on twin write.

## Read path (linked IFC → viewport / twins)

| Capability | Support | Mechanism | Evidence |
|---|---|---|---|
| IFC2X3 / IFC4 geometry | Yes | web-ifc → FRAG conversion | `test:webifc-abi` (executes vendored bytes), importer pipeline |
| Attributes, names, types | Yes | `model.getItemsData` | `test:bulk-native-twin`, `test:digital-twin-capabilities` |
| Property sets (psets) | Yes | `getItemsData({ psetsDefault: true })` with graceful fallback | `ids.ts readElementRecords`; fallback verified by graceful-degradation tests |
| Spatial structure (Site→Building→Storey) | Yes | `getSpatialStructure()` awaited + name enrichment; category fallback preserved | `model-tree/tree.ts` (openbim-fix: the v3 Promise return is now awaited — the native path previously never fired) |
| Raw preservation of unknown data | Yes | `source-archive` rawItem + `discoveredPaths` + `preserved-unmapped` field map | `test:bulk-native-twin`, `source-archive.ts` |
| Unit awareness of linked models | Partial | web-ifc converts geometry to metres internally; property-value units from third-party files are not yet converted on the FRAG path | Honest limit — see below |
| Classifications of linked models | Via file tools | Archive carries classification stubs when present in source item data | `source-archive.ts extractClassifications` |

## Write path — authored model (`authored-ifc.ts`)

| Capability | IFC4 | IFC2X3 | Evidence |
|---|---|---|---|
| Project / Site / Building / Storeys + aggregation | Yes | Yes | `test:bim-gaps` → `ifc.test.cjs` (STEP-structural parse, attribute counts) |
| Elements: wall, slab/roof/ceiling, column, footing, beam, member, brace, stairs, railing, ramp, curtain-wall, door, window (with real openings: voids + fills), MEP segments (duct/pipe/tray/conduit), equipment proxy, spaces | Yes | Yes (class-mapped: IfcWall↔IfcWallStandardCase, IfcDuctSegment↔IfcFlowSegment, …) | `test:bim-gaps`; `test:ifc-exchange` |
| Property sets + `IfcRelDefinesByProperties` | Yes | Yes | `test:ifc-semantics` (typed values re-read) |
| Quantity sets (`IfcElementQuantity` BaseQuantities: length/area/volume) | Yes | Yes | `test:ifc-semantics` (quantity signatures) |
| Materials (`IfcRelAssociatesMaterial`) | Yes | Yes | `test:bim-gaps` |
| Units (`IfcUnitAssignment`, SI metre/m²/m³/radian) | Yes | Yes | `test:ifc-exchange` |
| Classifications (`IfcClassification` + References + `IfcRelAssociatesClassification`) | Yes (7-attr) | Yes (4-attr) | `test:ifc-semantics` classification round-trip; corpus `arch-classified.ifc` |
| Placement chains (quaternion→`IfcLocalPlacement`) | Yes | Yes | `test:ifc-semantics` (world-matrix resolution) |
| Deterministic GlobalIds (`stableIfcGuid`) | Yes | Yes — same GUID in both schemas | `test:ifc-exchange` (GUID determinism across exchanges) |
| Tessellated bodies for non-analytic types | `IfcTriangulatedFaceSet` | `IfcFacetedBRep` | `test:bim-gaps` counts |
| Honest skip reporting (`stats.skipped`) | Yes | Yes | `test:bim-gaps` |

## Write path — Native Twin federation (`native-twin-ifc.ts`)

| Capability | Support | Evidence |
|---|---|---|
| Federated IFC4 (one Project/Site/Building/Storey) + containment | Yes | `test:ifc-semantics` twin writer checks |
| Lineage pset (`Pset_NativeTwinLineage`) | Yes | `test:ifc-semantics` |
| **Valid GlobalIds** — real 22-char buildingSMART base64; valid source GUIDs preserved, junk replaced deterministically | Yes (fixed this milestone — previously truncated-hex GUIDs) | `test:ifc-semantics` "every emitted GlobalId is valid" |
| Property sets incl. native overrides | Yes | `test:ifc-semantics` |
| Typed element entities (IfcWall/IfcSlab/…) | Yes — 18 types in `NATIVE_IFC_ENTITY_MAP`, verified against IFC4 with IfcOpenShell 0.9.0 | `test:native-ifc-independent-validation` (external IfcOpenShell gate; skips with a reason when IfcOpenShell is unavailable) |
| Proxy warning | Yes — any element without a typed writer is reported in `report.proxyWarning` **and** the downloaded filename gains a `-proxied` marker (`openbimstudio-native-proxied.ifc`); the workflow toast also says "typed identity lost" | `test:native-ifc-proxy-warning` (report + filename helpers) |
| Elements without a typed writer | Written as `IfcBuildingElementProxy` + tessellation, with an explicit fallback reason per element — never silently | Honest limit (see below) |

## Semantic intelligence (`src/modules/ifc-semantics/`)

Independent reader (no shared code with web-ifc or the writers) → typed
semantic model: entity classes, GlobalId validity/duplicates, unit
assignment (SI prefixes + conversion-based chains), spatial tree,
containment, voids/fills, psets, quantity sets, classifications, placement
world matrices, preserved unknown classes. Browser surface:
`ctx.features.ifcSemantics` + command **“IFC: Validate semantics of the
authored model”**.

Validation codes (all additive — findings, never mutations):

| Code | Severity | Meaning |
|---|---|---|
| `IFC-E-BAD-GUID` | error | GlobalId fails the 22-char base64 buildingSMART charset/length |
| `IFC-E-DANGLING-REF` | error | entity reference resolves to a missing `#id` |
| `IFC-W-DUP-GUID` | warning | same GlobalId on multiple entities |
| `IFC-W-UNITS-MISSING` | warning | no unit assignment / no LENGTHUNIT |
| `IFC-W-ORPHAN-ELEMENT` | warning | physical element not contained in any spatial node (openings exempt — hosted via IfcRelVoidsElement) |
| `IFC-W-EMPTY-PSET` / `IFC-W-EMPTY-QTO` | warning | property/quantity set without members |
| `IFC-W-CLASSIF-DANGLING` | warning | classification reference without a parent classification |
| `IFC-I-UNKNOWN-CLASS` | info | unknown classes preserved (never dropped) |

Evidence: `test:ifc-semantics` (30 checks) — including the invalid
fixtures below producing exactly the codes above.

## Test corpus (`tests/fixtures/ifc-corpus/`)

**Per-file evidence only — not schema coverage.** The full list lives
in `manifest.json` (24 source fixtures); this table summarises it.
`test:ifc-corpus-manifest` enforces manifest ↔ file agreement. The
per-entity reports in `per-entity-reports/` record, per file, which
products were preserved / transformed / approximated / unsupported /
failed (summary: 42 files, 2,602 of 2,740 products preserved, 95.0%
— a per-file figure, see "Schema coverage" above).

| Fixture | Schema | Content | Gate |
|---|---|---|---|
| `generated-small.ifc` | IFC4 | 2 walls + hosted door + slab | golden round-trip |
| `generated-2x3.ifc` | IFC2X3 | same model, 2x3 | golden round-trip |
| `generated-structural.ifc` | IFC4 | beam + column | golden round-trip |
| `mep-model.ifc` | IFC4 | 2 ducts, pipe, cable tray, conduit, AHU equipment, 2 storeys | golden round-trip + `test:ifc-semantics` |
| `arch-classified.ifc` | IFC4 | arch model + Uniclass-style classification of 4 elements | golden round-trip + `test:ifc-semantics` |
| `spatial-hierarchy.ifc` | IFC4 | 3 storeys, 4 IfcSpace rooms | golden round-trip |
| `structural-2x3.ifc` | IFC2X3 | columns, beams, footings, brace | golden round-trip |
| `mep-systems.ifc` | IFC4 | 3 ducts, 2 pipes, tray, conduit, 2 AHUs, 2 storeys | golden round-trip |
| `property-sets.ifc` | IFC4 | per-element properties, materials, quantities | golden round-trip |
| `units-imperial.ifc` | IFC4 | length unit FOOT (0.3048 m) | golden round-trip |
| `geometry-complex.ifc` | IFC4 | L-stair, ramp, railing, curtain wall, gable roof, sweep, slab void | golden round-trip |
| `relationships.ifc` | IFC4 | voids/fills, space aggregate, materials, classification | golden round-trip |
| `arch-2x3.ifc` | IFC2X3 | walls, hosted door + window, slab, column, space | golden round-trip |
| `scale-grid.ifc` | IFC4 | 4 storeys x 8 bays, 100 elements | golden round-trip |
| `model.ifczip` | IFC4 | STORE zip of `spatial-hierarchy.ifc` | `test:ifc-corpus-manifest` |
| `invalid/bad-guid.ifc` | IFC4 | GlobalId outside the base64 alphabet | must yield `IFC-E-BAD-GUID` |
| `invalid/dangling-ref.ifc` | IFC4 | relationship → missing `#99999` | must yield `IFC-E-DANGLING-REF` |
| `invalid/missing-units.ifc` | IFC4 | unit assignment removed | must yield `IFC-W-UNITS-MISSING` |
| `invalid/truncated.ifc` | IFC4 | file cut mid-DATA | must stay readable, no crash |
| `invalid/duplicate-guid.ifc` | IFC4 | two walls share one GlobalId | must yield `IFC-W-DUP-GUID` |
| `malformed/*.ifc` (4) | IFC4 | parser-hang regressions (#231) | `test:step-preflight` must reject |

Golden snapshots live in `snapshots/` and must be committed together with
fixtures (`unit-tests.yml` fails if CI regenerates them). Regenerate via
`node scripts/generate-ifc-corpus.mjs` then `node scripts/golden-roundtrip.mjs`
(currently **14/14 pass**).

## Cross-exchange comparison

`test:ifc-exchange` exports the same model to IFC4 **and** IFC2X3 and
compares, via the independent reader: element totals under an explicit
schema-class map, writer stats vs re-read, GlobalId determinism, unit
assignment, pset/quantity signatures, relationship topology, spatial
structure, per-element geometry presence. A machine-readable summary is
emitted to `docs/ifc-exchange-report.json` on each run.

That gate is still self-validation (the repo's own reader).
`test:ifc-authored-external-roundtrip` is the external counterpart:
the same authored model exported to IFC4 and IFC2X3, then validated by
IfcOpenShell — entity counts, GlobalIds, placements, storey
containment, psets, and geometry-kernel shapes. It skips (exit 0, with
the reason) when IfcOpenShell is unavailable, and makes no external
claim in that case. No desktop BIM tool (Revit/ArchiCAD) has been run
on these files.

## Parser robustness (fuzz gate)

`test:fuzz-ifc` mutates corpus bytes (valid + invalid fixtures) and parses
each buffer in an isolated child process with a capped V8 heap. Containment
is environment-robust: the harness probes whether the runner can boot node
under an address-space ulimit (2→4→8 GB) and uses the smallest bootable cap;
CI runners expose hard limits, so the fallback runs uncapped and relies on
process isolation + a 40 s harness kill. Outcome taxonomy: `ok` ·
`typed-error` (controlled) · `contained-crash` (kernel OOM kill of the
isolated child on adversarial count-field mutations — measured baseline
≈25 %, gate fails above 35 %) · `timeout` (bounded by the harness kill, gate
fails above 30 %). Current default: 60 deterministic mutations; the
product-level protection for oversized/adversarial real files remains the
importer's size gates and confirm dialogs.

## Known limitations (stated honestly)

1. **Units on the FRAG/linked-model path**: geometry is converted to metres
   by web-ifc during import, but property values read from third-party files
   via `getItemsData` are **not unit-converted** on the FRAG path; unit
   intelligence currently operates on SPF files (writers, exports, corpus)
   through the semantic module only. A property that is 10 ft in the source
   file is read as 10 (in whatever unit the reader assumes) on this path.
2. **Twin bodies are proxies for anything outside the 18-type map**: Native
   Twin export uses typed entities for the 18 types in
   `NATIVE_IFC_ENTITY_MAP`; anything else is `IfcBuildingElementProxy` +
   tessellation, and the loss of typed identity is now explicit — in the
   export report (`report.proxyWarning`), in the downloaded filename
   (`-proxied.ifc`), and in the workflow toast. Typed entities themselves
   are tessellated, not analytic.
3. **No IFC4X3 writing**: web-ifc reads IFC4X1–4X3, but the writers target
   IFC4 / IFC2X3 only.
4. **Property write-back scope**: native edits mark changed dimension keys
   in the source archive (`markNativeDimensionModified`) and flow into the
   twin/live-link IFC writers; arbitrary third-party pset editing is not
   provided.
5. **Material/style fidelity**: materials are associated by name/color;
   full material layer/style round-trip fidelity is not claimed.
6. **Fuzz aborts**: web-ifc may abort on heavily mutated files; the gate
   contains this in isolated children rather than claiming universal parse
   success.
