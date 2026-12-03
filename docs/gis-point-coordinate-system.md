# GIS point coordinate system

Ask the app about any point and it will show you that point in **four frames at
once** — so you can always tell where it sits in the model, in the project,
on the map, and in the world. No frame is hidden and no coordinate system is
guessed: when something cannot be computed, the panel says why.

## The four frames

### 1. Model — the point as stored

The point's coordinates in the model itself: `x` east, `y` up, `z` north, in
metres. This is the internal origin's frame: the model origin is (0, 0, 0).

### 2. Project — relative to the Project Base Point

The point relative to the **Project Base Point**, which is the *project
origin*. It is not the same as the model origin: the Project Base Point is a
point you place (its easting, northing and elevation in model coordinates),
and everything in the project is measured from it. The panel shows:

- `dx` — how far east of the Project Base Point, in metres
- `dy` — how far above it
- `dz` — how far north of it
- the horizontal distance from it, and the bearing from project north and
  from true north
- the straight-line distance from the **model origin** (0, 0, 0), so you can
  always tell the two origins apart

### 3. Survey / map — eastings, northings, height

The point on the map, in the project's map coordinate system (for example
UTM or a State Plane zone), by **two routes that are both shown**:

- **Via the georeference** — the Project coordinate system (IfcMapConversion:
  model origin + rotation + scale). This is the route IFC export writes, so
  it is the authoritative one.
- **Via the Project Base Point / Survey Point** — the base point rotated by
  its angle to north and added to the Survey Point's real-world position.

If both routes exist, the panel shows their E/N discrepancy in metres. They
should agree; a disagreement over 10 mm is flagged as a warning, because it
means the base/survey point and the georeference do not describe the same
place and one of them needs correcting.

### 4. World — longitude and latitude (WGS84)

The point's longitude and latitude, converted from the survey position
through the CRS. It is available when the CRS is known: a supplied `.prj` /
WKT, a UTM EPSG code (EPSG:32601–32660 north, EPSG:32701–32760 south),
EPSG:3857 (Web Mercator) or EPSG:4326 (lon/lat directly). For any other CRS
the world position is left blank and the panel tells you to supply a
`.prj`/WKT or use a UTM / Web Mercator EPSG code.

## How to use it in the app

Open the command palette and run one of these (all three sit together
under the Export category, next to the Project coordinate system command):

- **GIS: inspect point coordinates** — a dialog asks for a point in model
  coordinates (X east, Y up, Z north, in metres) and shows the report for
  that point in every frame at once, live in the same dialog. Change the
  numbers and press Inspect again to check another point. An optional CRS
  WKT box (.prj text) is there for longitude/latitude when the CRS is not
  a UTM / Web Mercator EPSG code; it is saved with the project.
- **GIS: pick a point in the 3D view** — arms the pick mode instead of
  typing: click a point in the 3D view and the inspector opens on that
  point, with a marker ball left on it in the scene while the dialog is
  open. The dialog's **Pick in 3D view** button does the same thing from
  inside the inspector.
- **GIS: set project base point & survey point** — a form for the Project
  Base Point (easting, northing, elevation in model coordinates, and its
  angle to north) and the Survey Point (its real-world eastings, northings
  and elevation in metres). It can also reset both points to their
  defaults. The dialog shows the current georeference, so you can see
  whether the two survey routes will both be available.
- **Project: set coordinate system (IFC georeference)** — the existing
  dialog for the CRS, map unit and model origin's map position.

The three GIS commands — and the "Project: set coordinate system" command
above — are registered by `setupGisPointPick()` from a `main.ts` boot
step, not by `setupBimGaps()` — that boot function was never invoked (and
has since been deleted; the rest of its commands now live in
`bim-gaps-wiring.ts`), so registering them there would leave the inspector
unreachable in the shipped app (the same reason the room tool and the
critical-workflow packs are wired directly in `main.ts`). The georeference
command and the base/survey command were both unreachable until they were
wired the same way, even though the inspector's hint text told users to
run the georeference one.

## Picking a point in the 3D view

The pick mode is a tool mode in the measure tool's shape
(`src/modules/gis/point-pick-mode.ts`, pure geometry in
`src/modules/gis/point-picking.ts`):

- Enter it from the inspector's **Pick in 3D view** button or from the
  **GIS: pick a point in the 3D view** command. The dialog closes while
  picking — it covers the viewport — and reopens with the picked point
  filled in. One click picks one point and exits the mode.
- The click raycasts model geometry first (OBC raycaster, POINT / LINE /
  FACE snapping, the same call the measure tool makes). The inspector
  says the point was "picked on model geometry".
- A click that misses all geometry falls back to the **ground plane
  y = 0** — the point on the ground under the cursor — and the inspector
  says so ("picked on the ground plane (y = 0)"). An empty model, or a
  click just past the model's edge, can still produce a point this way.
- A click that meets neither (the camera is looking up, or the ray runs
  parallel to the ground plane) picks nothing: the mode stays armed and
  the HUD says so, so you can try again instead of losing the mode.
- **Esc** cancels the mode. While it is on, the highlighter is off and a
  pick click does not also select a fragment. Drags (orbit / pan) are
  not picks: a click that moved more than 4 px is ignored.
- The picked point gets a cyan marker ball in the scene while the
  inspector dialog is open, so you can see which point the report is
  about. Closing the dialog clears it.

There is still no way to pick the point from the selection: selection in
this app is a list of element keys, not a 3D point, so picking goes
through the raycast mode above, not the selection.

## GIS layers are placed at their true model position

