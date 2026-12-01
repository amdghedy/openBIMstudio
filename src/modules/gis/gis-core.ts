/**
 * Site-context readers: GeoJSON and ESRI Shapefile (.shp, optional .dbf). Pure TypeScript, no DOM, no dependencies.
 *
 * Coordinates: if every x is within ±180 and every y within ±90 the data is treated as WGS84 longitude/latitude
 * and projected to local metres with an equirectangular approximation about the layer centre (error grows with
 * extent; fine for a site, not for survey work). Anything else is assumed to be in a projected CRS already in
 * metres (the .prj file is NOT read) and is only re-centred. Both cases are reported in `crsNote`.
 * Output axes follow the app: x = east, z = north (y is up and left to the caller).
 */
export type GisKind = "point" | "line" | "polygon";
export interface GisFeature { kind: GisKind; /** parts (lines) or rings (polygons) or single-point lists, as [x,y] pairs in source units */ parts: number[][][]; props: Record<string, string | number | boolean | null> }
export interface GisLayer { name: string; features: GisFeature[]; warnings: string[] }
export interface LocalFeature { kind: GisKind; parts: Array<Array<[number, number]>>; props: GisFeature["props"] }
export interface LocalLayer { name: string; features: LocalFeature[]; warnings: string[]; crsNote: string; origin: { x: number; y: number }; geographic: boolean; widthM: number; heightM: number }

import { parseCrs, isCrs, crsCaveats, geographicCrs, reprojectPoint, crsEqual, sameProjection, reprojectionSupported, type Crs } from "./crs";
import { safeLoad, GeoJsonSchema } from "../../core/safeLoad";
import { worldToModel, surveyToModel, baseSurveyIsSet, resolveProjectCrs, type CoordinateSystemSetup } from "./point-coordinate-system";
import { UNIT_TO_METRE } from "../export/ifc-georef";

/* ───────────────────────────── GeoJSON ───────────────────────────── */

/**
 * Bounds for a GeoJSON import (issue #90). The file is JSON.parsed, so the
 * size / depth / node limits are enforced by safeLoad BEFORE the walker runs;
 * the feature / vertex caps stop a hostile-but-valid file from building an
 * unbounded scene (the shapefile reader uses the same 5M-vertex ceiling).
 */
export const GEOJSON_MAX_BYTES = 20 * 1024 * 1024;
export const GEOJSON_MAX_DEPTH = 32;
export const GEOJSON_MAX_NODES = 2_000_000;
export const GEOJSON_MAX_FEATURES = 100_000;
export const GEOJSON_MAX_VERTICES = 5_000_000;

/**
 * Parse already-validated GeoJSON text through the shared safeLoad pipeline:
 * size, JSON syntax and nesting/complexity are bounded before the document
 * is walked. Error messages keep the pre-existing wording ("Not valid JSON",
 * "Not GeoJSON") so callers and tests do not change.
 */
export function parseGeoJson(text: string, name = "GeoJSON"): GisLayer {
  const cleaned = text.replace(/^﻿/, "");
  const loaded = safeLoad("GeoJSON", cleaned, GeoJsonSchema, GEOJSON_MAX_BYTES,
    { maxDepth: GEOJSON_MAX_DEPTH, maxNodes: GEOJSON_MAX_NODES });
  if (!loaded.ok) {
    const detail = loaded.error.issues.join("; ");
    if (loaded.error.stage === "size") throw new Error(`GeoJSON exceeds the ${GEOJSON_MAX_BYTES / 1024 / 1024} MB import limit.`);
    if (loaded.error.stage === "parse") throw new Error("Not valid JSON: " + detail);
    if (loaded.error.stage === "complexity") throw new Error("GeoJSON is too deeply nested or too large to import safely: " + detail);
    throw new Error("Not GeoJSON: expected a FeatureCollection, Feature or geometry object. " + detail);
  }
  return parseGeoJsonDoc(loaded.value, name);
}

