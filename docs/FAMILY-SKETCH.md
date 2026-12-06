# Family sketch editor

Open it from the **Parametric Families** panel (FAM button / Ctrl+Shift+F): **Sketch profile…** adds an outline to the selected
family; **New from sketch…** (or the command palette: "Family sketch: new family from an outline…") makes a new family.

1. Pick a tool: **Polygon** (click points; close by clicking the green first point, Enter, or *Close outline*), **Rectangle**
   (two corners) or **Circle** (centre, then radius).
2. Grid and snap, zoom, Undo point (Backspace), Clear. Esc cancels.
3. Tick **Revolve** to turn the outline instead of extruding it: the canvas switches to a **section** view (x = radius from the
   dashed axis, y = height along it), Depth is disabled, and **Angle (deg)** sets the sweep (360 by default). The angle becomes the
   `sketchRevolveAngle` parameter, so a 180° half part and a 90° quarter part are the same family with one number changed. An outline
   clear of the axis gives a hollow turned part (a tube), one touching it gives a solid one; an outline that crosses the axis is refused.
   Tick **Sweep along a path** instead to carry the outline along a path: draw the profile, press **Draw path**, then click the path
   waypoints in plan. Apply writes a sweep whose profile is that outline and whose spine is the polyline (sketch y is north / +Z in the
   model, and Elevation lifts the whole run). The profile and the path are fixed data, the path is open, and the engine miter joints the
   corners (`buildSweep`). Revolve and Sweep are alternatives: ticking one clears the other.
4. Set **Depth** and **Elevation** in metres. They become two type parameters (`sketchDepth`, `sketchElevation`; a second sketch
   gets `sketchDepth2`, …) that you can edit in the panel afterwards.
5. **Add to family** / **Create family**. Built-in families are copied first (`… (sketch)`), so the original is untouched.

The sketch plane is the **plan**: +X right, +Y up the screen (north / +Z in the model). The outline is extruded upwards from the elevation.

## Validation

At least 3 distinct points, at most 500, non-zero area, and no self-crossing edges. A clockwise outline is turned counter-clockwise.

## Limits (first version)

Straight edges plus arc sectors (a circle is a 48-sided polygon); one outer outline per extrusion; holes are fixed polygons inside a polygon (or rectangle/circle/arc turned polygon) outline; no splines; a revolve turns one fixed section (no holes) around the vertical axis; a sweep carries one fixed outline along an open plan path;
sketch constraints (equality / offset / ratio / sum / difference / fixed / distance / symmetric, solved by the family constraint graph) and reference planes (`plane_<id>` offsets usable as constraint centres) are supported via `solveSketchDimensions` / `validateSketchConstraints` in `sketch-core.ts`; the outline's shape is fixed data for free polygons (only depth and elevation are parameters), while rectangles, circles and arc sectors drawn with “Size as parameters” create `sketchWidth`/`sketchLength`/`sketchRadius`/`sketchStartAngle`/`sketchEndAngle` parameters and resize with them (centred on the drawn centre).
Verification: `tests/family-sketch.test.cjs` checks the maths and, where real three.js is installed (CI), the built geometry.
The drawing window itself has not been used in a real browser yet.
