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

## How to set it up

1. **Project coordinate system** — open the *Project coordinate system*
   dialog and enter the CRS (for example `EPSG:32618`), the map unit, and
   the model origin's eastings, northings and height, plus rotation and
   scale if the model is rotated or scaled against the grid. This is written
   into IFC4 exports as IfcProjectedCRS + IfcMapConversion.
2. **Project Base Point / Survey Point** — set the Project Base Point (where
   the project origin sits in model coordinates, and its angle to north)
   and the Survey Point (that point's real-world eastings, northings and
   elevation). These are saved with the project and restored when it is
   reopened; a saved value that is not a usable number is dropped and the
   reason is reported on load instead of being trusted.
3. **True north** — set the true-north angle if project north is not true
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
- **GIS layers are not placed at this origin.** Imported GeoJSON / Shapefile
  layers are drawn centred on their own bounding box as site context; they
  are not georeferenced to the model, so a GIS feature and a model point
  that share a map position will not line up in the view yet.
- **A CRS is never guessed.** An unknown EPSG code without a `.prj`/WKT
  gives a working survey position but no lon/lat, and says so.
- **The two survey routes must agree.** If they do not, the panel warns
  instead of picking one silently; the georeference route is the one used
  for lon/lat and for converting a survey position back to the model.