/** Walk a parsed GeoJSON document into features. Pure; no I/O, no re-parse. */
export function parseGeoJsonDoc(doc: unknown, name = "GeoJSON"): GisLayer {
  const warnings: string[] = [];
  const features: GisFeature[] = [];
  let unsupported = 0;
  let totalVertices = 0;
  let stopped = false;
  const stop = (why: string) => { if (!stopped) { stopped = true; warnings.push(why); } };
  const pt = (c: unknown): number[] | null => (Array.isArray(c) && c.length >= 2 && Number.isFinite(+c[0]) && Number.isFinite(+c[1]) ? [+c[0], +c[1]] : null);
  const line = (c: unknown): number[][] => (Array.isArray(c) ? (c.map(pt).filter(Boolean) as number[][]) : []);
  const push = (kind: GisKind, parts: number[][][], props: GisFeature["props"]): void => {
    if (stopped) return;
    const verts = parts.reduce((s, p) => s + p.length, 0);
    if (features.length >= GEOJSON_MAX_FEATURES) { stop(`Stopped after ${GEOJSON_MAX_FEATURES.toLocaleString()} features.`); return; }
    if (totalVertices + verts > GEOJSON_MAX_VERTICES) { stop(`Stopped after ${GEOJSON_MAX_VERTICES.toLocaleString()} vertices.`); return; }
    totalVertices += verts;
    features.push({ kind, parts, props });
  };
  const add = (g: any, props: GisFeature["props"], depth = 0) => {
    if (stopped) return;
    if (!g || typeof g !== "object" || depth > 8) { unsupported++; return; }
    switch (g.type) {
      case "Point": { const p = pt(g.coordinates); if (p) push("point", [[p]], props); break; }
      case "MultiPoint": { const l = line(g.coordinates); if (l.length) push("point", [l], props); break; }
      case "LineString": { const l = line(g.coordinates); if (l.length > 1) push("line", [l], props); break; }
      case "MultiLineString": { const p = (g.coordinates ?? []).map(line).filter((l: number[][]) => l.length > 1); if (p.length) push("line", p, props); break; }
      case "Polygon": { const p = (g.coordinates ?? []).map(line).filter((l: number[][]) => l.length > 2); if (p.length) push("polygon", p, props); break; }
      case "MultiPolygon": { const p = (g.coordinates ?? []).flatMap((poly: unknown[]) => poly.map(line)).filter((l: number[][]) => l.length > 2); if (p.length) push("polygon", p, props); break; }
      case "GeometryCollection": for (const sub of g.geometries ?? []) add(sub, props, depth + 1); break;
      default: unsupported++;
    }
  };
  const clean = (p: any): GisFeature["props"] => {
    const o: GisFeature["props"] = {};
    if (p && typeof p === "object") for (const [k, v] of Object.entries(p)) o[k] = v == null || typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? (v as any) : JSON.stringify(v);
    return o;
  };
  const d: any = doc;
  if (d?.type === "FeatureCollection" && Array.isArray(d.features)) for (const f of d.features) add(f?.geometry, clean(f?.properties));
  else if (d?.type === "Feature") add(d.geometry, clean(d.properties));
  else if (d && typeof d === "object" && typeof d.type === "string") add(d, {});
  else throw new Error("Not GeoJSON: expected a FeatureCollection, Feature or geometry.");
  if (unsupported) warnings.push(`${unsupported} feature(s) had missing or unsupported geometry and were skipped.`);
  if (d?.crs) warnings.push("The file declares a CRS; GeoJSON should be WGS84 and the declaration is ignored.");
  return { name, features, warnings };
}

/* ───────────────────────────── DBF ───────────────────────────── */

export function parseDbf(buf: ArrayBuffer): Array<Record<string, string | number | boolean | null>> {
  const dv = new DataView(buf);
  if (buf.byteLength < 33) return [];
  const n = dv.getUint32(4, true), headLen = dv.getUint16(8, true), recLen = dv.getUint16(10, true);
  const fields: Array<{ name: string; type: string; len: number }> = [];
  const dec = new TextDecoder("utf-8", { fatal: false });
  for (let o = 32; o + 32 <= headLen && dv.getUint8(o) !== 0x0d; o += 32) {
    const nameBytes = new Uint8Array(buf, o, 11);
    const z = nameBytes.indexOf(0);
    fields.push({ name: dec.decode(nameBytes.subarray(0, z < 0 ? 11 : z)).trim(), type: String.fromCharCode(dv.getUint8(o + 11)), len: dv.getUint8(o + 16) });
  }
  const rows: Array<Record<string, string | number | boolean | null>> = [];
  for (let i = 0; i < n; i++) {
    const base = headLen + i * recLen;
    if (base + recLen > buf.byteLength) break;
    const row: Record<string, string | number | boolean | null> = {};
    let off = base + 1;
    for (const f of fields) {
      const s = dec.decode(new Uint8Array(buf, off, f.len)).trim();
      off += f.len;
      row[f.name] = f.type === "N" || f.type === "F" ? (s === "" || !Number.isFinite(+s) ? null : +s) : f.type === "L" ? (/^[TtYy]$/.test(s) ? true : /^[FfNn]$/.test(s) ? false : null) : s;
    }
    rows.push(row);
  }
  return rows;
}

