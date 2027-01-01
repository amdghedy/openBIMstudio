/* The parametric family panel's status line must report what was selected and
 * that Place arms a click. It used to be a placeholder nothing ever replaced,
 * so a working selection looked like a no-op to anyone reading the panel. */
const fs = require("fs"), path = require("path"), assert = require("assert");
const rd = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
let n = 0; const t = (name, fn) => { fn(); n++; console.log("ok -", name); };
const panel = rd("src/features/parametric-family-panel.ts");

t("the status node is written by code, not left as placeholder text", () => {
  assert(/function setPanelStatus\(text: string\): void/.test(panel), "setPanelStatus helper is missing");
  assert(/querySelector\("\[data-status\]"\)/.test(panel), "setPanelStatus must write [data-status]");
});

t("choosing a family reports it in the status line", () => {
  const change = panel.slice(panel.indexOf('[data-family]")?.addEventListener("change"'), panel.indexOf('[data-type]")?.addEventListener("change"'));
  assert(/setPanelStatus\(/.test(change), "the family change handler must set the status");
  assert(/fam\.types\?\.length/.test(change) && /fam\.parameters\?\.length/.test(change), "the status must carry the family's type and parameter counts");
  assert(/fam\.name/.test(change), "the status must name the family");
});

t("arming the place tool says a viewport click is next", () => {
  const place = panel.slice(panel.indexOf('act === "place"'), panel.indexOf('act === "apply-type"'));
  assert(/setPanelStatus\(`Place tool armed for \$\{fam\.name\}: click in the viewport to place it\.`\)/.test(place),
    "the place path must say it armed a tool and that a viewport click places the instance");
});

console.log(`family-panel-status: ${n} passed`);
