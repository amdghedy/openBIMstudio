export * from "./types";

// NOTE: the setup bag below used require("./types") — dead on arrival in a
// Vite ESM browser bundle (same bug parametric-constraints had). The bag now
// goes through proper static ESM imports, so the legend/CSV/assign flows it
// exposes actually run.
import {
  loadKeynoteFile,
  getKeynote,
  listKeynotes,
  searchKeynotes,
  assignKeynote,
  getAssignments,
  removeAssignment,
  generateLegend,
  legendToCSV,
  nextKeynoteNumber,
} from "./types";
import { keynoteTagGeometry, keynoteLegendRows, keynoteTagsFromAssignments } from "./render";

let installed = false;
let keynotesApi: any = null;
export function setupKeynotes() {
  if (installed) return keynotesApi;
  installed = true;
  keynotesApi = {
    loadFile: (text: string) => loadKeynoteFile(text),
    get: (code: string) => getKeynote(code),
    list: () => listKeynotes(),
    search: (q: string) => searchKeynotes(q),
    assign: (a: any) => assignKeynote(a),
    getAssignments: (viewId: string | null) => getAssignments(viewId),
    removeAssignment: (elId: string, vId: string | null) => removeAssignment(elId, vId),
    legend: () => generateLegend(),
    legendCSV: () => legendToCSV(),
    nextNumber: (viewId: string | null) => nextKeynoteNumber(viewId),
    /** Tags this view draws, joined to element anchors: what the canvas paints. */
    tags: (viewId: string | null, anchorOf: (id: string) => [number, number] | null) =>
      keynoteTagsFromAssignments(
        getAssignments(viewId),
        anchorOf,
        new Map(listKeynotes().map((k) => [k.code, k.title])),
      ),
    geometry: (tags: any[], style?: { mode: "number" | "code"; radiusM?: number }) => keynoteTagGeometry(tags as any, style),
    legendRows: (tags: any[]) => keynoteLegendRows(tags as any),
  };
  console.log("[keynotes] ready. Load a keynote file via the keynotes feature api.");
  return keynotesApi;
}
export function isReady() { return installed; }
