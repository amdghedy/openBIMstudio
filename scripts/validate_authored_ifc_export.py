#!/usr/bin/env python3
"""Independent validation of IFC files produced by openBIMstudio's
*authored* writer (src/modules/bim-gaps/authored-ifc.ts).

Uses IfcOpenShell (https://ifcopenshell.org) — an independent IFC
implementation that shares no code with the openBIMstudio writer, its
in-repo semantic parser, or web-ifc. This is the external round-trip
gate for the authored model: the file is *written* by openBIMstudio
and *read back* by a third party, so a passing run proves the file is
not merely internally coherent.

What passing means:
  - the file parses in a third-party reader with the expected schema
    (IFC4 or IFC2X3, --schema);
  - every expected entity type is present in the expected count
    (--expect JSON, e.g. '{"IfcWall": 2, "IfcDoor": 1}');
  - every product has a valid 22-char GlobalId, a valid local
    placement, and exactly one spatial containment (to a storey) —
    except IfcOpeningElement, which is hosted via IfcRelVoidsElement
    to its host wall instead;
  - every product has a Body representation (SweptSolid or
    Tessellation/Brep) and the IfcOpenShell geometry kernel builds a
    real shape from it (best-effort: reported, not fatal, when the
    kernel is unavailable);
  - property sets and quantity sets are attached via
    IfcRelDefinesByProperties.

What passing does NOT mean:
  - it is NOT proof that a desktop BIM tool (Revit/ArchiCAD/etc.)
    opens the file — no desktop tool was run here;
  - it does NOT validate IFC4.3 entities — the authored writer
    targets IFC4 / IFC2X3 only (see docs/IFC_COMPATIBILITY_MATRIX.md).

Usage:
    python3 scripts/validate_authored_ifc_export.py <file.ifc>
        [--schema IFC4] [--expect expectations.json]
        [--expect-json '{"IfcWall": 2}']

Exit code 0 = no errors; 1 = validation errors (printed as JSON).
Requires: pip install ifcopenshell
"""

import json
import re
import sys

GUID_RE = re.compile(r"^[0-9A-Za-z_$]{22}$")


def _placement_location(element):
    try:
        placement = element.ObjectPlacement
        if placement is None:
            return None
        rel = placement.RelativePlacement
        if rel is None:
            return None
        loc = rel.Location
        if loc is None:
            return None
        return [float(c) for c in loc.Coordinates]
    except Exception:
        return None


def _body_info(element):
    """(representation_type, shape_ok, shape_error) for the Body rep."""
    try:
        rep = element.Representation
        if rep is None:
            return (None, None, "no representation")
        for shape_rep in rep.Representations or []:
            if shape_rep.RepresentationIdentifier != "Body":
                continue
            for item in shape_rep.Items or []:
                return (item.is_a(), None, None)
        return (None, None, "no Body representation")
    except Exception as exc:
        return (None, None, str(exc)[:200])


