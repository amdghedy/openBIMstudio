// The Images panel: IMAGEATTACH / IMAGEFOLDER were typed commands only, so a
// drawing that arrived with its images beside it stayed blank unless the user
// knew the command name. These pins hold the visible entry points in place.
const fs = require('fs'), path = require('path'), assert = require('assert');
let pass = 0, fail = 0;
const ok = (n, c, d) => { if (c) { pass++; console.log('  PASS ' + n); } else { fail++; console.log('  FAIL ' + n + (d ? ' - ' + d : '')); } };
const src = fs.readFileSync(path.join(__dirname, '..', 'src/features/cad-viewer.ts'), 'utf8');
const L = src.split('\n');
const between = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b); return i < 0 || j < 0 ? '' : src.slice(i, j); };

// 1. the side panel exists in the drawing workspace, with its own controls
ok('the side column carries an Images section', /<span>Images<\/span>/.test(src));
ok('the Images section has a container', src.includes('data-r="images"'));
ok('the section header supplies one file', /data-r="img-attach"[\s\S]{0,300}IMAGEATTACH/.test(src));
ok('the section header supplies a folder', /data-r="img-folder"[\s\S]{0,300}IMAGEFOLDER/.test(src));
ok('both header buttons are wired', /\$\("img-attach"\)\.onclick = \(\) => imageAttachCmd\(\)/.test(src) && /\$\("img-folder"\)\.onclick = \(\) => imageFolderCmd\(\)/.test(src));

// 2. the ribbon has an Images group on the Insert tab with the same two actions
const bar = between('  function buildBar()', '  function buildBar2()');
ok('a ribbon group is labelled Images', /rg\(\s*\n\s*"Images",/.test(bar));
ok('the group offers Attach Image', /rb\("file", "Attach", `data-a="imgattach"`/.test(bar));
ok('the group offers Attach Folder', /rb\("folder", "Folder", `data-a="imgfolder"`/.test(bar));
ok('the group offers the reference list', /rb\("inspect", "List", `data-a="imglist"`/.test(bar));
ok('the group sits on the insert tab', /rg\(\s*\n\s*"Images",[\s\S]{0,1400}?"insert",\n      \) \+/.test(bar));

// 3. every one of those buttons has a handler, or it is a button that does nothing
for (const id of ['imgattach', 'imgfolder', 'imglist']) {
  ok(`act["${id}"] is registered`, new RegExp(`\\n\\s+${id}: \\(\\) =>`).test(src));
}
ok('imgattach runs the attach command', /imgattach: \(\) => imageAttachCmd\(\)/.test(src));
ok('imgfolder runs the folder command', /imgfolder: \(\) => imageFolderCmd\(\)/.test(src));

// 4. the panel lists what the drawing wants and what is supplied
const render = between('  function buildImages(', '  /* ── Layers ── */');
ok('the panel reads the drawing\'s references', /drawingImages\(\)/.test(render));
ok('it reports the supplied count', /of \$\{named\.length\} supplied/.test(render));
ok('a supplied reference is marked supplied', /supplied<\/span>/.test(render));
ok('a reference with a path but no file is marked missing', /missing<\/span>/.test(render));
ok('a reference with no resolved path is marked as such', /no path<\/span>/.test(render));
ok('a missing reference carries its own Attach control', /data-ia="1"/.test(render) && /b\.onclick = \(\) => imageAttachCmd\(\)/.test(render));
ok('the empty state does not claim an image was supplied', /references no raster images/.test(render));

// 5. it is rebuilt wherever the layer list is, so it cannot go stale
ok('the section stays hidden when the drawing references no rasters', /const show = force \|\| list\.length > 0;/.test(render) && /imagesEl\.style\.display = show/.test(render));
ok('Image List reveals it on demand', /buildImages\(true\)/.test(src));
ok('buildLayers rebuilds the Images panel', /function buildLayers\(\) \{[\s\S]{0,400}buildImages\(\);/.test(src));
ok('supplying files rebuilds it', /draw\(\);\n    buildImages\(\);/.test(src));

// 6. the typed commands stay: the panel is an entry point, not a replacement
ok('IMAGEATTACH is still a command', /cmd === "IMAGEATTACH"/.test(src));
ok('IMAGEFOLDER is still a command', /cmd === "IMAGEFOLDER"/.test(src));
ok('IMAGELIST is still a command', /function listImages\(\)/.test(src));

console.log(`\ncad-images-panel: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