/* ───────────────────────────── Shapefile ───────────────────────────── */

export function parseShapefile(shp: ArrayBuffer, dbf?: ArrayBuffer, name = "Shapefile"): GisLayer {
  const warnings: string[] = [];
  if (shp.byteLength < 100) throw new Error("Too small to be a .shp file.");
  const dv = new DataView(shp);
  if (dv.getInt32(0, false) !== 9994) throw new Error("Not an ESRI shapefile (bad file code).");
  const attrs = dbf ? parseDbf(dbf) : [];
  const features: GisFeature[] = [];
  let off = 100, rec = 0, unsupported = 0;
  const maxPoints = 5_000_000;
  let total = 0;
  while (off + 12 <= shp.byteLength) {
    const lenBytes = dv.getInt32(off + 4, false) * 2;
    const body = off + 8;
    if (lenBytes < 4 || body + lenBytes > shp.byteLength) { warnings.push("The file ends in a truncated record; the rest was ignored."); break; }
    const type = dv.getInt32(body, true);
    const props = attrs[rec] ?? {};
    rec++;
    off = body + lenBytes;
    if (type === 0) continue; // null shape

    const kindCode = type > 20 ? type - 20 : type > 10 ? type - 10 : type;
    try {
      if (kindCode === 1) {
        features.push({ kind: "point", parts: [[[dv.getFloat64(body + 4, true), dv.getFloat64(body + 12, true)]]], props });
        total++;
      } else if (kindCode === 8) {
        const np = dv.getInt32(body + 36, true);
        const pts: number[][] = [];
        for (let i = 0; i < np; i++) pts.push([dv.getFloat64(body + 40 + i * 16, true), dv.getFloat64(body + 48 + i * 16, true)]);
        total += np; features.push({ kind: "point", parts: [pts], props });
      } else if (kindCode === 3 || kindCode === 5) {
        const nParts = dv.getInt32(body + 36, true), np = dv.getInt32(body + 40, true);
        if (nParts < 0 || np < 0 || 44 + nParts * 4 + np * 16 > lenBytes) throw new Error("bad counts");
        total += np;
        if (total > maxPoints) { warnings.push(`Stopped after ${maxPoints.toLocaleString()} vertices.`); break; }
        const starts: number[] = [];
        for (let i = 0; i < nParts; i++) starts.push(dv.getInt32(body + 44 + i * 4, true));
        const ptsOff = body + 44 + nParts * 4;
        const parts: number[][][] = [];
        for (let p = 0; p < nParts; p++) {
          const a = starts[p], b = p + 1 < nParts ? starts[p + 1] : np;
          const pts: number[][] = [];
          for (let i = a; i < b; i++) pts.push([dv.getFloat64(ptsOff + i * 16, true), dv.getFloat64(ptsOff + i * 16 + 8, true)]);
          if (pts.length > (kindCode === 5 ? 2 : 1)) parts.push(pts);
        }
        if (parts.length) features.push({ kind: kindCode === 5 ? "polygon" : "line", parts, props });
      } else unsupported++;
    } catch { unsupported++; }
  }
  if (off < shp.byteLength && off + 12 > shp.byteLength && !warnings.some((w) => /truncated/.test(w))) warnings.push("The file ends in a truncated record; the rest was ignored.");
  if (unsupported) warnings.push(`${unsupported} record(s) had an unsupported shape type (e.g. MultiPatch) or were malformed and were skipped.`);
  if (!dbf) warnings.push("No .dbf file was provided with it, so features have no attributes.");
  else if (attrs.length !== rec) warnings.push(`The .dbf has ${attrs.length} rows but the .shp has ${rec} records; attributes may not line up.`);
  return { name, features, warnings };
}

/* ───────────────────────────── projection ───────────────────────────── */

