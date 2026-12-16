/**
 * A paragraph code in a note is a line break on the sheet, not letters.
 *
 * A note typed as "LINE1\P LINE2" keeps its code exactly as written (the DXF
 * writer puts `\P` back for every newline), so the SVG renderer is the one that
 * has to break the line. Before this the sheet and its PDF printed the code as
 * text on a single row while the file held the right thing.
 *
 * No browser: a minimal element shim records the SVG tree the real renderer
 * builds, and the assertions read that tree.
 *
 * Run: npx tsx tests/render-svg-mtext-lines.test.ts
 */
import assert from "node:assert/strict";

class El {
  tag: string;
  attrs: Record<string, string> = {};
  children: El[] = [];
  private own = "";
  constructor(tag: string) {
    this.tag = tag;
  }
  setAttribute(k: string, v: string) {
    this.attrs[k] = String(v);
  }
  setAttributeNS(_ns: string, k: string, v: string) {
    this.attrs[k] = String(v);
  }
  appendChild(c: El) {
    this.children.push(c);
    return c;
  }
  set textContent(v: string) {
    this.own = String(v);
  }
  get textContent(): string {
    return this.own || this.children.map((c) => c.textContent).join("");
  }
  /** Every descendant with this tag, in document order. */
  all(tag: string, out: El[] = []): El[] {
    for (const c of this.children) {
      if (c.tag === tag) out.push(c);
      c.all(tag, out);
    }
    return out;
  }
}

(globalThis as any).document = {
  createElementNS: (_ns: string, tag: string) => new El(tag),
};

const { renderSceneToSvg } = await import("../src/modules/views/renderers/svg");
const { emptyScene } = await import("../src/modules/views/scene");
type Scene2D = import("../src/modules/views/scene").Scene2D;

function sceneWithNote(text: string, extra: Record<string, unknown> = {}): Scene2D {
  const s: Scene2D = emptyScene();
  s.bounds = { minX: 0, minZ: 0, maxX: 100, maxZ: 50 };
  s.layers.annotation.push({
    kind: "text",
    x: 10,
    z: 10,
    text,
    anchor: "start",
    sizePt: 3,
    rotation: 0,
    color: "#000000",
    ...extra,
  } as any);
  return s;
}

const opts = { scale: 100, padding: 5, widthPx: 800, heightPx: 600 };
const render = (s: Scene2D) => renderSceneToSvg(s, opts) as unknown as El;

let pass = 0;
const t = (name: string, fn: () => void) => {
  try {
    fn();
    pass++;
    console.log("  PASS " + name);
  } catch (e) {
    console.log("  FAIL " + name + ": " + (e as Error).message);
    process.exitCode = 1;
  }
};

t("a \\P code draws two lines and prints no code", () => {
  const svg = render(sceneWithNote("LINE1\\P LINE2"));
  const texts = svg.all("text");
  assert.equal(texts.length, 1, "one text element");
  const spans = texts[0].all("tspan");
  assert.equal(spans.length, 2, `two lines, got ${spans.length}`);
  assert.deepEqual(spans.map((s) => s.textContent), ["LINE1", " LINE2"]);
  assert.ok(!svg.all("text").some((n) => n.textContent.includes("\\P")), "the code leaked into the sheet");
});

t("the second line sits one line pitch below the first", () => {
  const svg = render(sceneWithNote("A\\PB"));
  const spans = svg.all("text")[0].all("tspan");
  const y0 = Number(spans[0].attrs.y);
  const y1 = Number(spans[1].attrs.y);
  // SVG y runs down and the renderer flips z, so a lower line has the larger y.
  assert.ok(y1 > y0, `line 2 must sit below line 1 (${y0} -> ${y1})`);
  // 3 pt at 100:1 is 0.3 world units; the CAD line pitch is 5/3 of the text height.
  assert.equal(Math.round((y1 - y0) * 1e6) / 1e6, 0.5, "one line pitch apart");
});

t("a real newline draws the same two lines", () => {
  const svg = render(sceneWithNote("LINE1\nLINE2"));
  assert.deepEqual(svg.all("text")[0].all("tspan").map((s) => s.textContent), ["LINE1", "LINE2"]);
});

t("an escaped backslash is a backslash, not a break", () => {
  const svg = render(sceneWithNote("C:\\\\P"));
  const texts = svg.all("text");
  assert.equal(texts[0].all("tspan").length, 0, "no line break for \\\\P");
  assert.equal(texts[0].textContent, "C:\\P");
});

t("a single-line note keeps its plain text content", () => {
  const svg = render(sceneWithNote("one line"));
  assert.equal(svg.all("text")[0].textContent, "one line");
});

console.log(`=== Result: ${pass} passed, ${process.exitCode ? "1+" : "0"} failed ===`);
