# Export views to CAD (DWG / DXF)

**Where:** File menu → Export → *Views → CAD (DWG / DXF)…*, or the command palette: *Export: Views to CAD*.

Like Revit's *Export › CAD Formats*, it turns the project's **plan, RCP, section and elevation views** into drawings,
one file per view (several views download as one ZIP). BIM **sheets** export from the Sheets panel — see
*Export sheets to CAD* below.

## Options
| Option | Meaning |
|---|---|
| Views | Any plan / ceiling plan / section / elevation. If the project has none, one click creates a plan per level and four elevations. |
| Format | DWG (written through the bundled CAD engine) or DXF |
| Version | DWG/DXF version written (default DWG 2010) |
| Units | Millimetres (default) or metres; geometry is 1:1 |
| Layer prefix | Optional, e.g. `ARC-` |
| Layers | Choose which of the view layers are exported |
| View title | Adds the view name and scale under the drawing |

## Layers
Layers come from the **project CAD layer mapping** (*Export: CAD Layer Mapping*, saved in the project document):
every category, subcategory and annotation category maps to a CAD layer (name, ACI colour, default lineweight,
linetype, plot flag) under a named standard — **OpenBIMStudio Default** (`A-WALL`, `A-DOOR-PANEL`, `A-DIMENSION`),
**AIA / US National CAD Standard style** (`A-GLAZ`, `S-COLS`, `A-ANNO-DIMS`), or your own edited **custom** table.
Ink with no category (legacy generators, schedule tables) falls back to the scene-band layers `A-CUT`, `A-PROJ`,
`A-OVHD`, `A-BELW`, `A-GRID`, `A-DETL`, `A-ANNO`, `A-SYMB` — also editable in the table. A category with no entry
exports on the named **Unmapped** layer (`A-UNMAPPED`) and is reported in the export result, never silently on
layer 0. Colours and lineweights on entities come from the resolved view graphics (true colour and pen weight in
mm, transparency included); dash patterns from object styles/VG become named linetype definitions (`OBS-…`) in
drawing units.

## Export sheets to CAD
**Where:** Sheets panel → *Export CAD*, or the command palette: *Export: Sheets to CAD (DXF / DWG)*.

The full sheet composition — border, titleblock, viewport scene geometry + annotation clipped to each viewport
frame, viewport titles and graphic scale bars, schedule placements, sheet-list tables, revision table, revision
clouds, sheet notes, north arrow, placeholder watermark — as **paper-space layouts at true paper size in
millimetres**. Choose **one file with one layout per sheet** (layout names kept in DXF) or **separate file per
sheet in one ZIP**, DXF or DWG, with the same layer mapping as view export.

The titleblock, each viewport title/scale bar and the north arrow are real **BLOCK** definitions with **INSERT**s;
titleblock field values ride as **ATTRIB**s on the insert, so they stay editable as attributes in CAD. In DWG the
converter expands blocks to geometry and does not keep layout (sheet) names — DXF keeps both, and the dialog says so.

## Limits (be aware)
- **3D model export is separate and limited:** the same dialog has *3D model → DXF* (3DFACE triangles, layers by element type, Z up, DXF R12). It covers authored elements and, optionally, every geometric element of the loaded IFC/Revit models (layers by IFC entity: A-WALL, S-COLS, M-DUCT…; capped at 4 million triangles; the selected/visible filters apply to authored elements only). It writes triangles not solids, and offers DXF or DWG (DWG is written as R12 3D faces by the CAD engine; a real-browser test re-reads the written DWG and finds all 12 faces of an IFC wall; opening it in AutoCAD, BricsCAD or Revit is not verified). **Current 3D view → 2D lines:** the same dialog can export the model as you see it now (your camera) as 2D LINE work with hidden edges removed, as DXF or DWG, optionally keeping hidden edges on dashed `-HIDDEN` layers. Edges are boundaries, creases over 30° and silhouettes. Elements built from several touching pieces (for example a wall made of slabs around an opening) show a seam line where the pieces meet, because the pieces are separate meshes; a single-mesh wall does not. Visibility is sampled on a 1600-pixel-wide depth buffer, so lines are accurate to about a pixel; geometry behind the camera is clipped at a 2 cm near plane (unit-tested only, not compared with a CAD package); perspective views are sized at the model's distance. Verified: 12 unit assertions on cubes and occluders, and a browser test (an IFC wall seen from the front gives about 5.04 m × 3.03 m). Not verified: comparison with a CAD package's own hidden-line output, large models, opening the file in AutoCAD.
- Sheet viewport content is **placed paper-space geometry**, not live CAD `VIEWPORT` entities into model space
  (model space is empty): the sheet plots exactly as composed. No **xrefs** are written — nothing in a BIM sheet is
  an external reference, so none is faked; linked-model geometry exports as the geometry the view drew.
- Dimension/tag annotation is geometry + `TEXT` (the scene carries no dimension definition points, so no
  `DIMENSION` entity is invented). Symbols (doors, etc.) are a circle plus a label, not blocks.
- Hatches carry **real pattern definitions** (line families) for every built-in and user fill pattern, scaled
  paper-true. Stipple/sine/V motifs (`earth`, `insulation`, `sand`, `CONCRETE`, `INSULATION`) are line-family
  approximations with exact boundary and spacing, and unknown pattern ids stay name-only; both are reported in
  the export result.
- Raster images in views and titleblock logos cannot embed in DXF/DWG geometry: logos print by name in their box
  (as in PDF) and images are counted in the export result.
- Text uses the default text style; fonts are not embedded.
- Views are exported only as the app's generators draw them. They are as complete as the on-screen views, no more.

## DWG path (verified in the real CAD engine)
`tests/export-cad-dwg.test.cjs` runs the committed CAD WASM in Node: a view scene → DXF → **binary DWG** → read back by the
real reader. Layers, lines, arcs, circles, text (including its height), solid and patterned hatches, true colours,
dashed linetypes and millimetre coordinates all survive. That proves our converter and the engine keep the content; it
does **not** prove AutoCAD opens the file. For 3D faces the engine also converts DXF → DWG and the read-back keeps the Z
values, but the 3D dialog stays DXF-only until that is checked in a real CAD program.

## Verification
`tests/view-to-cad.test.cjs` checks the conversion (units, layers, colours, linetypes, arcs, hatches, text height, file names,
ZIP) and that the DXF text is complete. `tests/batch8-wave2-cad.test.cjs` checks the layer-mapping presets against
every VG category/subcategory, hatch definitions, sheet composition parsed back through the DXF reader (layouts,
blocks, ATTRIBs, clipped viewport geometry), mapping persistence, and a sheet DXF → DWG → read-back round trip
through the real CAD engine. **Not verified:** that AutoCAD / BricsCAD / Revit open the produced DWG/DXF without
warnings, and the dialog has not been used by a person.
