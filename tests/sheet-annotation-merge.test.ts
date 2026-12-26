/**
 * A sheet viewport must draw BOTH halves of the annotation layer.
 *
 * The plan generator puts grid bubbles and matchlines on `layers.annotation`;
 * buildAnnotationLayer puts dimensions, tags, notes, callouts and revision
 * clouds on it. The sheet composers used to assign the second over the first,
 * so every published sheet lost its bubbles and its matchlines while the plan
 * showed them. This pins the merge, and pins that no composer goes back to
 * replacing the layer.
 */
import { withAnnotationLayer } from '../src/modules/views/scene-annotation-merge';
import { readFileSync } from 'node:fs';

let pass = 0;
let fail = 0;
function t(name: string, fn: () => void) {
  try { fn(); pass++; console.log('  PASS ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + ': ' + (e as Error).message); }
}
const eq = (a: unknown, b: unknown, what: string) => {
  const x = JSON.stringify(a), y = JSON.stringify(b);
  if (x !== y) throw new Error(`${what}: expected ${y}, got ${x}`);
};

const bubble = { kind: 'circle', cx: 0, cz: 0, r: 1, stroke: { color: '#a04a4a', widthPt: 0.35, dash: null } };
const bubbleLabel = { kind: 'text', x: 0, z: 0, text: 'A', anchor: 'middle', sizePt: 4, rotation: 0, color: '#a04a4a' };
const matchline = { kind: 'polyline', points: [[-2, -3], [12, -3]], closed: false, stroke: { color: '#7c2d12', widthPt: 0.7, dash: [4, 1.5] } };
const matchLabel = { kind: 'text', x: -2, z: -3, text: 'ML-1', anchor: 'middle', sizePt: 3, rotation: 0, color: '#7c2d12' };
const dimension = { kind: 'text', x: 5, z: -1, text: '100.00', anchor: 'middle', sizePt: 2.5, rotation: 0, color: '#1a1a1a' };

function baseScene() {
  return {
    units: 'mm',
    layers: {
      below: [], grid: [], project: [], overhead: [], cut: [], symbols: [],
      annotation: [bubble, bubbleLabel, matchline, matchLabel],
    },
  } as any;
}

t('the generator\'s bubbles and matchline survive the annotation layer being added', () => {
  const scene = withAnnotationLayer(baseScene(), [dimension]);
  eq(scene.layers.annotation.length, 5, 'annotation entity count');
  eq(scene.layers.annotation.map((e: any) => e.kind), ['circle', 'text', 'polyline', 'text', 'text'], 'order: generator first, then the layer');
  eq(scene.layers.annotation[2], matchline, 'the matchline is still the same entity');
  eq(scene.layers.annotation[4], dimension, 'the dimension is added after it');
});

t('the other layers are untouched and nothing is shared with the input', () => {
  const base = baseScene();
  const scene = withAnnotationLayer(base, [dimension]);
  eq(scene.layers.cut, [], 'cut layer');
  eq(base.layers.annotation.length, 4, 'the input scene is not mutated');
  if (scene.layers === base.layers) throw new Error('the layers object was reused');
});

t('an empty annotation layer leaves the generator\'s entities alone', () => {
  const scene = withAnnotationLayer(baseScene(), []);
  eq(scene.layers.annotation.length, 4, 'annotation entities');
});

t('every composer merges instead of replacing the annotation layer', () => {
  const files = {
    'sheet-composer.ts': readFileSync('src/modules/sheets/sheet-composer.ts', 'utf8'),
    'sheet-pdf.ts': readFileSync('src/modules/export/sheet-pdf.ts', 'utf8'),
    'batch-plotter.ts': readFileSync('src/modules/export/batch-plotter.ts', 'utf8'),
    'sheets-2d-panel.ts': readFileSync('src/features/sheets-2d-panel.ts', 'utf8'),
  };
  for (const [name, src] of Object.entries(files)) {
    if (/annotation:\s*ann\.entities/.test(src)) throw new Error(`${name} still replaces the annotation layer`);
    if (/scene\.layers\.annotation\s*=\s*ann\.entities/.test(src)) throw new Error(`${name} still assigns ann.entities over the layer`);
  }
  if (!/withAnnotationLayer\(base, ann\.entities, ann\.detailEntities\)/.test(files['sheet-composer.ts'])) throw new Error('sheet-composer does not use the merge');
  if (!/withAnnotationLayer\(base, ann\.entities, ann\.detailEntities\)/.test(files['sheet-pdf.ts'])) throw new Error('sheet-pdf does not use the merge');
  if (!/withAnnotationLayer\(scene, ann\.entities, ann\.detailEntities\)/.test(files['batch-plotter.ts'])) throw new Error('batch-plotter does not merge');
  if (!/withAnnotationLayer\(base, ann\.entities, ann\.detailEntities\)/.test(files['sheets-2d-panel.ts'])) throw new Error('the on-screen sheet panel does not use the merge');
});

t('the generator really does put bubbles and matchlines on the annotation layer', () => {
  const plan = readFileSync('src/modules/views/generators/plan.ts', 'utf8');
  if (!/t\.bubble \? scene\.layers\.annotation : scene\.layers\.symbols/.test(plan)) throw new Error('grid bubbles are not on the annotation layer');
  if (!/for \(const m of annotationCategoryVisible\(vg, \"Matchlines\"\) \? planView\.matchlines/.test(plan)) throw new Error('the matchline loop is gone');
  const pushes = (plan.match(/scene\.layers\.annotation\.push\(/g) || []).length;
  if (pushes < 2) throw new Error(`expected the bubble, matchline and label pushes, found ${pushes}`);
});

console.log(`sheet-annotation-merge: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
