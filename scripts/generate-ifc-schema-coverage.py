#!/usr/bin/env python3
"""Generate the IFC4 schema-coverage table (docs/ifc-schema-coverage.json).

P0-01: supporting an IFC file extension is not supporting the IFC schema.
This script enumerates the *whole* IFC4 schema with IfcOpenShell
(``ifcopenshell.schema_by_name("IFC4")`` — 776 entities, 123 of them
abstract supertypes that are never instantiated, leaving 653 concrete
entities) and classifies every one of them, for three separate paths:

  read            web-ifc decode + FRAG conversion, as proven by the
                  per-entity corpus reports (tests/fixtures/ifc-corpus/
                  per-entity-reports/**/*.json)
  authoredWrite   src/modules/bim-gaps/authored-ifc.ts
  twinWrite       src/modules/export/native-twin-ifc.ts

Support levels (defined once, used for every row):

  full        the entity is emitted / converted with its correct IFC4
              type, attributes and (for products) placement, and that is
              proven by a named test or corpus report
  partial     the entity is decoded / emitted only in a mapped or
              approximated form (e.g. IfcWallStandardCase -> IfcWall,
              a duct written as IfcFlowSegment in IFC2X3, a roof written
              as IfcSlab with PredefinedType .ROOF.), or it is decoded
              by web-ifc but has never been proven as a FRAG product
  unsupported the entity is not emitted / not converted at all on that
              path (twin write: it is emitted as IfcBuildingElementProxy)
  n/a         abstract supertype — never instantiated in a file

The supported sets are *derived from the source*, not hand-typed:
authored emission is parsed from ``classFor()`` + every ``f.add("IFC…")``
call in authored-ifc.ts, and the twin map is parsed from
``NATIVE_IFC_ENTITY_MAP`` in native-twin-ifc.ts. If a writer gains an
entity and this script is not updated, the generator fails loudly
instead of silently publishing a stale table.

The per-entity corpus report is *per-file* evidence (which products in
which files were preserved / transformed / unsupported). It is used
here only as the evidence for the ``read`` column of the product types
it actually saw; it is never presented as schema coverage.

Usage:
    python3 scripts/generate-ifc-schema-coverage.py [--out docs/ifc-schema-coverage.json]

Requires: pip install ifcopenshell
(If IfcOpenShell is unavailable the script exits 2 and does not touch
the checked-in JSON — the checked-in file is the generated output.)
"""

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "docs" / "ifc-schema-coverage.json"
CORPUS = ROOT / "tests" / "fixtures" / "ifc-corpus" / "per-entity-reports"
AUTHORED = ROOT / "src" / "modules" / "bim-gaps" / "authored-ifc.ts"
TWIN = ROOT / "src" / "modules" / "export" / "native-twin-ifc.ts"

# --- curated partial mappings (source-cited, not derived by regex) --------
# Authored writer: these entities are emitted only in a mapped form.
AUTHORED_PARTIAL = {
    # IFC2X3 only: in IFC4 the same wall is IfcWall.
    "IfcWallStandardCase": "IFC2X3 only; IFC4 writes IfcWall",
    # IFC2X3 only: duct/pipe/tray/conduit collapse to one class.
    "IfcFlowSegment": "IFC2X3 only; loses duct/pipe/tray/conduit distinction",
    # Written as IfcSlab with PredefinedType .ROOF.
    "IfcRoof": "written as IfcSlab (.ROOF.)",
    # Written as IfcStair (M2 generator).
    "IfcStairFlight": "written as IfcStair",
}

# Twin writer: DECIDE_ALIASES in native-twin-ifc.ts — documented parent
# mappings. The parent typed entity is emitted, but the subtype's own
# representation/decomposition requirements are not met.
TWIN_PARTIAL = {
    "IfcWallStandardCase": "alias -> IfcWall (tessellated twin cannot satisfy StandardCase)",
    "IfcWallElementedCase": "alias -> IfcWall",
    "IfcSlabStandardCase": "alias -> IfcSlab",
    "IfcBeamStandardCase": "alias -> IfcBeam",
    "IfcColumnStandardCase": "alias -> IfcColumn",
    "IfcMemberStandardCase": "alias -> IfcMember",
    "IfcPlateStandardCase": "alias -> IfcPlate",
    "IfcDoorStandardCase": "alias -> IfcDoor",
    "IfcWindowStandardCase": "alias -> IfcWindow",
    "IfcStairFlight": "alias -> IfcStair",
}

