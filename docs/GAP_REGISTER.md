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

82 rows: 66 from the product registry (13 areas: Platform, Modeling, Families, MEP,
Drawings, Documentation, Interoperability, Linking, Navigation, Collaboration,
Analysis, Interface, 4D/5D scheduling) and 16 from the Stage A audit of 2026-12-26.

| Class | Rows |
| --- | --- |
| verified | 12 |
| limited | 54 |
| experimental | 15 |
| planned | 1 |

## Take first — the audit's own order

Ordered by the brief's stage sequence (§20), foundations before features.

1. **`transaction-undo-redo`** (Stage B, limited). There are two undo histories, not
   one. `features/history.ts` is the application HistoryManager (bounded depth,
   coalescing, nested transactions with savepoints and rollback) and the 2D viewer
   keeps its own `undoStack` in `cad-viewer.ts`, with Ctrl+Z at line 14928 calling the
   viewer's private `undo()` at 14930. So which change a Ctrl+Z reverses depends on
   where the focus is, not on the order the user made the changes. Routing both into
   one history is the foundation the rest of Stage B sits on. (Corrected twice on
   2026-12-26: the first version said commands carried their own bookkeeping, the
   second swung to saying there was only one stack; the line numbers above are what
   settled it.)
2. **`dwg-export-text-fidelity`** (Stage G, limited). The export writes the user's
   4,004 TEXT as 4,000 MTEXT plus 4 TEXT and drops his style names — 3,984 of them land
   on `Standard`. A save and reopen changes text appearance. This sits upstream of the
   font work and of any claim that a drawing survives a round trip.
3. **`cad-font-catalogue`** (Stage F, limited). Built and tested (9 families, 25 faces);
   the served proof on his drawing is what moves it.
4. **`paper-space-zoom-readout`** (Stage F, limited). Merged as #1074; the served Layout1
   readout is what moves it.
5. **`dwg-binary-interoperability`** (Stage G, limited). No independent reader has opened
   a file this application wrote, and Ctrl+S produces DXF.
6. **`mep-engineering`** (Stage E, limited) and **`parametric-families`** (Stage C, limited).
   Both are large modules with no end-to-end acceptance run; neither is a claim of coverage.
7. **`performance-large-drawings`** (Stage L, limited). One measurement so far: his 16 MB
   DWG opens in about 70 seconds in the deployed app.
8. **`security-audit`** (Stage K, planned). `docs/SECURITY_AUDIT.md` does not exist yet.

## Audit additions, with their evidence

| id | Stage | Class | The gap | Evidence |
| --- | --- | --- | --- | --- |
| `cad-object-naming-and-reporting` | F | verified | none known in model space | #1057–#1066, #1068–#1073 merged and proven served |
| `quantity-takeoff-and-entity-export` | J | verified | none known | #1071 deploy 51940765556, #1072 deploy 51945682419 |
| `rule-8-no-mock-data` | A | verified | no standing guard yet | Stage A grep over `src`: zero markers |
| `paper-space-zoom-readout` | F | limited | served Layout1 proof owed | #1074 f51d87c9 |
| `cad-font-catalogue` | F | limited | merge plus served proof owed | #1075 head 91d28045 |
| `dwg-export-text-fidelity` | G | limited | TEXT to MTEXT and style names dropped on save | drawing proof 2, `working-after.dxf` parsed |
| `dwg-binary-interoperability` | G | limited | no independent-tool open of a written DWG | `docs/INTEROPERABILITY_MATRIX.md` has no passing write row |
| `transaction-undo-redo` | B | limited | two undo histories: the app stack and the 2D viewer's own | `history.ts` 43 `push` / 6 `transaction`; `cad-viewer.ts` undoStack 2973, Ctrl+Z 14928 |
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
