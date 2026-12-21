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