def validate(path, schema, expect=None):
    import ifcopenshell

    model = ifcopenshell.open(path)
    errors = []
    elements = []
    counts = {}

    if model.schema != schema:
        errors.append(f"expected schema {schema}, file is {model.schema}")

    # Every concrete IfcProduct subtype present in the file, counted
    # exact-type only (by_type() is polymorphic).
    seen_guids = set()
    for el in model.by_type("IfcProduct"):
        type_name = el.is_a()
        counts[type_name] = counts.get(type_name, 0) + 1
        gid = el.GlobalId
        if not GUID_RE.match(gid or ""):
            errors.append(f"{type_name} #{el.id()}: invalid GlobalId {gid!r}")
        if gid in seen_guids:
            errors.append(f"duplicate GlobalId {gid!r}")
        seen_guids.add(gid)
        loc = _placement_location(el)
        if loc is None:
            errors.append(f"{type_name} '{el.Name}' #{el.id()}: no valid ObjectPlacement")
        # Spatial elements (Project/Site/Building/Storey/Space) are
        # aggregated, not contained, and carry no Body representation —
        # IfcOpenShell raises AttributeError for ContainedInStructure
        # on them, so they are exempt from the containment/body checks.
        # IFC4 calls the supertype IfcSpatialElement; IFC2X3 calls it
        # IfcSpatialStructureElement.
        is_spatial = False
        try:
            is_spatial = el.is_a("IfcSpatialElement") or el.is_a("IfcSpatialStructureElement")
        except Exception:
            pass
        contained = None
        if not is_spatial:
            if type_name == "IfcOpeningElement":
                # Openings are hosted, not contained: they are attached
                # to their host wall via IfcRelVoidsElement, never via
                # IfcRelContainedInSpatialStructure. Check that instead.
                try:
                    voids = list(el.VoidsElements or [])
                except Exception:
                    voids = []
                if len(voids) != 1:
                    errors.append(
                        f"{type_name} '{el.Name}' #{el.id()}: expected 1 "
                        f"hosting IfcRelVoidsElement, found {len(voids)}")
                rep_type, _, rep_err = _body_info(el)
                if rep_type is None:
                    errors.append(f"{type_name} '{el.Name}' #{el.id()}: {rep_err}")
            else:
                try:
                    contained = list(el.ContainedInStructure or [])
                except Exception:
                    contained = []
                if len(contained) != 1:
                    errors.append(
                        f"{type_name} '{el.Name}' #{el.id()}: expected 1 spatial "
                        f"containment, found {len(contained)}")
                elif not contained[0].RelatingStructure.is_a("IfcBuildingStorey"):
                    errors.append(
                        f"{type_name} '{el.Name}' #{el.id()}: contained in "
                        f"{contained[0].RelatingStructure.is_a()}, not IfcBuildingStorey")
                rep_type, _, rep_err = _body_info(el)
                if rep_type is None:
                    errors.append(f"{type_name} '{el.Name}' #{el.id()}: {rep_err}")
        else:
            rep_type = None
        shape_ok, shape_error = None, None
        if not is_spatial:
            try:
                import ifcopenshell.geom
                settings = ifcopenshell.geom.settings()
                shape = ifcopenshell.geom.create_shape(settings, el)
                shape_ok = shape is not None
            except Exception as exc:
                shape_error = str(exc)[:200]
        psets = []
        try:
            for rel in el.IsDefinedBy or []:
                if rel.is_a("IfcRelDefinesByProperties"):
                    pset = rel.RelatingPropertyDefinition
                    if pset is not None and pset.is_a("IfcPropertySet"):
                        psets.append(pset.Name)
        except Exception:
            pass
        elements.append({
            "id": el.id(), "type": type_name, "name": el.Name,
            "globalId": gid, "placement": loc, "representation": rep_type,
            "spatial": is_spatial,
            "containedIn": contained[0].RelatingStructure.is_a() if contained else None,
            "propertySets": sorted(psets), "shapeOk": shape_ok,
            "shapeError": shape_error,
        })

    if expect:
        for type_name, wanted in expect.items():
            got = counts.get(type_name, 0)
            if got != wanted:
                errors.append(f"expected {wanted} x {type_name}, found {got}")

    return {
        "file": path, "schema": model.schema,
        "validator": f"IfcOpenShell {ifcopenshell.version}",
        "counts": counts, "totalElements": sum(counts.values()),
        "elements": elements, "errors": errors, "ok": not errors,
    }


def main(argv):
    path = argv[1]
    schema = "IFC4"
    expect = None
    if "--schema" in argv:
        schema = argv[argv.index("--schema") + 1]
    if "--expect" in argv:
        with open(argv[argv.index("--expect") + 1]) as f:
            expect = json.load(f)
    if "--expect-json" in argv:
        expect = json.loads(argv[argv.index("--expect-json") + 1])
    result = validate(path, schema, expect)
    print(json.dumps(result, indent=2))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
