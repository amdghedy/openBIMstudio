// DIMSTYLE + associative dimension system — styles, defpoint tracking, rebuilds.
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-dim-system-"));
try {
  execSync(
    "npx tsc src/modules/cad-viewer/dimension-system.ts src/modules/cad-viewer/dimension-tools.ts src/modules/drawings/dxf-writer.ts --outDir " +
      out + " --module commonjs --target es2020 --skipLibCheck",
    { cwd: root, stdio: "inherit" },
  );
  const locate = (dir, name) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) { const found = locate(p, name); if (found) return found; }
      else if (entry.name === name) return p;
    }
    return null;
  };
  const sys = require(locate(out, "dimension-system.js"));
  const writer = require(locate(out, "dxf-writer.js"));
  assert.ok(sys && writer, "compiled dimension-system and dxf-writer should exist");

  // ── Default styles ──
  const styles = sys.defaultDimStyles();
  assert.ok(styles.length >= 2 && styles[0].name === "ISO-25", "stock ISO-25 style exists");
  assert.strictEqual(styles[0].precision, 2);
  assert.strictEqual(styles[0].linearScale, 1);

  // ── formatMeasurement: precision, suffix, DIMLFAC factor ──
  assert.strictEqual(sys.formatMeasurement(1234.5678, { name: "t", textHeight: 2.5, arrowSize: 2.5, precision: 2, suffix: "", linearScale: 1 }), "1234.57");
  assert.strictEqual(sys.formatMeasurement(1234.5, { name: "t", textHeight: 2.5, arrowSize: 2.5, precision: 0, suffix: " mm", linearScale: 1 }), "1235 mm");
  assert.strictEqual(sys.formatMeasurement(10, { name: "t", textHeight: 2.5, arrowSize: 2.5, precision: 1, suffix: "", linearScale: 0.01 }), "0.1", "DIMLFAC factor scales the measurement");

  // ── measureRecord mirrors DIMLINEAR/DIMALIGNED maths ──
  assert.strictEqual(sys.measureRecord({ mode: "linear", p1: { x: 0, y: 0 }, p2: { x: 3, y: 4 } }), 4, "linear = max(dx,dy)");
  assert.strictEqual(sys.measureRecord({ mode: "aligned", p1: { x: 0, y: 0 }, p2: { x: 3, y: 4 } }), 5, "aligned = hypot");

  // ── DIMLINEAR direction: the dimension line's pick decides the axis ──
  // Picks at different heights, dimension line placed above → horizontal (dx).
  assert.strictEqual(sys.linearAxis({ x: 0, y: 0 }, { x: 100, y: 88 }, { x: 50, y: 95 }), "x", "above the points measures dx");
  assert.strictEqual(sys.linearAxis({ x: 0, y: 0 }, { x: 100, y: 88 }, { x: 50, y: -30 }), "x", "below the points measures dx");
  assert.strictEqual(sys.linearAxis({ x: 0, y: 0 }, { x: 100, y: 88 }, { x: 160, y: 44 }), "y", "to the right measures dy");
  assert.strictEqual(sys.linearAxis({ x: 0, y: 0 }, { x: 100, y: 88 }, { x: -40, y: 44 }), "y", "to the left measures dy");
  assert.strictEqual(sys.linearAxis({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 40 }), "x", "a level pair placed above stays horizontal");
  assert.strictEqual(sys.linearAxis({ x: 0, y: 0 }, { x: 0, y: 100 }, { x: 40, y: 50 }), "y", "a vertical pair placed to the side stays vertical");

  // The stored axis is what the dimension measures: dx for "x", dy for "y".
  const tall = { mode: "linear", p1: { x: 0, y: 0 }, p2: { x: 88, y: 100 }, placement: { x: 44, y: 112 } };
  assert.strictEqual(sys.measureRecord({ ...tall, axis: "x" }), 88, "a horizontal linear dimension reads dx, not the taller delta");
  assert.strictEqual(sys.measureRecord({ ...tall, axis: "y" }), 100, "a vertical linear dimension reads dy");
  assert.strictEqual(sys.measureRecord(tall), 100, "a record from before the axis was stored keeps the larger-delta reading");

  // The geometry follows the same axis, so the drawn dimension line is the one measured.
  const horiz = sys.buildDimEntities({ ...tall, id: "dim-h", styleName: "ISO-25", layer: "DIMS", axis: "x" }, styles[0], "88.00");
  const hLine = horiz.find((e) => e.meta && e.meta.role === "dimline");
  assert.strictEqual(Math.abs(hLine.end.y - hLine.start.y) < 1e-9, true, "axis x draws a level dimension line");
  assert.strictEqual(Math.abs(hLine.end.x - hLine.start.x), 88, "axis x dimension line spans dx");
  const vert = sys.buildDimEntities({ ...tall, id: "dim-v", styleName: "ISO-25", layer: "DIMS", axis: "y" }, styles[0], "100.00");
  const vLine = vert.find((e) => e.meta && e.meta.role === "dimline");
  assert.strictEqual(Math.abs(vLine.end.x - vLine.start.x) < 1e-9, true, "axis y draws an upright dimension line");
  assert.strictEqual(Math.abs(vLine.end.y - vLine.start.y), 100, "axis y dimension line spans dy");
  // The label the entities carry is the one the caller reports, so the two cannot drift.
  assert.strictEqual(horiz.find((e) => e.type === "TEXT").value, "88.00", "the drawn text is the reported text");

  // A saved DIMENSION recovers its direction, so reopening keeps the reading.
  const savedLinear = {
    type: "DIMENSION", layer: "DIMS", dimType: 0,
    extOrigin1: { x: 0, y: 0 }, extOrigin2: { x: 88, y: 100 }, defPoint: { x: 44, y: 112 },
  };
  const recovered = sys.dimRecordOfDimension(savedLinear);
  assert.strictEqual(recovered.axis, "x", "a reopened horizontal linear dimension recovers axis x");
  assert.strictEqual(sys.measureRecord(recovered), 88, "and measures the same value it was placed with");
  const recoveredVertical = sys.dimRecordOfDimension({ ...savedLinear, defPoint: { x: 160, y: 50 } });
  assert.strictEqual(recoveredVertical.axis, "y", "a reopened vertical linear dimension recovers axis y");
  assert.strictEqual(sys.measureRecord(recoveredVertical), 100, "and measures dy");

  // ── buildDimEntities: tagged roles + style-driven geometry ──
  const style = styles[0];
  const rec = {
    id: "dim-test-1", styleName: "ISO-25", mode: "aligned", layer: "DIMS",
    p1: { x: 0, y: 0 }, p2: { x: 3000, y: 0 }, placement: { x: 1500, y: 500 },
  };
  const ents = sys.buildDimEntities(rec, style, "3000.00");
  assert.ok(ents.length >= 6, "dimension renders ext lines, dim line, ticks and text");
  assert.ok(ents.every((e) => e.meta && e.meta.dimId === "dim-test-1"), "every entity carries the dimension id");
  const roles = new Set(ents.map((e) => e.meta.role));
  assert.ok(roles.has("ext") && roles.has("dimline") && roles.has("arrow") && roles.has("text"), "roles: ext/dimline/arrow/text all present");
  const text = ents.find((e) => e.type === "TEXT");
  assert.strictEqual(text.value, "3000.00");
  assert.strictEqual(text.height, 2.5, "text height comes from the style");
  // Style with bigger text + colour override
  const big = { ...style, textHeight: 8, colorAci: 1 };
  const bigEnts = sys.buildDimEntities(rec, big, "3000.00");
  assert.strictEqual(bigEnts.find((e) => e.type === "TEXT").height, 8, "restyled text height applies");
  assert.ok(bigEnts.every((e) => e.color === 1), "style colour override reaches every entity");
  // Arrow size 0 falls back to derived-from-text-height (builder default)
  const autoArrow = sys.buildDimEntities(rec, { ...style, arrowSize: 0 }, "3000.00");
  assert.ok(autoArrow.length >= 6, "arrowSize 0 still renders ticks via the builder default");

  // ── entitiesOfDim ──
  assert.strictEqual(sys.entitiesOfDim(ents, "dim-test-1").length, ents.length);
  assert.strictEqual(sys.entitiesOfDim(ents, "dim-other").length, 0);

  // ── Associativity: MOVE both endpoints ──
  const wall = (sx, sy, ex, ey) => ({ type: "LINE", layer: "WALLS", start: { x: sx, y: sy }, end: { x: ex, y: ey } });
  const before = [wall(0, 0, 3000, 0)];
  const after = [wall(500, 0, 3500, 0)]; // whole wall moved +500
  const changed = sys.trackDimensionDefpoints([rec], before, after, 1e-6);
  assert.strictEqual(changed.length, 1, "dimension whose defpoints rode the move updates");
  assert.strictEqual(changed[0].p1.x, 500, "p1 follows the moved endpoint");
  assert.strictEqual(changed[0].p2.x, 3500, "p2 follows the moved endpoint");
  assert.strictEqual(changed[0].placement.x, 2000, "rigid move carries the dimension line along");
  assert.strictEqual(sys.measureRecord(changed[0]), 3000, "measurement unchanged under rigid move");
  // Unrelated geometry → no change
  assert.deepStrictEqual(sys.trackDimensionDefpoints([rec], [wall(100, 100, 200, 200)], [wall(300, 100, 400, 200)], 1e-6), [], "dims unrelated to the moved geometry stay put");

  // ── Associativity: STRETCH one endpoint (3000 → 4500) ──
  const stretched = sys.trackDimensionDefpoints([rec], [wall(0, 0, 3000, 0)], [wall(0, 0, 4500, 0)], 1e-6);
  assert.strictEqual(stretched.length, 1);
  assert.strictEqual(stretched[0].p1.x, 0, "fixed endpoint stays");
  assert.strictEqual(stretched[0].p2.x, 4500, "stretched endpoint follows");
  assert.strictEqual(sys.measureRecord(stretched[0]), 4500, "re-measured after stretch");
  assert.strictEqual(stretched[0].placement.x, 1500, "one-sided stretch keeps the dim line offset");

  // ── Associativity: ROTATE/SCALE per-point deltas (endpoint mapping) ──
  const scaled = sys.trackDimensionDefpoints([rec], [wall(0, 0, 3000, 0)], [wall(0, 0, 6000, 0)], 1e-6);
  assert.strictEqual(sys.measureRecord(scaled[0]), 6000, "scale doubles the measured distance");

  // ── restyleBatch: N→M rebuild pairs ──
  const styleMap = new Map(styles.map((s) => [s.name, s]));
  const batch = sys.restyleBatch([rec], styleMap, ents, () => "3000.000");
  assert.ok(batch.before.length >= ents.length, "restyle collects every tagged entity");
  assert.strictEqual(batch.before.length, batch.after.length || batch.after.length, "batch is a flat N→M pair");
  const newText = batch.after.find((e) => e.type === "TEXT");
  assert.strictEqual(newText.value, "3000.000");
  assert.ok(!batch.before.some((e) => e.meta.dimId !== "dim-test-1"), "restyle only touches its own dimension");

  // ── Convert semantics (DIMUPDATE): record switched to another style rebuilds with that style ──
  const rec2 = { ...rec, styleName: "ISO-25 Large" };
  const conv = sys.buildDimEntities(rec2, styleMap.get("ISO-25 Large"), "3000.00");
  assert.strictEqual(conv.find((e) => e.type === "TEXT").height, 5, "converted record rebuilds with the target style geometry");

  // ── endpointsOf coverage ──
  assert.strictEqual(sys.endpointsOf({ type: "LINE", layer: "0", start: { x: 1, y: 2 }, end: { x: 3, y: 4 } }).length, 2);
  assert.strictEqual(sys.endpointsOf({ type: "LWPOLYLINE", layer: "0", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] }).length, 3);
  assert.strictEqual(sys.endpointsOf({ type: "CIRCLE", layer: "0", center: { x: 5, y: 5 }, radius: 1 }).length, 1);
  assert.strictEqual(sys.endpointsOf({ type: "TEXT", layer: "0", position: { x: 9, y: 9 }, height: 2, value: "a" }).length, 1);
  assert.strictEqual(sys.endpointsOf({ type: "SOLID", layer: "0" }).length, 0, "untransformed kinds expose no endpoints");

  // ── meta never leaks into DXF output ──
  const doc = { units: "mm", layers: [{ name: "0", color: 7 }, { name: "DIMS", color: 3 }], entities: ents, linetypes: {} };
  const dxf = typeof writer.writeDxf === "function" ? writer.writeDxf(doc) : writer.writeDxf(doc, "r12");
  assert.ok(typeof dxf === "string" && dxf.includes("3000.00"), "dimension text exports to DXF");
  assert.ok(!dxf.includes("dimId") && !dxf.includes("dim-test-1"), "in-memory meta is never serialized to DXF");

  // ── DIMALT: the bracketed alternate reading ──
  const inchAlt = { enabled: true, factor: 1 / 25.4, precision: 2, suffix: " in" };
  assert.strictEqual(sys.formatAlternate(100, { ...style, alternate: inchAlt }), "[3.94 in]", "100 mm reads 3.94 in");
  assert.strictEqual(sys.formatAlternate(100, style), undefined, "a style without alternate units adds nothing");
  assert.strictEqual(sys.formatAlternate(100, { ...style, alternate: { ...inchAlt, enabled: false } }), undefined, "the reading stays off until it is turned on");
  assert.strictEqual(
    sys.formatAlternate(10, { ...style, linearScale: 0.5, alternate: { enabled: true, factor: 1000, precision: 0, suffix: " mm" } }),
    "[5000 mm]", "DIMLFAC applies before the alternate multiplier",
  );
  assert.strictEqual(sys.alternateText(2.54, { enabled: true, factor: 1, precision: 1, suffix: "" }), "[2.5]", "the alternate value uses its own precision");
  const limitsStyle = { ...style, tolerance: { mode: "limits", upper: 0.35, lower: 0.1 }, alternate: inchAlt };
  const limitPair = sys.alternateLimits({ kind: "limits", upper: "40.35", lower: "39.90" }, 40, limitsStyle);
  assert.strictEqual(limitPair.upper, "40.35 [1.59 in]", "the upper limit carries its own alternate reading");
  assert.strictEqual(limitPair.lower, "39.90 [1.57 in]", "the lower limit carries its own alternate reading");
  assert.deepStrictEqual(
    sys.alternateLimits({ kind: "limits", upper: "a", lower: "b" }, 40, { ...style, tolerance: { mode: "limits", upper: 0, lower: 0 } }),
    { kind: "limits", upper: "a", lower: "b" }, "no alternate units leaves the pair untouched",
  );
  assert.ok(!("alternate" in style), "the stock styles start with alternate units off");
  const cloned = sys.cloneStyle({ ...style, alternate: inchAlt });
  cloned.alternate.factor = 2;
  assert.strictEqual(inchAlt.factor, 1 / 25.4, "cloning a style does not share the alternate settings");

  // ── Tolerance reaches the label the drawing prints ──
  const symStyle = { ...style, tolerance: { mode: "symmetrical", upper: 5, lower: 5 } };
  assert.strictEqual(sys.toleranceLabel("600.00 mm", 600, symStyle, "", " mm"), "600.00 mm ±5.00", "a symmetrical tolerance rides in the drawn label");
  const devLabel = sys.toleranceLabel("600.00 mm", 600, { ...style, tolerance: { mode: "deviation", upper: 5, lower: 2 } }, "", " mm");
  assert.deepStrictEqual(devLabel, { kind: "deviation", nominal: "600.00 mm", upper: "+5.00", lower: "−2.00" }, "a deviation splits into the stacked pair");
  const limitsLabel = sys.toleranceLabel("600.00 mm", 600, { ...style, tolerance: { mode: "limits", upper: 5, lower: 5 } }, "", " mm");
  assert.deepStrictEqual(limitsLabel, { kind: "limits", upper: "605.00 mm", lower: "595.00 mm" }, "limits print the two boundary readings");
  const symEnts = sys.buildDimEntities({ id: "dim-tol", styleName: "ISO-25", mode: "linear", layer: "DIMS", p1: { x: 0, y: 0 }, p2: { x: 600, y: 0 }, placement: { x: 300, y: 120 }, axis: "x" }, symStyle, sys.toleranceLabel("600.00 mm", 600, symStyle, "", " mm"));
  assert.strictEqual(symEnts.find((e) => e.type === "TEXT").value, "600.00 mm ±5.00", "the entity text carries the tolerance the style asks for");
  const devEnts = sys.buildDimEntities({ id: "dim-dev", styleName: "ISO-25", mode: "linear", layer: "DIMS", p1: { x: 0, y: 0 }, p2: { x: 600, y: 0 }, placement: { x: 300, y: 120 }, axis: "x" }, { ...style, tolerance: { mode: "deviation", upper: 5, lower: 2 } }, devLabel);
  assert.ok(devEnts.filter((e) => e.type === "TEXT").length >= 2, "a deviation stacks two texts on the dimension");


  // ── DIMALTU formats, DIMALTZ zero suppression, DIMALTRND rounding ──
  const fmt = (v, o) => sys.formatLengthValue(v, o);
  assert.strictEqual(fmt(1234.5678, { precision: 2 }), "1234.57", "decimal is the default format");
  assert.strictEqual(fmt(0.5, { precision: 4, zeroSuppress: 8 }), ".5000", "leading zeros drop on DIMALTZ 8");
  assert.strictEqual(fmt(12.5, { precision: 4, zeroSuppress: 12 }), "12.5", "trailing zeros drop on DIMALTZ 12");
  assert.strictEqual(fmt(30, { precision: 4, zeroSuppress: 4 }), "30", "DIMALTZ 4 drops both and the bare point");
  assert.strictEqual(fmt(0.5, { precision: 4, zeroSuppress: 4 }), ".5");
  assert.strictEqual(fmt(1234.5678, { format: "scientific", precision: 3 }), "1.235E+03", "scientific keeps a two-digit exponent");
  assert.strictEqual(fmt(0.0123, { format: "scientific", precision: 2 }), "1.23E-02");
  assert.strictEqual(fmt(63.25, { format: "engineering", precision: 2 }), "5'-3.25\"", "engineering is feet plus decimal inches");
  assert.strictEqual(fmt(3.25, { format: "engineering", precision: 2 }), "0'-3.25\"");
  assert.strictEqual(fmt(63.25, { format: "architectural", precision: 2 }), '5\'-3 1/4"', "architectural stacks the inch fraction");
  assert.strictEqual(fmt(3.25, { format: "fractional", precision: 2 }), '3 1/4"', "fractional is inches only");
  assert.strictEqual(fmt(3.25, { format: "architectural", precision: 2 }), '0\'-3 1/4"', "architectural always states the feet");
  assert.strictEqual(fmt(63.25, { format: "fractional", precision: 2 }), '63 1/4"');
  assert.strictEqual(fmt(3.13, { precision: 2, rounding: 0.25 }), "3.25", "DIMALTRND rounds to the multiple");
  assert.strictEqual(fmt(3.13, { precision: 2, rounding: 0 }), "3.13", "a zero rounding leaves the value alone");
  assert.strictEqual(sys.alternateText(100, { enabled: true, factor: 1, precision: 2, suffix: "", format: "architectural" }), '[8\'-4"]',
    "the alternate reading honours the format");
  assert.strictEqual(sys.alternateText(3.937, { enabled: true, factor: 1, precision: 4, suffix: "", format: "architectural" }), '[0\'-3 15/16"]',
    "precision picks the fraction denominator");

  console.log("DIMSTYLE + associative dimension system tests passed.");
} finally {
  fs.rmSync(out, { recursive: true, force: true });
}
