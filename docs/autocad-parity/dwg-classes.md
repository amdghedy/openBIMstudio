# DWG class parity

What a DWG contains, what this reader draws, and what it does not. The reference
is the ODA-based viewer the user compares against (Open CAD Studio Web App),
rendering the same file.

The rule for this table: a gap is a named class with a count from a named file,
not an impression from a screenshot. Two things produce those numbers:

- `node scripts/dwg-class-report.mjs <file.dwg>` runs the committed acadrust
  engine over a drawing and prints, per class, how many entities were drawn and
  how many were skipped (with the reason), plus a byte scan for raster payloads
  that live inside the file rather than behind a path.
- The ODA column is filled in from frames of the same file in that viewer. It is
  a human column on purpose: a class is only "matches" when someone has looked at
  both.

## Method

1. Run the report on the drawing.
2. Open the same drawing in the reference viewer and look for each class the
   report lists, drawn or skipped.
3. A class the file has and the reference draws, that we skip or draw partly, is
   a gap. File it with the count.
4. Update the per-file table below and the class table's status.

## Classes this reader handles

Status: `drawn` means the class is converted to geometry the viewer draws;
`partial` means something about it is missing; `skipped` means it is counted and
not drawn.

The `why skipped` column separates three very different things: **by design** (fine forever), **no engine support** (the wasm does not emit the class, so it is a Rust change), and **converter drops content** (the data arrives and our TypeScript throws it away, which is our bug and the cheapest kind to fix).

| class | status | why skipped | what we do | notes |
| --- | --- | --- | --- | --- |
| LINE, CIRCLE, ARC, POINT | drawn | n/a | native | |
| LWPOLYLINE, POLYLINE2D, POLYLINE3D, POLYLINE | drawn | n/a | native, bulges kept for the 2D forms | per-vertex widths only via the LibreDWG fallback leg |
| SPLINE | drawn | n/a | evaluated to a polyline, native curve kept for editing | |
| ELLIPSE | drawn | n/a | evaluated to a polyline, native curve kept | |
| TEXT, MTEXT, ATTRIB | drawn | n/a | native, paragraph codes resolved | |
| ATTDEF | skipped | by design | the inserted ATTRIB carries the value | counted as `ATTDEF` |
| SOLID, TRACE, 3DFACE | drawn | n/a | filled polygons | |
| HATCH | drawn | n/a | boundary plus pattern or solid fill | gradient fills draw solid |
| LEADER | drawn | n/a | leader line plus a solid arrowhead | |
| MLEADER | partial | converter drops content, for the block-content case | leader lines plus text; arrowhead added in #863 | a MLEADER the engine reports with no lines and no text is skipped and counted (`MLEADER (no lines or text)`), 6 of them in the baseline: #866 |
| RAY, XLINE | drawn | n/a | infinite lines clipped for display | |
| INSERT | drawn | n/a | block expanded, ByBlock properties resolved | MINSERT grids over 64 cells are placed once |
| DIMENSION | drawn | n/a | geometry block expanded | |
| TABLE | drawn | n/a | one editable TABLE entity up to 50x50, else loose grid plus text | |
| MLINE | drawn | n/a | offset lines plus mitred corners | |
| IMAGE | drawn as a reference | n/a | frame plus file name until the raster is supplied, then the raster through its own pixel axes and clip | an IMAGE whose path does not resolve is listed by IMAGELIST as unresolved (#865) |
| WIPEOUT | drawn | n/a | solid mask on the clip boundary | |
| TOLERANCE | drawn | n/a | frame plus text | |
| SOLIDWIRE, MESH, POLYGONMESH, POLYFACE | drawn | n/a | wire/face geometry | |
| HELIX | drawn | n/a | polyline approximation | |
| OLE2FRAME | skipped | no engine support | nothing drawn | embedded objects vanish; placeholder proposed in #864 |
| REGION, 3DSOLID, BODY, SURFACE | skipped | no engine support | counted | ACIS geometry is not converted |
| proxy and custom objects | skipped | no engine support | counted | the engine does not emit them |
| underlays (DWF, DGN, PDF) | skipped | no engine support | counted | |

A class not in this table is skipped by the reader's default branch and counted
per class in `doc.skipped`, which the import summary, the Drawing Database
Status dialog and the save warning all report.

## Raster data inside a DWG

An IMAGE entity never carries pixels: `ACAD_IMAGE_DICT` maps names to `IMAGEDEF`
objects, and an `IMAGEDEF` holds a path. Pixels can live inside the file in three
other places, and the report's byte scan looks for all of them:

- the preview container every DWG version stores (a headerless BMP or a PNG),
  which this app already reads to paint the drawing while the full parse runs;
- an OLE object's compound-file payload, which can carry a presentation bitmap
  and which the reference viewer renders in place;
- proxy graphics on a custom object.

## Per-file results

Filled in as drawings arrive. The numbers come from `scripts/dwg-class-report.mjs`.

| file | version | entities | classes drawn | classes skipped | raster inside the file | reference viewer notes |
| --- | --- | ---: | --- | --- | --- | --- |
| NEW_LAYOUT_CRVAN22 (4.8 MB) | AC1032 | 96,754 | LINE 65,538, LWPOLYLINE 16,710, ARC 7,784, TEXT 2,929, CIRCLE 2,028, POINT 1,765 | ATTDEF 145 (by design), MLEADER (no lines or text) 6 | 1 preview container with 1 PNG (256x158), no OLE payload, no JPEG | not yet compared |
| image-reference.dwg (fixture) | AC1027 | 5 | LINE 4, IMAGE 1 | none | 1 preview container, no image inside it | the fixture this repository uses for the image path |

## Known gaps, tracked

- #859 Export DXF has no reachable control in the drawing editor.
- #860 A clipped raster in a DWG draws unclipped: the engine's IMAGE JSON carries no clip.
- #864 Embedded OLE objects vanish with no placeholder.