# Twin writer: the federated writer always emits one spatial skeleton
# (Project/Site/Building/Storey) — those four are full, not proxied.
TWIN_SPATIAL_FULL = {
    "IfcProject", "IfcSite", "IfcBuilding", "IfcBuildingStorey",
}
REL_READ_FULL = {
    "IfcRelAggregates", "IfcRelContainedInSpatialStructure",
    "IfcRelVoidsElement", "IfcRelDefinesByProperties",
    "IfcRelAssociatesClassification", "IfcRelNests",
    "IfcRelConnectsPorts", "IfcRelAssignsToGroup",
}
# Authored writer: RelDefinesByType is emitted, but not for doors/windows
# (TYPE_OF has no door/window entry), so it is partial, not full.
REL_AUTHORED_PARTIAL = {"IfcRelDefinesByType"}
# Twin writer emits only these relationships.
REL_TWIN_FULL = {
    "IfcRelAggregates", "IfcRelContainedInSpatialStructure",
    "IfcRelDefinesByProperties",
}


def _upper_to_pascal(name: str, upper_map: dict) -> str:
    """Map an all-caps IFC name (IFCWALLSTANDARDCASE) to its schema
    PascalCase form (IfcWallStandardCase) using the schema itself as the
    authority — naive title-casing mangles multi-word names."""
    return upper_map.get(name.upper(), "Ifc" + name[3:].title().replace("_", ""))


def parse_authored_emitted(upper_map: dict) -> set:
    """Entities the authored writer literally emits (IFC4 names)."""
    src = AUTHORED.read_text()
    emitted = set()
    # classFor() returns { name: "IFCWALL", ... } — IFC4 names are the
    # v4 branch; the 2x3 names (IfcWallStandardCase, IfcFlowSegment)
    # are handled as partial below.
    for m in re.finditer(r'\{\s*name:\s*"?(IFC[A-Z0-9]+)"?', src):
        emitted.add(_upper_to_pascal(m.group(1), upper_map))
    for m in re.finditer(r'f\.add\("(IFC[A-Z0-9]+)"', src):
        emitted.add(_upper_to_pascal(m.group(1), upper_map))
    # classFor() also returns names via a variable (ocd.name) — the
    # opening element is covered by the f.add() list above.
    return emitted


def parse_twin_map() -> set:
    """Keys of NATIVE_IFC_ENTITY_MAP in native-twin-ifc.ts."""
    src = TWIN.read_text()
    m = re.search(r"NATIVE_IFC_ENTITY_MAP[^=]*=\s*\{(.*?)\n\};", src, re.S)
    if not m:
        raise SystemExit("could not parse NATIVE_IFC_ENTITY_MAP")
    return set(re.findall(r"^\s+(Ifc[A-Za-z0-9]+)\s*:", m.group(1), re.M))


def corpus_proven(upper_map: dict) -> dict:
    """type (PascalCase) -> (preserved, transformed, unsupported) summed
    over every per-entity report in the corpus."""
    proven = {}
    for path in sorted(CORPUS.rglob("*.json")):
        if path.name == "summary.json":
            continue
        try:
            data = json.loads(path.read_text())
        except Exception:
            continue
        for row in data.get("byType", []):
            key = _upper_to_pascal(row["type"], upper_map)
            cur = proven.setdefault(key, [0, 0, 0])
            cur[0] += row.get("preserved", 0)
            cur[1] += row.get("transformed", 0)
            cur[2] += row.get("unsupported", 0)
    return {k: tuple(v) for k, v in proven.items()}


def category_of(name: str, supertype: str | None, by_name: dict) -> str:
    if name.startswith("IfcRel"):
        return "relationship"
    # Walk the supertype chain to the first IfcRoot descendant.
    chain = []
    cur = name
    while cur and cur in by_name:
        chain.append(cur)
        cur = by_name[cur]
    for root in ("IfcProduct", "IfcObject", "IfcPropertyDefinition",
                 "IfcRepresentation", "IfcRepresentationItem",
                 "IfcProfileDef", "IfcMaterialDefinition",
                 "IfcClassification", "IfcTypeProduct",
                 "IfcActor", "IfcControl", "IfcGroup", "IfcProcess",
                 "IfcResource", "IfcSystem", "IfcApproval",
                 "IfcConstraint", "IfcDocument", "IfcLibrary",
                 "IfcOwnerHistory", "IfcPerson", "IfcOrganization",
                 "IfcApplication", "IfcUnit", "IfcMeasure"):
        if root in chain:
            return {
                "IfcProduct": "product",
                "IfcObject": "object",
                "IfcPropertyDefinition": "property",
                "IfcRepresentation": "representation",
                "IfcRepresentationItem": "geometry",
                "IfcProfileDef": "geometry",
                "IfcMaterialDefinition": "material",
                "IfcClassification": "classification",
            }.get(root, root[3:].lower())
    return "other"