When a project coordinate system (or a Project Base Point / Survey Point)
is set, importing a GeoJSON or Shapefile places it where it really is in
the model, using the point-coordinate-system inverses: lon/lat points go
through `worldToModel`, projected eastings/northings through
`surveyToModel`, with the file's `.prj` unit converted to the project's
map unit first. The import message says it placed the layer, names the
CRS and the model position of the layer's centre, and gives its extent.

Two things to know about that placement:

- **A file in a different CRS is reprojected.** When the file's CRS
  (from its `.prj`, or WGS84 lon/lat when there is no `.prj` and the
  coordinates are in lon/lat range) differs from the project's map CRS
  (the georeference's EPSG code, or the supplied CRS WKT), its
  coordinates are reprojected into the project CRS first, via lon/lat,
  using the existing pure-TypeScript maths — UTM, State Plane
  (Transverse Mercator / Lambert Conformal Conic) and Web Mercator are
  covered. The import message names both CRSs: "Reprojected from X to
  Y". When the two CRSs match, the message says no reprojection was
  needed; when they use the same projection but a different unit (a UTM
  file in US survey feet against a metre project), only the unit is
  converted and the message says so.
- **When reprojection is not possible, the file is still placed, but
  the message says so plainly.** That happens when the file's CRS is
  unknown (a projected file with no usable `.prj`), when the project
  CRS cannot be determined (no WKT and no usable EPSG code), or when
  either CRS uses a projection that is not implemented (for example
  Albers). The file is then placed as if it were in the project CRS —
  the old behaviour — and the import message and a warning both name
  the file's CRS and say it could not be reprojected and may be in the
  wrong spot, instead of silently placing it wrong.
- When nothing is set up, the old behaviour is kept: the layer is drawn
  centred on its own bounding box and the message says it could not be
  placed and why. Lon/lat files cannot be placed at all without a usable
  CRS (a UTM / Web Mercator EPSG code or a `.prj`/WKT), because there is
  no way to turn lon/lat into map coordinates without one.

## How to set it up

1. **Project coordinate system** — open the *Project coordinate system*
   dialog and enter the CRS (for example `EPSG:32618`), the map unit, and
   the model origin's eastings, northings and height, plus rotation and
   scale if the model is rotated or scaled against the grid. This is written
   into IFC4 exports as IfcProjectedCRS + IfcMapConversion.
2. **Project Base Point / Survey Point** — use the *GIS: set project
   base point & survey point* command to set the Project Base Point
   (where the project origin sits in model coordinates, and its angle to
   north) and the Survey Point (that point's real-world eastings,
   northings and elevation). These are saved with the project and
   restored when it is reopened; a saved value that is not a usable
   number is dropped and the reason is reported on load instead of
   being trusted.
3. **CRS WKT (optional)** — if the map CRS is not a UTM / Web Mercator
   EPSG code, paste its `.prj` / WKT text into the WKT box in the point
   inspector. It is kept out of the IFC georeference (IfcMapConversion
   carries only a CRS name), held in memory by the point-coordinate
   system module, and saved with the project as `crsWkt`, next to
   `georef`. A saved WKT that cannot be read is dropped on load and the
   reason is reported. It is only used for lon/lat; the survey position
   never depends on it.
4. **True north** — set the true-north angle if project north is not true
   north; bearings are shown from both project north and true north.

If you only set one of the two map routes, the panel shows that one and says
the other is not available. If you set neither, the point is reported as
*not georeferenced* — the model and project frames still work, because they
do not need the map.

## Worked example

Project coordinate system: `EPSG:32618` (UTM 18N, metres), model origin at
E 585628.100 / N 4511322.400 / H 0, no rotation, scale 1. Project Base Point
and Survey Point at their defaults. Point (12.5, 3.2, −7.75) in the model:

| Frame | Result |
| --- | --- |
| Model | x 12.500 m east, y 3.200 m up, z −7.750 m north |
| Project | 12.500 m east, 3.200 m up, −7.750 m north of the Project Base Point |
| From project origin | 14.708 m away horizontally, bearing 121.80° from project north (and from true north); 15.052 m from the model origin |
| Survey (via georeference) | E 585640.600 / N 4511314.650 / H 3.200 m |
| World | −73.985557°, 40.748328° (WGS84, from EPSG:32618) |

A second check, with a base point set: Project Base Point at easting 10,
northing 20, elevation 5, Survey Point at E 1000 / N 2000 / H 50, and the
georeference origin at E 990 / N 1980 / H 45. The model point (13, 7, 24)
is 3 m east, 2 m up and 4 m north of the Project Base Point, and both survey
routes give E 1003 / N 2004 / H 52 — a discrepancy of 0.000 m.

## Honest limits

- **No datum shift.** Positions are reported in the CRS's own datum, treated
  as WGS84 for lon/lat. A datum that is not WGS84 / NAD83 / ETRS89 or an
  equivalent is reported, not shifted; against another layer it can be off
  by tens to hundreds of metres.
- **Heights are not geoid-corrected.** H is the map height from the
  georeference, or the survey elevation. Vertical datums are out of scope.
- **GIS layers are placed at their true model position when a project
  coordinate system is set** (see "GIS layers are placed" above). Without
  one they are drawn centred on their own bounding box as site context,
  and the import message says so. A file in a different CRS from the
  project is reprojected into the project CRS first; when that is not
  possible the file is placed as if it were in the project CRS and the
  import message says it could not be reprojected.
- **A CRS is never guessed.** An unknown EPSG code without a `.prj`/WKT
  gives a working survey position but no lon/lat, and says so.
- **The two survey routes must agree.** If they do not, the panel warns
  instead of picking one silently; the georeference route is the one used
  for lon/lat and for converting a survey position back to the model.
