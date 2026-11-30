/**
 * SOURCE-CONTRACT test (reads the CSS text; does not render). The Modify/options
 * bars used to be a fixed 1180px wide at z-index 180, so at wide viewports they
 * covered the headers and close buttons of docked panels (z 58 Family Browser).
 * The bars must size to their content and sit below panels. Real rendering was
 * checked by hand on the deployed site.
 */
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert");
for (const f of ["src/style.css", "src/styles.css"]) {
  const css = fs.readFileSync(path.join(__dirname, "..", f), "utf8");
  const block = (sel) => {
    const m = css.match(new RegExp("(?:^|\\n)" + sel.replace(/[.]/g, "\\.") + "\\s*\\{([^}]*)\\}"));
    assert.ok(m, `${f}: missing ${sel} block`);
    return m[1];
  };
  for (const sel of [".obs-bim-options", ".obs-bim-contextual"]) {
    const b = block(sel);
    assert.match(b, /width:\s*fit-content/, `${f} ${sel} must size to content`);
    assert.match(b, /max-width:\s*min\(96%,\s*1180px\)/, `${f} ${sel} keeps its max width`);
  }
  assert.match(css, /\.obs-bim-contextual,\s*\.obs-bim-options\s*\{\s*z-index:\s*55;?\s*\}/, `${f}: bars sit below panels`);
}
console.log("options-bar-panel-overlap: ok");
