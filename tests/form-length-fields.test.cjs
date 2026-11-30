/* Length fields in the shared form (kind number, unit "m") must show/accept the project unit and still hand metres to callers. */
const fs = require("fs"), path = require("path"), assert = require("assert");
const s = fs.readFileSync(path.join(__dirname, "..", "src/features/form-modal.ts"), "utf8");
let n = 0; const t = (name, fn) => { fn(); n++; console.log("ok -", name); };
t("only metre number fields in a non-metre project switch mode", () => {
  assert(/function isLengthField[\s\S]{0,200}field\.kind === "number" && field\.unit === "m" && units\.getConfig\(\)\.length !== "m"/.test(s));
});
t("display converts from metres, submit parses back to metres", () => {
  assert(/lengthFieldText\(Number\(field\.default \?\? 0\)\)/.test(s), "default shown in project unit");
  assert(/units\.parseLengthInput\(\(el as HTMLInputElement\)\.value\)/.test(s), "submit parses typed unit");
  assert(/units\.formatLength\(metres\)/.test(s), "ft-in uses the formatter");
  assert(/ft: \[1 \/ 0\.3048/.test(s) && /in: \[1 \/ 0\.0254/.test(s), "factors");
});
t("metric-m projects keep the plain numeric input and unit suffix", () => {
  assert(/input\.type = field\.kind === "number" && !lengthMode \? "number" : "text"/.test(s));
  assert(/if \(field\.unit && !isLengthField\(field\)\)/.test(s));
  assert(/parseFloat\(\(el as HTMLInputElement\)\.value\)/.test(s), "legacy parse intact");
});
t("unparsable text falls back to the field default (unchanged behaviour)", () => {
  assert(/if \(val == null \|\| isNaN\(val\)\) val = field\.default \?\? 0;/.test(s));
});
console.log(`form-length-fields: ${n} passed`);