const R = 6_378_137;

/** Convert a layer to local metres (x east, y north) centred on its bounding box. */
export function toLocal(layer: GisLayer, origin?: { x: number; y: number }, prjText?: string): LocalLayer {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const f of layer.features) for (const p of f.parts) for (const [x, y] of p) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  if (!Number.isFinite(minX)) return { name: layer.name, features: [], warnings: [...layer.warnings, "The file has no usable geometry."], crsNote: "", origin: { x: 0, y: 0 }, geographic: false, widthM: 0, heightM: 0 };
  // A .prj, when present and readable, decides what the coordinates are; only without one is it guessed from their range.
  let crs: Crs | undefined, prjProblem = "";
  if (prjText !== undefined) { const c = parseCrs(prjText); if (isCrs(c)) crs = c; else prjProblem = c.error; }
  const inRange = minX >= -180 && maxX <= 180 && minY >= -90 && maxY <= 90;
  const geographic = crs ? crs.kind === "geographic" && inRange : inRange;
  const scale = crs && crs.kind === "projected" ? crs.unit.toMetre : 1;
  const o = origin ?? { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
  const k = Math.cos((o.y * Math.PI) / 180);
  const conv = geographic
    ? ([x, y]: number[]): [number, number] => [((x - o.x) * Math.PI / 180) * R * k, ((y - o.y) * Math.PI / 180) * R]
    : ([x, y]: number[]): [number, number] => [(x - o.x) * scale, (y - o.y) * scale];
  let warnings: string[];
  const features = layer.features.map((f) => ({ kind: f.kind, parts: f.parts.map((p) => p.map(conv)), props: f.props }));
  let crsNote: string;
  if (crs && crs.kind === "projected") {
    crsNote = `Coordinate system from the .prj: ${crs.name}, unit ${crs.unit.name} (×${+crs.unit.toMetre.toFixed(10)} to metres) — converted to metres and re-centred.`;
  } else if (crs && geographic) {
    crsNote = `Coordinate system from the .prj: ${crs.name} (geographic). Projected to local metres about (${o.x.toFixed(5)}, ${o.y.toFixed(5)}) with an equirectangular approximation.`;
  } else if (crs) {
    crsNote = `The .prj says "${crs.name}" (geographic) but the coordinates are outside lon/lat range, so they are assumed to be metres and only re-centred — units NOT verified.`;
  } else if (geographic) {
    crsNote = `${prjProblem ? `The .prj could not be used (${prjProblem}). ` : ""}Treated as WGS84 lon/lat and projected to local metres about (${o.x.toFixed(5)}, ${o.y.toFixed(5)}) with an equirectangular approximation.`;
  } else {
    crsNote = `${prjProblem ? `The .prj could not be used (${prjProblem}). ` : ""}Coordinates are outside lon/lat range, so they are assumed to be projected metres already; only re-centred. ${prjText === undefined ? "No .prj file was provided" : "The coordinate system was not read"}, so units and CRS are NOT verified — a drawing in feet would be ${(1 / 0.3048).toFixed(2)}× too large.`;
  }
  if (crs) warnings = [...layer.warnings, ...crsCaveats(crs)]; else warnings = layer.warnings;
  const widthM = geographic ? ((maxX - minX) * Math.PI / 180) * R * k : (maxX - minX) * scale;
  const heightM = geographic ? ((maxY - minY) * Math.PI / 180) * R : (maxY - minY) * scale;
  return { name: layer.name, features, warnings, crsNote, origin: o, geographic, widthM, heightM };
}

/* ───────────────────────────── georeferenced placement ───────────────────────────── */

/**
 * Place a layer at its true model position instead of centring it on its
 * own bounding box (what toLocal does). Feature coordinates are converted
 * with the point-coordinate-system inverses, so a GIS feature and a model
 * point that share a map position line up in the view.
 *
 * Reprojection: when the file's CRS differs from the project's map CRS
 * (the georeference's EPSG code, or the supplied CRS WKT), the file's
 * coordinates are reprojected into the project CRS first, via lon/lat,
 * using the pure-TS maths in crs.ts — no datum shift, no vertical datum.
 * When the two CRSs match, nothing changes. When either CRS is unknown
 * or its projection is not implemented, the file is placed as if it were
 * in the project CRS (the old behaviour) and the crsNote — and a warning
 * — says so plainly, naming both CRSs, instead of silently placing it
 * in the wrong spot.
 *
 * Throws when the layer cannot be placed (no project coordinate system
 * and no base/survey point; no usable CRS for lon/lat; invalid setup).
 * The layer is drawn flat on the ground plane, so heights are discarded:
 * every converted point is placed at model y = 0 and only its (x, z)
 * — east and north — are kept.
 */
