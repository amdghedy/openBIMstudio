# Gap Register

The prioritized record of what this platform actually supports, what it does not,
and what has to happen next. It exists because the master brief's governing rule
is *audit the real repository, record the real gaps, implement against the gap
register, prove every completion claim*.

- Machine-readable register: `docs/gap-register.json` (generated, do not hand-edit)
- Audit additions: `docs/gap-register-additions.json` (hand-written, one row per audited gap)
- Generator: `scripts/gap-register.mjs` — `node scripts/gap-register.mjs`
- Product maturity registry (the spine): `src/features/feature-maturity.ts`, drift-tested by `tests/feature-registry.test.cjs`

## How a row gets its class

The five classes are the brief's, and they are the ones the product registry already uses.

| Class | Means | Required before it is used |
| --- | --- | --- |
| `verified` | Implemented in the application and runtime-verified | Evidence named in the row: tests that run it, and a served proof of the user-facing path where the claim is behavioural |
| `limited` | Implemented, with documented boundaries | At least one limitation written down |
| `experimental` | Present, not hardened | Not for production data |
| `unavailable` | Honestly absent | No stub, no fake success |
| `planned` | Scoped, not started | A required change and an acceptance test |

A row moves up only when the evidence it names exists. Code presence never raises a
class, and a unit test of the machinery underneath is not proof that the user's path works.

## What is in it today

97 rows: 66 from the product registry and 31 distinct audit additions — 17 from the
Stage A audit of 2026-12-26, 5 from the deep-scan pass of 2026-12-29 (which added
Quantification and Performance as areas of their own and recorded what the interop rows
still need), 6 from the MEP and coordination audit, and 3 from the documentation and
performance audit of 2026-12-30. The generator now
merges by id, so a capability audited twice is one row refined, not two rows side by side.

| Class | Rows |
| --- | --- |
| verified | 12 |
| limited | 69 |
| experimental | 15 |
| planned | 1 |

Two rows carry a rule that applies to everything else here:

- `quantification-single-takeoff-path` — the schedule and the cost panel each
  measure a wall themselves, so one change to how a wall is measured has to be made
  twice. #1114 proved it: the branch trim had to land in both files before the served
  takeoff moved. Until one quantity service feeds both, a QS can read two numbers for
  one wall.
- `interop-external-reference-verification` — every interoperability row rests on our
  own reader accepting our own writer. The brief does not allow that to be called
  verified, so those rows are PARTIALLY VERIFIED until a desktop CAD and an
  independent BIM application open the recorded artefacts.

## Take first — the audit's own order

Ordered by the brief's stage sequence (§20), foundations before features.

1. **`transaction-undo-redo`** (Stage B, limited). One document-wide order now exists:
   every drawing act registers with the shared history and Undo/Redo walk it across model
   space and layouts (served proof, typed and keys, both directions), and ERASE, COPY,
   MOVE and OFFSET are proven per command with undo. What is left is the rest of the modify
   commands and automated per-command tests. Everything downstream inherits whatever this
   gets wrong.
2. **`dwg-binary-interoperability`** (Stage G, limited). No reference CAD application has
   opened a file this application wrote, and Ctrl+S produces DXF. Two independent parsers
   have read both formats (matrix row 8) and that control closed two real writer defects;
   it is a control, not the pass this row needs.
3. **`mep-engineering`** (Stage E, limited) and **`parametric-families`** (Stage C, limited).
   Both are large modules with no end-to-end acceptance run; neither is a claim of coverage.
4. **`performance-large-drawings`** (Stage L, limited). One measurement so far: his 16 MB
   DWG opens in about 70 seconds in the deployed app.
5. **`security-audit`** (Stage K, planned). `docs/SECURITY_AUDIT.md` does not exist yet.