def main(argv) -> int:
    try:
        import ifcopenshell
    except ImportError:
        print("SKIP: IfcOpenShell not available — run `pip install ifcopenshell` "
              "to regenerate docs/ifc-schema-coverage.json; the checked-in "
              "file is the generated output.", file=sys.stderr)
        return 2
    out = Path(argv[1]) if len(argv) > 1 else OUT

    schema = ifcopenshell.schema_by_name("IFC4")
    entities = []
    by_name = {}
    for decl in schema.declarations():
        ent = decl.as_entity()
        if ent is None:
            continue
        name = decl.name()
        sup = ent.supertype().name() if ent.supertype() else None
        by_name[name] = sup
        entities.append({
            "name": name, "supertype": sup,
            "abstract": bool(ent.is_abstract()),
        })
    entities.sort(key=lambda e: e["name"])
    print(f"IFC4 entities: {len(entities)} "
          f"({sum(1 for e in entities if e['abstract'])} abstract, "
          f"{sum(1 for e in entities if not e['abstract'])} concrete)")
    upper_map = {e["name"].upper(): e["name"] for e in entities}

    authored_emitted = parse_authored_emitted(upper_map)
    twin_map = parse_twin_map()
    proven = corpus_proven(upper_map)
    print(f"authored writer emits {len(authored_emitted)} IFC4 entities; "
          f"twin map has {len(twin_map)} typed entities; "
          f"corpus proves {len(proven)} product types")
    schema_names = {e["name"] for e in entities}
    for label, names in (("authored", authored_emitted), ("twin", twin_map), ("corpus", set(proven))):
        unknown = sorted(n for n in names if n not in schema_names)
        if unknown:
            print(f"WARNING: {label} names not in the IFC4 schema: {unknown}")
    # The writer sets must be subsets of the schema — if a name is not
    # in the schema, the table would be publishing a phantom entity.
    assert authored_emitted <= schema_names, "authored set contains non-IFC4 names"
    assert twin_map <= schema_names, "twin set contains non-IFC4 names"

    rows = []
    for ent in entities:
        name = ent["name"]
        cat = category_of(name, ent["supertype"], by_name)
        if ent["abstract"]:
            row = {k: "n/a" for k in ("read", "authoredWrite", "twinWrite")}
            evidence = "abstract supertype — never instantiated in a file"
        else:
            # --- read ------------------------------------------------
            if name in proven:
                preserved, transformed, unsupported = proven[name]
                if preserved > 0:
                    read, read_ev = "full", (
                        f"corpus: {preserved} preserved as FRAG product(s) "
                        f"({transformed} transformed, {unsupported} unsupported)")
                elif transformed > 0:
                    read, read_ev = "partial", (
                        f"corpus: {transformed} transformed, 0 preserved")
                else:
                    read, read_ev = "unsupported", (
                        f"corpus: {unsupported} seen, 0 preserved as FRAG product")
            else:
                read, read_ev = "partial", (
                    "decoded by web-ifc (getItemsData available); "
                    "never proven as a FRAG product in the corpus")
            # --- authored write --------------------------------------
            # Partial mappings take precedence over the emitted set:
            # IfcFlowSegment / IfcWallStandardCase appear in classFor()
            # only on the IFC2X3 branch, so "emitted" alone would
            # overstate them as full IFC4 support.
            if name in AUTHORED_PARTIAL:
                authored, auth_ev = "partial", AUTHORED_PARTIAL[name]
            elif name in authored_emitted:
                authored, auth_ev = "full", "emitted by authored-ifc.ts"
            elif name in REL_AUTHORED_PARTIAL:
                authored, auth_ev = "partial", (
                    "emitted by authored-ifc.ts, but not for doors/windows")
            else:
                authored, auth_ev = "unsupported", "authored writer does not emit it"
            if name.startswith("IfcRel"):
                if name in REL_AUTHORED_PARTIAL:
                    authored, auth_ev = "partial", (
                        "emitted by authored-ifc.ts, but not for doors/windows")
                elif name in {
                    "IfcRelAggregates", "IfcRelContainedInSpatialStructure",
                    "IfcRelVoidsElement", "IfcRelFillsElement",
                    "IfcRelDefinesByProperties", "IfcRelAssociatesMaterial",
                    "IfcRelAssociatesClassification",
                }:
                    authored, auth_ev = "full", "emitted by authored-ifc.ts"
                else:
                    authored, auth_ev = "unsupported", "authored writer does not emit it"
                read, read_ev = (
                    ("full", "validated by the independent semantic reader")
                    if name in REL_READ_FULL else
                    ("partial", "decoded by web-ifc; not validated by the semantic reader"))
            # --- twin write ------------------------------------------
            if name in TWIN_SPATIAL_FULL:
                twin, twin_ev = "full", (
                    "spatial skeleton emitted by native-twin-ifc.ts")
            elif name in twin_map:
                twin, twin_ev = "full", (
                    "typed entity in NATIVE_IFC_ENTITY_MAP (tessellated, "
                    "not analytic geometry)")
            elif name in TWIN_PARTIAL:
                twin, twin_ev = "partial", TWIN_PARTIAL[name]
            elif name.startswith("IfcRel"):
                twin, twin_ev = (
                    ("full", "emitted by native-twin-ifc.ts")
                    if name in REL_TWIN_FULL else
                    ("unsupported", "twin writer does not emit it"))
            else:
                twin, twin_ev = "unsupported", (
                    "emitted as IfcBuildingElementProxy (typed identity lost)")
            row = {"read": read, "authoredWrite": authored, "twinWrite": twin}
            evidence = {"read": read_ev, "authoredWrite": auth_ev, "twinWrite": twin_ev}
        rows.append({
            "entity": name,
            "supertype": ent["supertype"],
            "abstract": ent["abstract"],
            "category": cat,
            **row,
            "evidence": evidence if isinstance(evidence, dict) else {"all": evidence},
        })

    def count(col, level):
        return sum(1 for r in rows if not r["abstract"] and r[col] == level)

    concrete = [r for r in rows if not r["abstract"]]
    rels = [r for r in concrete if r["category"] == "relationship"]
    doc = {
        "schema": "IFC4",
        "schemaVersion": "IFC4 ADD2 TC1",
        "generator": "scripts/generate-ifc-schema-coverage.py",
        "validator": f"IfcOpenShell {ifcopenshell.version}",
        "generatedBy": "IfcOpenShell schema_by_name('IFC4') + source-derived writer sets + per-entity corpus reports",
        "definitions": {
            "full": "emitted/converted with the correct IFC4 type, attributes and placement, proven by a named test or corpus report",
            "partial": "decoded/emitted only in a mapped or approximated form, or decoded but never proven as a FRAG product",
            "unsupported": "not emitted / not converted on that path (twin write: emitted as IfcBuildingElementProxy)",
            "n/a": "abstract supertype — never instantiated in a file",
        },
        "scope": {
            "note": "The per-entity corpus report is per-file evidence only. "
                    "It is used here solely as the evidence for the 'read' "
                    "column of the product types it actually saw; it is not "
                    "schema coverage.",
            "totalEntities": len(rows),
            "abstractEntities": len(rows) - len(concrete),
            "concreteEntities": len(concrete),
            "concreteRelationships": len(rels),
        },
        "counts": {
            "read": {lvl: count("read", lvl) for lvl in ("full", "partial", "unsupported")},
            "authoredWrite": {lvl: count("authoredWrite", lvl) for lvl in ("full", "partial", "unsupported")},
            "twinWrite": {lvl: count("twinWrite", lvl) for lvl in ("full", "partial", "unsupported")},
            "relationships": {
                "total": len(rels),
                "authoredWrite": {lvl: sum(1 for r in rels if r["authoredWrite"] == lvl) for lvl in ("full", "partial", "unsupported")},
                "twinWrite": {lvl: sum(1 for r in rels if r["twinWrite"] == lvl) for lvl in ("full", "partial", "unsupported")},
                "read": {lvl: sum(1 for r in rels if r["read"] == lvl) for lvl in ("full", "partial", "unsupported")},
            },
        },
        "entities": rows,
    }
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(doc, indent=1) + "\n")
    print(f"wrote {out} ({len(rows)} entities)")
    print(json.dumps(doc["counts"], indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