export function toModel(layer: GisLayer, setup: CoordinateSystemSetup, prjText?: string): LocalLayer {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const f of layer.features) for (const p of f.parts) for (const [x, y] of p) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  if (!Number.isFinite(minX)) return { name: layer.name, features: [], warnings: [...layer.warnings, "The file has no usable geometry."], crsNote: "", origin: { x: 0, y: 0 }, geographic: false, widthM: 0, heightM: 0 };
  if (!setup.georef && !baseSurveyIsSet(setup)) {
    throw new Error("No project coordinate system or Project Base Point / Survey Point is set, so the layer cannot be placed at its true model position.");
  }
  let crs: Crs | undefined, prjProblem = "";
  if (prjText !== undefined) { const c = parseCrs(prjText); if (isCrs(c)) crs = c; else prjProblem = c.error; }
  const inRange = minX >= -180 && maxX <= 180 && minY >= -90 && maxY <= 90;
  const geographic = crs ? crs.kind === "geographic" && inRange : inRange;
  // The file's CRS: from the .prj when present; otherwise WGS84 lon/lat
  // when the coordinates look geographic (the GeoJSON convention);
  // otherwise unknown — a projected file without a .prj cannot be
  // reprojected, because there is nothing to reproject from.
  const sourceCrs: Crs | undefined = crs ?? (inRange ? geographicCrs() : undefined);
  const projectCrs = resolveProjectCrs(setup);
  const targetCrs = projectCrs.crs ?? undefined;
  type Reproj =
    | { kind: "same"; unitOnly?: boolean }
    | { kind: "reprojected" }
    | { kind: "unsupported"; reason: string }
    | { kind: "none"; reason: string };
  let reproj: Reproj;
  if (!sourceCrs) {
    reproj = { kind: "none", reason: "the file CRS is unknown (no usable .prj and coordinates outside lon/lat range)" };
  } else if (!targetCrs) {
    reproj = { kind: "none", reason: `the project CRS could not be determined (${projectCrs.error ?? "no CRS WKT or usable EPSG code"})` };
  } else if (crsEqual(sourceCrs, targetCrs)) {
    reproj = { kind: "same" };
  } else if (sameProjection(sourceCrs, targetCrs)) {
    // Same projection, different linear unit: coordinates differ only by
    // a unit scaling, so no lon/lat round trip (which would misread the
    // false easting, stored in metres) — just convert the unit.
    reproj = { kind: "same", unitOnly: true };
  } else if (!reprojectionSupported(sourceCrs)) {
    reproj = { kind: "unsupported", reason: `the file CRS "${sourceCrs.name}" uses ${sourceCrs.methodName ?? "an unsupported projection"} which is not implemented` };
  } else if (!reprojectionSupported(targetCrs)) {
    reproj = { kind: "unsupported", reason: `the project CRS "${targetCrs.name}" uses ${targetCrs.methodName ?? "an unsupported projection"} which is not implemented` };
  } else {
    reproj = { kind: "reprojected" };
  }
  // After reprojection (or when the CRSs match) the coordinates are in the
  // project CRS; otherwise they stay in the file's own CRS. surveyToModel
  // expects E/N in the Georef's unit when a georeference is present, and
  // in metres for the base/survey route — convert from whichever unit the
  // coordinates are in first.
  const surveyUnitToM = setup.georef ? UNIT_TO_METRE[setup.georef.unit] : 1;
  const inProjectCrs = reproj.kind === "same" || reproj.kind === "reprojected";
  const targetGeographic = inProjectCrs ? targetCrs?.kind === "geographic" : geographic;
  // Coordinates are in the project CRS's unit after reprojection; in the
  // file's own unit when the CRSs match (including a unit-only difference).
  const convUnitToM = reproj.kind === "reprojected"
    ? (targetCrs?.unit.toMetre ?? 1)
    : reproj.kind === "same" && reproj.unitOnly
      ? (sourceCrs?.unit.toMetre ?? 1)
      : inProjectCrs
        ? (targetCrs?.unit.toMetre ?? 1)
        : (crs && crs.kind === "projected" ? crs.unit.toMetre : 1);
  const conv = ([x, y]: [number, number]): [number, number] => {
    let px = x, py = y;
    if (reproj.kind === "reprojected" && sourceCrs && targetCrs) {
      const r = reprojectPoint(sourceCrs, targetCrs, x, y);
      px = r.x; py = r.y;
    }
    if (targetGeographic) {
      const m = worldToModel(setup, px, py, 0);
      return [m[0], m[2]];
    }
    const m = surveyToModel(setup, (px * convUnitToM) / surveyUnitToM, (py * convUnitToM) / surveyUnitToM, 0);
    return [m[0], m[2]];
  };
  // Points in a layer are always [x, y] pairs (the parsers enforce it),
  // so the tuple cast is safe.
  const features = layer.features.map((f) => ({ kind: f.kind, parts: f.parts.map((p) => p.map((pt) => conv(pt as [number, number]))), props: f.props }));
  const centre = conv([(minX + maxX) / 2, (minY + maxY) / 2]);
  let loX = Infinity, hiX = -Infinity, loZ = Infinity, hiZ = -Infinity;
  for (const f of features) for (const p of f.parts) for (const [x, z] of p) { if (x < loX) loX = x; if (x > hiX) hiX = x; if (z < loZ) loZ = z; if (z > hiZ) hiZ = z; }
  const widthM = Number.isFinite(loX) ? hiX - loX : 0;
  const heightM = Number.isFinite(loZ) ? hiZ - loZ : 0;
  const mapName = setup.georef ? setup.georef.crsName : "the Project Base Point / Survey Point";
  const fileCrsText = crs
    ? `File CRS from the .prj: ${crs.name}, unit ${crs.unit.name}. `
    : prjProblem
      ? `The .prj could not be used (${prjProblem}). `
      : "No .prj file was provided, so the coordinates were read as " + (geographic ? "WGS84 lon/lat. " : "projected metres in the project's map CRS. ");
  const reprojText = reproj.kind === "same"
    ? reproj.unitOnly
      ? `No reprojection was needed — the file uses the same projection as the project CRS (${targetCrs?.name}); only its unit (${sourceCrs?.unit.name}) was converted to ${targetCrs?.unit.name}.`
      : `No reprojection was needed — the file CRS matches the project CRS (${targetCrs?.name}).`
    : reproj.kind === "reprojected"
      ? `Reprojected from ${sourceCrs?.name} to ${targetCrs?.name}.`
      : reproj.kind === "unsupported"
        ? `Could not be reprojected (${reproj.reason}). The file was placed as if it were in the project CRS, so it may be in the wrong spot.`
        : `No reprojection was attempted (${reproj.reason}); the file is assumed to be in the project's map coordinate system.`;
  const crsNote = `Placed at its true model position using the project coordinate system (${mapName}). ${fileCrsText}${reprojText}`;
  const warnings = Array.from(new Set([
    ...layer.warnings,
    ...(crs ? crsCaveats(crs) : []),
    ...(inProjectCrs && targetCrs ? crsCaveats(targetCrs) : []),
    ...(reproj.kind === "unsupported" ? [`Could not be reprojected (${reproj.reason}). The file was placed as if it were in the project CRS, so it may be in the wrong spot.`] : []),
  ]));
  return { name: layer.name, features, warnings, crsNote, origin: { x: centre[0], y: centre[1] }, geographic, widthM, heightM };
}

export interface PlacedLayer { local: LocalLayer; placed: boolean; note: string }

/**
 * Place a layer when the project setup allows it; otherwise fall back to
 * toLocal's centred behaviour and say why. Callers (GIS import) use this
 * so an un-georeferenced project still loads its site context, honestly.
 */
export function placeLayerOrLocal(layer: GisLayer, setup: CoordinateSystemSetup, prjText?: string): PlacedLayer {
  try {
    const placed = toModel(layer, setup, prjText);
    return { local: placed, placed: true, note: placed.crsNote };
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    const local = toLocal(layer, undefined, prjText);
    return { local, placed: false, note: `Could not place the layer at its true model position (${reason}) — drawn centred on its own bounding box instead.` };
  }
}