`cad-font-catalogue` left this list on 1 Jan: the deployed build opened his drawing, the
canvas asked for the shipped Arimo 12,734 times, and all 41 style rows name the face that
draws them (#1161). `dwg-export-text-fidelity` left it the same day: a save and reopen of
his drawing keeps all 31 STYLE records and the same group-7 census name for name (#1078,
proved served). `paper-space-zoom-readout` left it too: his Layout1 reports the sheet's own
zoom through the layout tab, and model space is untouched by it.

## Audit additions, with their evidence

| id | Stage | Class | The gap | Evidence |
| --- | --- | --- | --- | --- |
| `cad-object-naming-and-reporting` | F | verified | none known in model space | #1057–#1066, #1068–#1073 merged and proven served |
| `quantity-takeoff-and-entity-export` | J | verified | none known | #1071 deploy 51940765556, #1072 deploy 51945682419 |
| `rule-8-no-mock-data` | A | verified | no standing guard yet | Stage A grep over `src`: zero markers |
| `paper-space-zoom-readout` | F | verified | none known | #1074 f51d87c9; served on index-CaLyc32k: Layout1 and Layout2 read PAPER 100 percent (was 125120), 563 percent after wheel zoom, Model still 435 percent |
| `cad-font-catalogue` | F | verified | none known for the drawing's own styles; the save path still drops the style name (see `dwg-export-text-fidelity`) | #1075 head 91d28045, #1161; served on index-CaLyc32k (merge 135b0768): 41/41 style rows with a substitution line, 12,734 Arimo requests while his drawing rendered |
| `dwg-export-text-fidelity` | G | verified | none known for the style name or the text kind; the reopened document's own entity count is 4 higher while the file's record census is unchanged | #1078; tests/dxf-text-styles 11/0; served save/reopen on index-CaLyc32k: 31 STYLE records in and out, group-7 census identical, TEXT 2846 / MTEXT 87 unchanged |
| `dwg-binary-interoperability` | G | limited | no reference CAD application has opened a written DWG; an external-parser control (matrix row 8) found and closed two writer defects but is not a pass | `docs/INTEROPERABILITY_MATRIX.md` row 8: ezdxf 1.4.5 and GNU LibreDWG (WASM) cross-reads, hashes and sizes recorded; DXF audits 0 errors / 0 fixes after #1165 |
| `transaction-undo-redo` | B | limited | TRIM, HATCH and the rest of the modify commands not yet exercised individually | #1086 945b00ba, #1087 e1821cbb; served undo/redo across model space and Layout1 plus ERASE, COPY, MOVE, OFFSET |
| `mep-engineering` | E | limited | no system-level acceptance | module inventory: 48 files, 11,934 lines |
| `parametric-families` | C | limited | regeneration not proven on a project | 53 files, 13,980 lines; registry family rows |
| `performance-large-drawings` | L | limited | one measurement only | about 70 s open for a 16 MB DWG |
| `security-audit` | K | planned | no consolidated audit | CodeQL green; no `docs/SECURITY_AUDIT.md` |
| `ifc-authored-export` | H | limited | no application-level export of his model | IfcOpenShell gate in CI (`tests/ifc-authored-external-roundtrip.test.cjs`) |
| `clash-detection` | H | limited | no run on a real federated model | `tests/clash-scenarios.test.cjs`; scenarios persist in the project document |
| `collaboration-worksharing` | K | limited | permissions and conflict recovery unaudited | two-user spec green as a blocking CI job |
| `bcf-exchange` | H | limited | write-only, no round trip | `src/modules/export/bcf21.ts` |

## Coverage — what has not been audited yet

This register is honest about silence. The following brief areas have no audited row yet,
which means neither a pass nor a fail, only that nobody has looked:

- IFC import coverage, IDS and property-set completeness (the authored export has an external gate; the rest does not)
- RVT and external BIM file workflows
- APIs, extension points and automation
- AI features and their guardrails
- Documentation production: schedules, sheets, revisions, plotting
- Structural analysis and loads

Each of these becomes a row the same way the sixteen above did: inspect the real module,
run the real workflow, record what happened.

## Regenerating

```
node scripts/gap-register.mjs
```

The generator reads the product registry, merges the audit additions, sorts by priority
and stage, and writes `docs/gap-register.json`. Editing the JSON by hand is a mistake:
change the registry or the additions file instead.
