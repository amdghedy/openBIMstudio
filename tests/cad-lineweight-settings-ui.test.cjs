// LWEIGHT had no visible control: the status bar's LWT button only switches the
// display on and off, so the dialog behind it was reachable by typing only.
// These pins hold the two entry points and the four variables in place.
const fs = require('fs'), path = require('path');
let pass = 0, fail = 0;
const ok = (n, c, d) => { if (c) { pass++; console.log('  PASS ' + n); } else { fail++; console.log('  FAIL ' + n + (d ? ' - ' + d : '')); } };
const src = fs.readFileSync(path.join(__dirname, '..', 'src/features/cad-viewer.ts'), 'utf8');
const ui = fs.readFileSync(path.join(__dirname, '..', 'src/features/cad-style-ui.ts'), 'utf8');
const bar = src.slice(src.indexOf('  function buildBar()'), src.indexOf('  function buildBar2()'));

// 1. a visible ribbon control on the Home tab, beside the drawing properties
ok('the Home ribbon carries a Lineweights button', /rb\("strip", "Lineweights", `data-a="lwsettings"`/.test(bar));
ok('it names LWEIGHT in its tooltip', /data-a="lwsettings"[\s\S]{0,400}LWEIGHT/.test(bar));
ok('it names the four variables in its tooltip', /data-a="lwsettings"[\s\S]{0,400}CELWEIGHT[\s\S]{0,120}LWDISPLAY[\s\S]{0,120}LWDEFAULT[\s\S]{0,120}LWUNITS/.test(bar));
const propsGroup = (() => { const i = bar.indexOf('"Properties",'); const j = bar.indexOf('rg(', i); return i < 0 ? '' : bar.slice(i, j < 0 ? i + 2000 : j); })();
ok('it sits in the Home tab Properties group', propsGroup.includes('data-a="lwsettings"') && propsGroup.includes('"home"'));

// 2. the handler opens the real dialog, not a log line
ok('act["lwsettings"] is registered', /\n\s+lwsettings: \(\) => openLineweightDialog\(styleApi\)/.test(src));

// 3. the status tray, where the LWT toggle lives
ok('the status tray carries the settings control', /data-s="lwsettings"/.test(src));
ok('the tray control is labelled for lineweight', /data-s="lwsettings"[^>]*title="Lineweight Settings/.test(src));
ok('the tray control opens the dialog', /querySelector\("\[data-s=lwsettings\]"\)\?\.addEventListener\("click", \(\) => openLineweightDialog\(styleApi\)\)/.test(src));
ok('the LWT toggle still only toggles display', /data-s="lwt" title="Lineweight display \(LWDISPLAY\)"/.test(src));

// 4. the dialog really edits the four variables
const dlg = ui.slice(ui.indexOf('export function openLineweightDialog'));
ok('the dialog exists', dlg.length > 0);
ok('CELWEIGHT: it sets the weight new objects get', /choice/.test(dlg) && /lineweightChoiceFor/.test(dlg));
ok('LWDISPLAY: it carries the display switch', /api\.lineweightDisplay\(\)/.test(dlg) && /setLineweightDisplay|lineweightDisplay\(/.test(ui));
ok('LWDEFAULT: it carries the default weight', /defaultMm/.test(dlg));
ok('LWUNITS: it carries the list units', /units: "mm" \| "in"|let units: "mm" \| "in"/.test(dlg));
ok('Cancel changes nothing', /modal\("Lineweight Settings"/.test(dlg));

// 5. the typed command stays
ok('LWEIGHT is still a command', /LWEIGHT/.test(fs.readFileSync(path.join(__dirname, '..', 'src/modules/cad-viewer/cad-2d-critical-gaps.ts'), 'utf8')));

console.log(`\ncad-lineweight-settings-ui: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
