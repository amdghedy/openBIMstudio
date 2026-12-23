# Documentation (views & Sheets)

## View Templates
View Templates allow you to control the Visibility/Graphics (VG) of a view. 

### How to apply a Template:
1. Open the Views Panel.
2. Select a view (e.g., Level 1 Plan).
3. In the template dropdown, select an existing template or click "VG" to open the dialog.
4. Change the category visibility, detail level, or model display (Wireframe, Shaded).
5. Click "Save as Template" to reuse this style across other views.

![View Template UI](assets/vg-dialog.png)

## Sheets
One canonical **Sheets** panel (ribbon, command palette `Toggle Sheets`,
Project Browser) composes production sheets: create sheets or placeholder
sheets (reserve a number; watermarked and excluded from Publish All),
choose paper size/orientation, place plan/section/elevation/detail/
drafting/legend/schedule viewports (drag to move, corner-drag to resize,
snap + guide grid, rotation including Align True North, double-click to
activate the view), and assign titleblock types (bottom-band, right-strip
or compact layouts with Project Info / sheet-parameter / revision / scale
bindings and a PNG/JPEG logo) and viewport types (title style, border,
scale bar). Saved Sheet Lists place as live tables; revision tables,
sheet notes and sheet-bound revision clouds print with the sheet. The
current CAD drawing's layouts are listed read-only under the sheet list
and open in the Drawing Editor on click.

Output: **Export SVG** (composed, print geometry — never screen guides),
**Publish PDF** for the active sheet, **Publish All** for every real
sheet, Print, and the enterprise Batch Plot (cover index from the
Default Sheet List; placeholders only when explicitly selected, marked).
Live panel, SVG, PDF and batch plot share one sheet geometry
(`src/modules/sheets/sheet-render-core.ts`), so border, titleblock,
north arrow, captions, scale bars and watermarks agree across surfaces.

## Print setup and CAD export

**Print Setup** (Sheets panel) publishes a combined bookmarked PDF or a
separate PDF per sheet in one ZIP, over all / selected / current sheets,
fit-to-paper or zoom %, in colour, greyscale or black-and-white (vector
ink; raster logos keep their colours), with a file-name token pattern
(`{sheetNumber}`, `{sheetName}`, `{project}`, `{revision}`, `{date}`,
`{index}`) previewed before publishing. Named **print sets** (selection
plus settings) and the last-used setup persist in the project document;
Publish PDF / Publish All honour the last-used setup. **Export CAD**
writes sheets and views as paper-space DXF/DWG layouts whose layers come
from the project's **CAD layer mapping** (Default / AIA / custom
standard, edited in the export dialog and persisted with the project);
unmapped categories are reported, never silently dropped onto layer 0.

## Transfer Project Standards and documentation templates

**Manage ▸ Transfer Standards** (also the Sheets panel **Standards**
button) copies documentation standards into the open project from a
standards file (`.json`) or another saved project: object styles, line
patterns/styles/weights, fill patterns, materials with graphics, view
templates, view filters, dimension/text/tag types, titleblock and
viewport types, sheet lists, print sets, print setup, CAD layer
mapping, browser schemes, schedule definitions, the keynote table and
the revision numbering scheme. Tick categories (source counts shown),
choose what happens on a name clash — overwrite (references keep
working), keep existing, or rename duplicates — and read the
added/updated/skipped report. An invalid or newer-version file is
refused whole, with the reason; nothing is half-applied. **Export
Standards File** in the same dialog writes the selected categories to a
versioned file. Definitions only: per-view bindings, keynote
assignments and print-set sheet selections do not travel, categories a
project never customised carry nothing, and colour schemes are built-in
only, so no user colour scheme transfers.

**Manage ▸ Doc Templates** saves the open project's documentation
standards — optionally its levels/views and sheets — as a named
template. On the home screen, **Documentation starter** seeds a new
project with levels, plan/section/elevation views, three sheets on the
Standard A1 titleblock, a print set and a browser scheme, and saved
templates appear in the same picker and seed their standards. Templates
never carry model geometry, elements, annotations or revision history;
user templates live in browser app storage.

## Project Browser organisation

The Project Browser groups views by the active **organisation scheme**
(the Organisation picker above the filter box; **Schemes…** edits them).
Built-in schemes: Default (by view type), By discipline, By sheet
placement and By level. A user scheme groups by up to three fields in
order — discipline, view type, level, sheet placement — and sorts by
creation order, name, sheet or level. Schemes and the active scheme are
saved in the project document. A view's discipline is set by
right-clicking it (**Set Discipline…**: Architecture / Structure / MEP /
Coordination, or Unassigned — unset views group under **Unassigned**).
Every stored view shows its sheet placement (`▦ A-101`, or
*not on sheet*), and the sheet filter next to the text filter shows
**All views**, **On sheet** or **Not on sheet**; all three controls
compose. Schedule views stay under Schedules/Quantities whatever the
scheme, and dependent views nest under their primary in every scheme.

## Scope Boxes and Reference Planes

**Scope Boxes** (View tab, or View Tools Manager ▸ Scope Boxes) are
named volumes with numeric extents (create / rename / edit / delete in
the manager; drag handles in 3D with Show Boxes). A box outlines with
its name in plan and ceiling-plan views whose view range intersects it,
and crops every view it is applied to — plan, ceiling plan, section
and elevation (Apply to view in the manager). In section/elevation an
applied box also outlines its rectangle and clips the scene to it. The
**Scope Boxes** annotation VG category shows/hides and restyles the
outline per view. Limits: a box whose section cut plane misses it does
not blank the section, annotation extents do not follow scope boxes,
and extents are not drag-editable in the Plan Workspace.

**Reference Planes** draw as labelled datum lines in plan, ceiling
plan, section and elevation under the **Reference Planes** VG category.
Create one numerically in View Tools Manager ▸ Reference Planes
(orientation, offset, extent), or with two clicks in the Floor Plan
(View tab ▸ Reference Plane); rename, offset, delete and set the active
work plane in the same tab. Horizontal planes are face-on in plan and
draw only in section/elevation; the three pinned seed work planes are
modelling infrastructure and never draw as datum.

## Workset and link visibility per view

VG ▸ **Worksets** sets per-view workset visibility: hiding a workset
hides its elements in that view only (plan, section, elevation,
workspace, sheets and PDF); elements in no workset are never hidden by
it. Assign the selection with Collaborate ▸ Worksets ▸ **Assign**.
Workset visibility is view-local — templates do not carry it. VG ▸
**Linked Models** does the same per link: IFC links resolve category VG
plus the link override in plans (sheets/PDF inherit), CAD link
overrides apply in the Plan Workspace. Section/elevation do not draw
linked fragments yet, and CAD links do not draw on sheets or in PDF.
