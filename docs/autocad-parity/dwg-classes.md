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
| MLEADER | read as geometry, export LOST | converter drops content, for the block-content case | read: leader lines with their landing, arrowhead (#863), note text; export: no MULTILEADER entity is written, the note and the lines leave as TEXT plus open LWPOLYLINEs (#872) | the RCP baseline reads 8 MLEADERs; saved as DXF the same drawing gives MLEADER 0 against LINE 65,538 / LWPOLYLINE 14,752 / TEXT 3,022 on the served build. A MLEADER the engine reports with no lines and no text is skipped and counted (`MLEADER (no lines or text)`, 6 of them in the baseline: #866) |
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
| rcp_mezz.dwg, his reflected ceiling plan (16.5 MB) | AC1032 | 185,744 top level (347,731 expanded in the app) | LINE 106,226, LWPOLYLINE 22,808, ARC 17,011, INSERT 13,586, SPLINE 8,002, HATCH 5,928, ELLIPSE 5,539, MTEXT 4,826, CIRCLE 1,149, TEXT 471, SOLID 14, POINT 12, IMAGE 8, MLEADER 8, VIEWPORT 4, DIMENSION 4 | ATTDEF 85 by design, UNSUPPORTED 63 (the crate could not map the type; layer "emergency conduit" and "0") | 1 preview container with a 256x112 PNG plus two 256x181 sheet thumbnails, no OLE payload, no raster for the image references | ODA viewer draws the four referenced PNGs and the multileader arrows; ours cannot, see the notes below |


### What his reflected ceiling plan showed

- **Images**: eight IMAGE entities, four distinct files, all in a "Lighting legend" folder on his own Desktop (1.png, 2.png, 3.png, 4.png), each referenced twice: once in the legend at the origin, once placed in the drawing. The file carries no pixels for them; the only images inside it are 256-wide sheet thumbnails. The reference viewer drew them from its own store. Supply the folder with IMAGEFOLDER (or the four files with IMAGEATTACH) and they draw.
- **Multileaders**: eight, each with text and **zero leader lines** in the engine JSON. The notes' text also arrives as raw MTEXT formatting codes (`{\fTimes New Roman|b0|i0|c0|p18;PK-1 to ...`). Both are upstream of the arrowhead work: there is no leader to put an arrow on, and the text needs cleaning before it is placed. See #867.
- **UNSUPPORTED 63**: entities whose type the crate could not map. The JSON carries only handle, layer, colour and lineweight, so we cannot name the class from the reader alone; the handles are the way in.

## Known gaps, tracked

- #859 Export DXF has no reachable control in the drawing editor.
- #860 A clipped raster in a DWG draws unclipped: the engine's IMAGE JSON carries no clip.
- #864 Embedded OLE objects vanish with no placeholder.
- #866 A multileader with block content draws nothing at all.
- #867 Multileader leader lines are missing from the engine JSON, and the note text arrives as raw MTEXT codes.
