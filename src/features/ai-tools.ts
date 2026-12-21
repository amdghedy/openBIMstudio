/**
 * Tool registry for the AI chat.
 *
 * Every cross-module import is dynamic (via `await import(...)`) so a
 * missing helper file does not break the build. If a tool's dependency
 * is not present at runtime, the tool returns a clear error to the model.
 */
import { ctx } from "../core/context";
import { services } from "../core/services";
import { listCommands, registerCommand } from "./command-palette";

/* ═════════════════════════════════════════════════════════════════════════
   Types (inlined — no cross-module import needed)
   ═════════════════════════════════════════════════════════════════════════ */
export interface ToolDef {
  name: string;
  description: string;
  parameters: {
    type: "object";
    properties: Record<string, any>;
    required?: string[];
  };
}

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, any>;
  extraContent?: Record<string, any>;
}

export interface ToolResult {
  ok: boolean;
  data?: any;
  error?: string;
}

/** Irreversible or destructive operations that always need explicit approval. */
const DESTRUCTIVE_TOOLS = new Set<string>([
  "clear_all_elements",
  "delete_elements",
  "clear_index",
]);

/** Operations that write to the project or create persistent artifacts. */
const WRITE_TOOLS = new Set<string>([
  "create_linear_elements",
  "create_room",
  "create_walls_from_cad",
  "create_issue",
  "create_schedule",
  "run_cad_command",
]);

export function isDestructiveTool(name: string): boolean {
  return DESTRUCTIVE_TOOLS.has(name);
}

/**
 * Read-only tools may run immediately. Any tool that changes authored model
 * geometry or creates a persistent project artifact must be approved first.
 */
export function requiresUserApproval(name: string, args: Record<string, any> = {}): boolean {
  // A drawing dry-run only analyzes geometry and does not write to the project.
  if (name === "create_walls_from_cad" && args.dryRun === true) return false;
  return DESTRUCTIVE_TOOLS.has(name) || WRITE_TOOLS.has(name);
}

/* ═════════════════════════════════════════════════════════════════════════
   Tool definitions
   ═════════════════════════════════════════════════════════════════════════ */
export const TOOLS: ToolDef[] = [
  // ── App state & commands ───────────────────────────────────────────
  {
    name: "get_app_state",
    description:
      "Returns the current app state: loaded models, current selection, " +
      "active authoring tool, camera projection, current project name, and " +
      "the current element count. Call this first if you need context.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "get_project_brief",
    description:
      "Returns what the open project contains, as facts: project name/units/status, " +
      "authored element count by type, levels, sheets with their titleblocks, " +
      "revision count and latest revision, and issue totals. Call this before " +
      "answering any question about project scope, contents, drawings or status; " +
      "never estimate those numbers.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "list_overdue_issues",
    description:
      "Lists the issues that are past their due date, most late first: id, title, " +
      "assignee and how many days late, capped at 20 rows. get_project_brief only " +
      "counts late issues; call this when the question is which ones and who owns them.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "list_revisions",
    description:
      "Lists the project's revisions, newest first: label, date, status, the sheets each " +
      "covered, who issued and approved it, and how many elements it changed. Use it when " +
      "the question is which revision is current, what a revision covered, or who issued it.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "get_team_workload",
    description:
      "Returns who is carrying the project's open work: every person on the roster with " +
      "their open and late counts, the issues behind those counts (title and how late or " +
      "when due), the work assigned to nobody, the assignees who are not on the roster, and " +
      "totals. get_project_brief names the team but not their load; call this when the " +
      "question is who is overloaded, who is late, or who owns a specific open issue.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "list_commands",
    description:
      "Lists every command registered in the app. Each entry has an id, " +
      "label, category, and optional hint. Use the id with run_command.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "run_command",
    description:
      "Executes a command by id. Call list_commands first to find the " +
      "right id. Returns success or the error the command threw.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "The command id from list_commands" },
      },
      required: ["id"],
    },
  },

  // ── Selection & view ───────────────────────────────────────────────
  {
    name: "select_by_category",
    description:
      "Selects every element of an IFC category. Example: 'IFCDOOR' selects " +
      "all doors in every loaded model. Use addToSelection to keep the " +
      "current selection.",
    parameters: {
      type: "object",
      properties: {
        category: { type: "string" },
        modelId: { type: "string" },
        addToSelection: { type: "boolean" },
      },
      required: ["category"],
    },
  },
  {
    name: "focus_camera",
    description:
      "Zooms the camera to fit the current selection, or the whole scene " +
      "if nothing is selected.",
    parameters: { type: "object", properties: {} },
  },

  // ── Model inspection ───────────────────────────────────────────────
  {
    name: "get_model_categories",
    description:
      "Returns the count of elements per IFC category for a given model, " +
      "or for all models if modelId is omitted.",
    parameters: {
      type: "object",
      properties: { modelId: { type: "string" } },
    },
  },
  {
    name: "get_element_properties",
    description:
      "Reads all attributes and property sets of one element.",
    parameters: {
      type: "object",
      properties: {
        modelId: { type: "string" },
        localId: { type: "number" },
      },
      required: ["modelId", "localId"],
    },
  },
  {
    name: "get_element_evidence",
    description:
      "Returns a source-labelled evidence record for one loaded BIM element, " +
      "including model identity, model-scoped localId, IFC GlobalId when present, " +
      "category, attributes and property sets. Use this when an answer needs " +
      "traceable element facts. Never treat localId as globally unique.",
    parameters: {
      type: "object",
      properties: {
        modelId: { type: "string", description: "Exact loaded model id from get_app_state" },
        localId: { type: "integer", minimum: 0, description: "Element localId within that model" },
      },
      required: ["modelId", "localId"],
    },
  },
  {
    name: "query_elements",
    description:
      "Finds elements of a category that match a property filter. " +
      "Operators: eq, neq, gt, gte, lt, lte, contains.",
    parameters: {
      type: "object",
      properties: {
        category: { type: "string" },
        modelId: { type: "string" },
        filters: { type: "object" },
        limit: { type: "number" },
      },
      required: ["category"],
    },
  },

  {
    name: "get_slab_metrics",
    description:
      "Measures a slab: its plan area and its total volume. Finds the slab by name (exact first, then part of the name) or by id; with no name and exactly one slab in the project, measures that one. " +
      "Returns the numbers in the project's units together with the slab it matched and the thickness used. The area is the slab's OUTER plan boundary - openings modelled as separate elements are not subtracted - so the reply must say that rather than present a net area.",
    parameters: {
      type: "object",
      properties: {
        slab: { type: "string", description: "Slab name, or part of it" },
        slabId: { type: "string", description: "Slab element id" },
      },
    },
  },

  // ── Analysis ───────────────────────────────────────────────────────
  {
    name: "run_clash_test",
    description:
      "Runs a clash detection test between Selection A and Selection B.",
    parameters: {
      type: "object",
      properties: {
        tolerance: { type: "number" },
        clearance: { type: "number" },
      },
    },
  },
  {
    name: "summarize_clashes",
    description: "Groups the last clash test's results by category pair and kind.",
    parameters: { type: "object", properties: {} },
  },

  // ── Issues ─────────────────────────────────────────────────────────
  {
    name: "create_issue",
    description: "Creates a BCF issue from the current viewpoint.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string" },
        description: { type: "string" },
        priority: { type: "string" },
      },
      required: ["title"],
    },
  },

  // ── Semantic search ────────────────────────────────────────────────
  {
    name: "semantic_search",
    description:
      "Searches element descriptions by meaning. If the index is empty, " +
      "call build_semantic_index first.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "number" },
      },
      required: ["query"],
    },
  },
  {
    name: "build_semantic_index",
    description:
      "Builds or refreshes the semantic search index. Requires an embedding " +
      "provider (Ollama or OpenAI-compatible).",
    parameters: {
      type: "object",
      properties: {
        modelId: { type: "string" },
        maxPerModel: { type: "number" },
      },
    },
  },

  // ── Scheduling ─────────────────────────────────────────────────────
  {
    name: "list_schedule_templates",
    description:
      "Lists the built-in schedule templates (Door, Window, Wall, Room, " +
      "Material, MEP, Cost, BOQ, 4D, IDS, Model Health, plus international " +
      "BOQ variants for UK/Germany/US/China/Japan/India/Australia).",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "run_schedule",
    description:
      "Runs a schedule by template id and returns totals plus sample rows.",
    parameters: {
      type: "object",
      properties: {
        templateId: { type: "string" },
        maxRows: { type: "number" },
      },
      required: ["templateId"],
    },
  },
  {
    name: "schedule_diff",
    description:
      "Compares the current schedule to its most recent saved snapshot.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "list_saved_schedules",
    description: "Lists the user-saved schedule definitions.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "list_schedule_columns",
    description:
      "Lists available column keys and the IFC category catalog. Call " +
      "this before create_schedule.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "create_schedule",
    description:
      "Creates and saves a custom schedule. Columns and grouping must be " +
      "chosen from list_schedule_columns; a column may also be an " +
      "arbitrary parameter field written as param:<name>. Give either " +
      "category (single) or categories (multi-category: rows matching " +
      "any listed category), or neither for all elements. Optional " +
      "filters: [{field, op, value}] row filters (AND; op one of " +
      "eq/neq/gt/gte/lt/lte/contains/empty/notempty; field is a column " +
      "key or param:<name>). Optional kind: \"standard\" (default), " +
      "\"key\" (needs keySchedule {keyParameter, drivenFields, keys?}) or " +
      "\"material\" (material takeoff; materialTakeoff {includeLayers}). " +
      "Optional embedded {relation: hosted|in-room, category, columns} " +
      "for a standard schedule.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" },
        category: { type: "string" },
        categories: { type: "array", items: { type: "string" } },
        columns: { type: "array", items: { type: "string" } },
        grouping: { type: "array", items: { type: "string" } },
        sortBy: { type: "string" },
        filters: {
          type: "array",
          items: {
            type: "object",
            properties: {
              field: { type: "string" },
              op: { type: "string" },
              value: { type: ["string", "number"] },
            },
            required: ["field", "op"],
          },
        },
        useCostData: { type: "boolean" },
        useLiveQuantities: { type: "boolean" },
        kind: { type: "string", enum: ["standard", "key", "material"] },
        keySchedule: {
          type: "object",
          properties: {
            keyParameter: { type: "string" },
            drivenFields: { type: "array", items: { type: "string" } },
            keys: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  name: { type: "string" },
                  values: { type: "object" },
                },
                required: ["name"],
              },
            },
          },
          required: ["keyParameter", "drivenFields"],
        },
        embedded: {
          type: "object",
          properties: {
            relation: { type: "string", enum: ["hosted", "in-room"] },
            category: { type: ["string", "null"] },
            columns: { type: "array", items: { type: "string" } },
          },
          required: ["relation", "columns"],
        },
        materialTakeoff: {
          type: "object",
          properties: { includeLayers: { type: "boolean" } },
        },
      },
      required: ["name"],
    },
  },
  {
    name: "run_saved_schedule",
    description: "Runs a saved schedule by its id.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string" },
        maxRows: { type: "number" },
      },
      required: ["id"],
    },
  },

  // ── Native linear modeling ──────────────────────────────────────────
  {
    name: "create_linear_elements",
    description:
      "Creates real native authored linear BIM elements in the active project using the platform's authoring engine and undo/redo history. Supported types: wall, beam, strip, duct, pipe, cable-tray, conduit, mline. Coordinates are metres in the plan X/Z plane; elevation is metres on Y. Each segment needs distinct start and end [x,z] coordinates. Do not invent coordinates: ask the user for a start point/direction or use coordinates explicitly established in the conversation. For a wall, thickness is wall thickness and height is vertical height. The tool reports the elements actually committed.",
    parameters: {
      type: "object",
      properties: {
        type: { type: "string", enum: ["wall", "beam", "strip", "duct", "pipe", "cable-tray", "conduit", "mline"] },
        segments: {
          type: "array",
          minItems: 1,
          maxItems: 100,
          items: {
            type: "object",
            properties: {
              start: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2, description: "Start [x,z] in metres." },
              end: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2, description: "End [x,z] in metres." },
              elevation: { type: "number", description: "Base elevation in metres." },
              thickness: { type: "number", exclusiveMinimum: 0, description: "Width/thickness in metres, as appropriate for the element type." },
              height: { type: "number", exclusiveMinimum: 0, description: "Vertical height/depth in metres, as appropriate for the element type." }
            },
            required: ["start", "end"]
          },
          description: "One or more straight native elements to create."
        },
        elevation: { type: "number", description: "Default base elevation in metres for segments without their own elevation." },
        thickness: { type: "number", exclusiveMinimum: 0, description: "Default thickness/width in metres." },
        height: { type: "number", exclusiveMinimum: 0, description: "Default height/depth in metres." },
        locationLine: { type: "string", enum: ["wall-centerline", "core-centerline", "finish-exterior", "finish-interior", "core-exterior", "core-interior"], description: "Wall placement reference line. Defaults to wall-centerline." }
      },
      required: ["type", "segments"]
    }
  },

  // ── Natural-language modelling: words to a real room ───────────────
  // Keyless path — the parser, planner and executor are local-only, so
  // this works with no API key; the chat itself still needs its provider
  // key, and the user approves the write first (WRITE_TOOLS).
  {
    name: "create_room",
    description:
      "Models a rectangular room from a plain sentence, using the platform's authoring engine and undo/redo history — four native walls plus hosted doors and windows. Say e.g. \"draw a 4×6 room with a door and two windows\". Dimensions are metres (x, × or by; m/mm/cm units work). Openings take counts in words or digits (\"two windows\", \"3 doors\") and optional widths (\"1.2 m wide windows\", \"0.9 m door\"); wall height is \"3 m high\" (default 3.0 m). Doors go on the south wall, windows fill north, then east, then west. The tool reports the elements actually committed, or a clear error naming what the sentence was missing — it never invents a room. Use this instead of create_linear_elements when the user describes a room in words.",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string", description: "The room description in plain words, e.g. \"draw a 4×6 room with a door and two windows\"." },
      },
      required: ["text"],
    },
  },

  // ── Auto-modelling from linked drawing ─────────────────────────────────
  {
    name: "list_cad_links",
    description:
      "Lists linked drawing drawings (DWG/DXF) with their layers, line counts per layer and whether a layer looks like walls. Call this before creating elements from a drawing link.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "create_walls_from_cad",
    description:
      "Detects the walls in a linked drawing drawing and models them as native walls. Pairs the two parallel face lines of each wall into ONE centre-line wall with the measured thickness, merges broken/duplicate lines, bridges door and window openings, and joins corners. " +
      "If no layers are given, layers whose names look like walls are used. Use dryRun=true to report what would be created without creating anything. Use includeSingleLines=true when the drawing shows each wall as a single line.",
    parameters: {
      type: "object",
      properties: {
        linkId: { type: "string", description: "drawing link id (default: the only / first link)." },
        layers: { type: "array", items: { type: "string" }, description: "Layer names to read. Default: auto-detect wall layers." },
        height: { type: "number", description: "Wall height in metres (default 3)." },
        defaultThickness: { type: "number", description: "Thickness (m) for single-line walls (default 0.2)." },
        minThickness: { type: "number", description: "Thinnest wall in metres (default 0.05)." },
        maxThickness: { type: "number", description: "Thickest wall in metres (default 0.6)." },
        includeSingleLines: { type: "boolean", description: "Also create walls from lines that have no parallel partner." },
        bridgeGap: { type: "number", description: "Largest opening (m) bridged into one wall (default 1.2; 0 disables)." },
        dryRun: { type: "boolean", description: "Only analyse; do not create walls." },
      },
    },
  },

  // ── 2D drawing engine (docked AI copilot) ────────────────────────────
  {
    name: "get_cad_state",
    description:
      "2D drawing engine state: whether the 2D drafting engine is open, and for " +
      "the active drawing its name, modified flag, entity count, active tool " +
      "and current ribbon tab. Call this before any 2D drawing command.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "run_cad_command",
    description:
      "Runs a command in the active 2D drawing drawing exactly like the user " +
      "typing it in the command line: command name plus optional arguments " +
      "separated by spaces (e.g. 'ZOOM E', 'LAYER S WALL', 'FILLET R 50'). " +
      "Commands are standard drafting names (LINE, PLINE, CIRCLE, ARC, RECTANG, " +
      "MOVE, COPY, OFFSET, TRIM, EXTEND, FILLET, HATCH, TEXT, MTEXT, LAYER, " +
      "ZOOM, ERASE, UNDO, ...). Changes the drawing — approval required. " +
      "Call get_cad_state first.",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "Command-line text, e.g. 'ZOOM E' or 'LAYER M WALL'." },
      },
      required: ["command"],
    },
  },

  // ── Destructive ────────────────────────────────────────────────────
  {
    name: "delete_elements",
    description:
      "Deletes specified authored elements by id. Requires user approval.",
    parameters: {
      type: "object",
      properties: { ids: { type: "array", items: { type: "string" } } },
      required: ["ids"],
    },
  },
  {
    name: "clear_all_elements",
    description: "Deletes every authored element. Requires user approval.",
    parameters: { type: "object", properties: {} },
  },
];

/* ═════════════════════════════════════════════════════════════════════════
   Executor
   ═════════════════════════════════════════════════════════════════════════ */
export async function executeTool(call: ToolCall): Promise<ToolResult> {
  try {
    switch (call.name) {
      case "get_app_state": return { ok: true, data: await getAppState() };
      case "get_project_brief": return await getProjectBriefTool();
      case "list_overdue_issues": return await listOverdueIssuesTool();
      case "list_revisions": return await listRevisionsTool();
      case "get_team_workload": return await getTeamWorkloadTool();
      case "list_commands": return { ok: true, data: listCommands().map(cmdToBrief) };
      case "run_command": return await runCommandTool(String(call.args.id ?? ""));

      case "select_by_category": return await selectByCategoryTool(call.args);
      case "focus_camera": return await focusCameraTool();

      case "get_model_categories": return await getModelCategoriesTool(call.args);
      case "get_element_properties": return await getElementPropertiesTool(call.args);
      case "get_element_evidence": return await getElementEvidenceTool(call.args);
      case "query_elements": return await queryElementsTool(call.args);
      case "get_slab_metrics": return await getSlabMetricsTool(call.args);

      case "run_clash_test": return await runClashTestTool(call.args);
      case "summarize_clashes": return await summarizeClashesTool();

      case "create_issue": return await createIssueTool(call.args);

      case "semantic_search": return await semanticSearchTool(call.args);
      case "build_semantic_index": return await buildSemanticIndexTool(call.args);

      case "list_schedule_templates": return await listScheduleTemplatesTool();
      case "run_schedule": return await runScheduleTool(call.args);
      case "schedule_diff": return await scheduleDiffTool();
      case "list_saved_schedules": return await listSavedSchedulesTool();
      case "list_schedule_columns": return await listScheduleColumnsTool();
      case "create_schedule": return await createScheduleTool(call.args);
      case "run_saved_schedule": return await runSavedScheduleTool(call.args);

      case "create_linear_elements": return await createLinearElementsTool(call.args);
      case "create_room": return await createRoomTool(call.args);
      case "list_cad_links": return await listCadLinksTool();
      case "create_walls_from_cad": return await createWallsFromCadTool(call.args);

      case "get_cad_state": return await getCadStateTool();
      case "run_cad_command": return await runCadCommandTool(call.args);

      case "delete_elements": return await deleteElementsTool(call.args);
      case "clear_all_elements": return await clearAllElementsTool();

      default: return { ok: false, error: `Unknown tool: ${call.name}` };
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/* ═════════════════════════════════════════════════════════════════════════
   App state & commands
   ═════════════════════════════════════════════════════════════════════════ */
function cmdToBrief(c: any) {
  return {
    id: c.id,
    label: c.label,
    category: c.category,
    hint: c.hint ?? undefined,
    kbd: c.kbd ?? undefined,
  };
}

async function getAppState() {
  const project = services.tryUse("projects")?.getCurrentProject() ?? null;

  const models: { id: string; name: string; elementCount: number | null }[] = [];
  for (const [id, model] of ctx.fragments.list) {
    let count: number | null = null;
    try {
      const ids = await (model as any).getItemsIdsWithGeometry?.();
      if (Array.isArray(ids)) count = ids.length;
    } catch { /* */ }
    models.push({
      id,
      name: (model as any)?.name ?? (model as any)?.modelName ?? id,
      elementCount: count,
    });
  }

  const selection: Record<string, number> = {};
  const snap = services.tryUse("selection")?.snapshot();
  if (snap) {
    for (const [mid, ids] of Object.entries(snap)) {
      selection[mid] = ids.size;
    }
  }

  const auth = services.tryUse("authoring");
  const authoredCount = auth?.getElementCount() ?? 0;
  const activeTool = auth?.getActiveTool() ?? null;

  return {
    project: project ? { id: project.id, name: project.name } : null,
    models,
    selection,
    authoredElementCount: authoredCount,
    activeAuthoringTool: activeTool,
  };
}

async function runCommandTool(id: string): Promise<ToolResult> {
  if (!id) return { ok: false, error: "Missing command id" };
  const cmd = listCommands().find((c) => c.id === id);
  if (!cmd) return { ok: false, error: `No command with id "${id}"` };
  try {
    await cmd.run();
    return { ok: true, data: { ran: id, label: cmd.label } };
  } catch (err) {
    return { ok: false, error: `Command "${id}" failed: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/* ═════════════════════════════════════════════════════════════════════════
   Selection & view
   ═════════════════════════════════════════════════════════════════════════ */
async function selectByCategoryTool(args: Record<string, any>): Promise<ToolResult> {
  const category = String(args.category ?? "").trim().toUpperCase();
  if (!category) return { ok: false, error: "Missing category" };
  const modelId = args.modelId ? String(args.modelId) : null;
  const add = !!args.addToSelection;

  const selection = services.tryUse("selection");
  if (!selection) return { ok: false, error: "Selection module not loaded" };

  const map: Record<string, Set<number>> = {};
  let total = 0;

  for (const [mid, model] of ctx.fragments.list) {
    if (modelId && mid !== modelId) continue;
    let cats: Record<string, number[]> = {};
    try { cats = await (model as any).getItemsOfCategories([/.+/]); }
    catch { continue; }
    const ids: number[] = [];
    for (const [cat, list] of Object.entries(cats ?? {})) {
      const upper = String(cat).toUpperCase();
      if (upper === category || upper.startsWith(category)) {
        for (const id of (list as number[]) ?? []) ids.push(id);
      }
    }
    if (ids.length) { map[mid] = new Set(ids); total += ids.length; }
  }

  if (!total) {
    return { ok: true, data: { selected: 0, category, note: "No matching elements" } };
  }

  if (add) {
    for (const [mid, ids] of Object.entries(map)) selection.addMany(mid, ids);
  } else {
    selection.replace(map);
  }
  await selection.applyToHighlighter?.();

  return { ok: true, data: { selected: total, category, addToSelection: add } };
}

async function focusCameraTool(): Promise<ToolResult> {
  try {
    const cam = services.tryUse("camera");
    const sel = services.tryUse("selection");
    const isEmpty = !sel || sel.isEmpty?.();
    if (isEmpty || !sel) { cam?.fitAll?.(); return { ok: true, data: { focused: "scene" } }; }
    await sel.focus?.();
    return { ok: true, data: { focused: "selection" } };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/* ═════════════════════════════════════════════════════════════════════════
   Model inspection
   ═════════════════════════════════════════════════════════════════════════ */
async function getModelCategoriesTool(args: Record<string, any>): Promise<ToolResult> {
  const modelId = args.modelId ? String(args.modelId) : null;
  const out: Record<string, Record<string, number>> = {};
  for (const [mid, model] of ctx.fragments.list) {
    if (modelId && mid !== modelId) continue;
    try {
      const cats = await (model as any).getItemsOfCategories([/.+/]);
      const bucket: Record<string, number> = {};
      for (const [cat, list] of Object.entries(cats ?? {})) {
        bucket[cat] = ((list as number[]) ?? []).length;
      }
      out[mid] = bucket;
    } catch (err) {
      out[mid] = { error: err instanceof Error ? err.message : String(err) } as any;
    }
  }
  return { ok: true, data: out };
}

function flattenData(d: any): Record<string, string> {
  const out: Record<string, string> = {};
  if (!d || typeof d !== "object") return out;
  for (const [k, v] of Object.entries(d)) {
    if (k === "psets") continue;
    const val = (v as any)?.value ?? v;
    if (val == null) continue;
    if (typeof val === "object") continue;
    out[k] = String(val);
  }
  const psets = d.psets;
  if (psets && typeof psets === "object") {
    for (const [psName, props] of Object.entries(psets)) {
      for (const [pk, pv] of Object.entries(props as any)) {
        const val = (pv as any)?.value ?? pv;
        if (val == null) continue;
        if (typeof val === "object") continue;
        out[`${psName}.${pk}`] = String(val);
      }
    }
  }
  return out;
}

async function getElementEvidenceTool(args: Record<string, any>): Promise<ToolResult> {
  const modelId = String(args.modelId ?? "").trim();
  const localId = Number(args.localId);
  if (!modelId || !Number.isInteger(localId) || localId < 0) {
    return { ok: false, error: "A valid modelId and non-negative integer localId are required" };
  }
  const model = ctx.fragments.list.get(modelId);
  if (!model) return { ok: false, error: `Model "${modelId}" is not currently loaded` };

  try {
    const categories = await (model as any).getItemsOfCategories([/.+/]);
    let category: string | null = null;
    for (const [name, ids] of Object.entries(categories ?? {})) {
      if (((ids as number[]) ?? []).includes(localId)) {
        category = name;
        break;
      }
    }
    if (!category) {
      return {
        ok: false,
        error: `Element ${localId} was not found in the loaded category index for model "${modelId}"`,
      };
    }

    const rows = await (model as any).getItemsData([localId], {
      attributesDefault: true,
      psetsDefault: true,
    });
    const item = (rows as any[])?.[0];
    if (!item || !Object.keys(item).length) {
      return { ok: false, error: `The loaded model returned no data for element ${localId}` };
    }

    const evidenceModule: any = await import("./ai-evidence");
    return {
      ok: true,
      data: evidenceModule.buildElementEvidence({
        modelId,
        modelName: String((model as any)?.name ?? (model as any)?.modelName ?? modelId),
        localId,
        category,
        item,
      }),
    };
  } catch (err) {
    return {
      ok: false,
      error: `Could not read evidence for ${modelId}:${localId}: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

async function getElementPropertiesTool(args: Record<string, any>): Promise<ToolResult> {
  const modelId = String(args.modelId ?? "");
  const localId = Number(args.localId);
  if (!modelId || !Number.isFinite(localId)) {
    return { ok: false, error: "modelId and localId are required" };
  }
  const model = ctx.fragments.list.get(modelId);
  if (!model) return { ok: false, error: `Model "${modelId}" not loaded` };
  try {
    const data = await (model as any).getItemsData([localId], {
      attributesDefault: true,
      psetsDefault: true,
    });
    return { ok: true, data: flattenData((data as any[])?.[0] ?? {}) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function getProp(flat: Record<string, string>, name: string): string | undefined {
  if (flat[name] != null) return flat[name];
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(flat)) {
    if (k.toLowerCase() === lower) return v;
    const bare = k.includes(".") ? k.split(".").pop()! : k;
    if (bare.toLowerCase() === lower) return v;
  }
  return undefined;
}

function matchFilter(actual: string | undefined, op: string, expected: any): boolean {
  if (actual == null) return false;
  switch (op) {
    case "eq": return actual.toLowerCase() === String(expected).toLowerCase();
    case "neq": return actual.toLowerCase() !== String(expected).toLowerCase();
    case "contains": return actual.toLowerCase().includes(String(expected).toLowerCase());
    case "gt": return parseFloat(actual) > Number(expected);
    case "gte": return parseFloat(actual) >= Number(expected);
    case "lt": return parseFloat(actual) < Number(expected);
    case "lte": return parseFloat(actual) <= Number(expected);
    default: return false;
  }
}

/**
 * Slab area and volume, as numbers the user can check by hand.
 *
 * The geometry is the authored element's own plan polygon and thickness, so the
 * numbers are the model's, not a measurement of the rendered mesh. Openings on
 * the slab are separate elements and are not subtracted; the note in the result
 * says so, because a bare area would read as a net area.
 */
async function getSlabMetricsTool(args: Record<string, any>): Promise<ToolResult> {
  const { getCurrentProject } = await import("../modules/projects/projects");
  const { findSlab, slabAreaM2, slabVolumeM3 } = await import("../modules/projects/slab-metrics");
  const { fmtArea, fmtVolume, fmtLength } = await import("../core/units");

  const project: any = getCurrentProject();
  const elements: any[] = Array.isArray(project?.elements) ? project.elements : [];
  const { match, slabs } = findSlab(elements, { id: args.slabId, name: args.slab });

  if (!match) {
    const names = slabs.map((s) => String(s.name ?? "").trim() || String(s.id ?? "")).filter(Boolean);
    if (!names.length) return { ok: false, error: "This project has no slabs, so there is nothing to measure." };
    return {
      ok: false,
      error: `No single slab matches that name. Slabs in this project: ${names.join(", ")}. Name one of them.`,
    };
  }

  const slab: any = match.slab;
  const area = slabAreaM2(slab);
  const volume = slabVolumeM3(slab);
  const thickness = Number(slab?.params?.thickness ?? 0);
  if (!(area > 0)) {
    return { ok: false, error: `${slab.name || slab.id} has no closed plan polygon, so its area cannot be measured.` };
  }
  if (!(thickness > 0)) {
    return { ok: false, error: `${slab.name || slab.id} has no thickness, so its volume cannot be measured.` };
  }

  return {
    ok: true,
    data: {
      slab: slab.name || slab.id,
      slabId: slab.id,
      matchedBy: match.how,
      areaM2: Number(area.toFixed(4)),
      volumeM3: Number(volume.toFixed(4)),
      thicknessM: thickness,
      area: fmtArea(area),
      volume: fmtVolume(volume),
      thickness: fmtLength(thickness),
      note: "Area is the slab's outer plan boundary; openings are not subtracted. Volume is that area times the slab thickness.",
    },
  };
}

async function queryElementsTool(args: Record<string, any>): Promise<ToolResult> {
  const category = String(args.category ?? "").trim().toUpperCase();
  if (!category) return { ok: false, error: "Missing category" };
  const modelId = args.modelId ? String(args.modelId) : null;
  const limit = Math.min(Number(args.limit) || 200, 500);
  const rawFilters = (args.filters ?? {}) as Record<string, any>;

  const filters: { name: string; op: string; value: any }[] = [];
  for (const [k, v] of Object.entries(rawFilters)) {
    if (v && typeof v === "object" && "op" in v) {
      filters.push({ name: k, op: String(v.op), value: (v as any).value });
    } else {
      filters.push({ name: k, op: "eq", value: v });
    }
  }

  const hits: { modelId: string; localId: number; name: string; category: string }[] = [];

  for (const [mid, model] of ctx.fragments.list) {
    if (modelId && mid !== modelId) continue;
    let cats: Record<string, number[]> = {};
    try { cats = await (model as any).getItemsOfCategories([/.+/]); } catch { continue; }
    const ids: number[] = [];
    for (const [cat, list] of Object.entries(cats ?? {})) {
      const upper = String(cat).toUpperCase();
      if (upper === category || upper.startsWith(category)) {
        for (const id of (list as number[]) ?? []) ids.push(id);
      }
    }
    if (!ids.length) continue;

    let data: any[] = [];
    try {
      data = await (model as any).getItemsData(ids, {
        attributesDefault: true,
        psetsDefault: filters.length > 0,
      });
    } catch { /* */ }

    for (let i = 0; i < ids.length; i++) {
      if (hits.length >= limit) break;
      const d = (data as any[])?.[i] ?? {};
      const name = String(d?.Name?.value ?? d?.ObjectType?.value ?? `#${ids[i]}`);
      if (!filters.length) {
        hits.push({ modelId: mid, localId: ids[i], name, category });
        continue;
      }
      const flat = flattenData(d);
      let pass = true;
      for (const f of filters) {
        if (!matchFilter(getProp(flat, f.name), f.op, f.value)) { pass = false; break; }
      }
      if (pass) hits.push({ modelId: mid, localId: ids[i], name, category });
    }
    if (hits.length >= limit) break;
  }

  return { ok: true, data: { count: hits.length, category, filters, limit, elements: hits } };
}

/* ═════════════════════════════════════════════════════════════════════════
   Analysis
   ═════════════════════════════════════════════════════════════════════════ */
async function runClashTestTool(_args: Record<string, any>): Promise<ToolResult> {
  const clash = services.tryUse("clash");
  if (!clash) return { ok: false, error: "Clash module not loaded" };
  try {
    await clash.run?.();
    return { ok: true, data: { clashes: clash.getClashCount?.() ?? 0 } };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Project-level facts for the assistant. Deterministic: it reads the stores the
 * UI reads, so an answer about "how many walls / which sheets / what revision"
 * is quoted from the project instead of estimated.
 */
async function getProjectBriefTool(): Promise<ToolResult> {
  try {
    const brief = await import("../modules/ai/project-brief");
    const facts = await brief.collectProjectBrief();
    return {
      ok: true,
      data: { ...brief.briefFactsForTool(facts), text: brief.formatProjectBrief(facts) },
    };
  } catch (e) {
    return { ok: false, error: `Project brief unavailable: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/**
 * The late issues themselves. Same lateness rule as the issues panel, so the
 * assistant and the red chip on a card never disagree.
 */
async function listRevisionsTool(): Promise<ToolResult> {
  try {
    const revMod = await import("../modules/revisions/model");
    const histMod = await import("../modules/revisions/history");
    const sheetsMod = await import("../modules/sheets/sheets");
    const history = histMod.summarizeRevisions(revMod.listAllRevisions(), sheetsMod.listSheets());
    return { ok: true, data: { ...history, text: histMod.formatRevisionHistory(history) } };
  } catch (e) {
    return { ok: false, error: `Revisions unavailable: ${e instanceof Error ? e.message : String(e)}` };
  }
}

async function getTeamWorkloadTool(): Promise<ToolResult> {
  try {
    const teamMod = await import("../modules/projects/team");
    const workloadMod = await import("../modules/projects/workload");
    const issuesMod = await import("../modules/issues/issues");
    const issues = issuesMod.getIssues();
    const summary = workloadMod.summarizeWorkload(teamMod.listTeam(), issues);
    return { ok: true, data: { ...summary, text: workloadMod.describeTeamWorkload(summary, issues) } };
  } catch (e) {
    return { ok: false, error: `Team workload unavailable: ${e instanceof Error ? e.message : String(e)}` };
  }
}

async function listOverdueIssuesTool(): Promise<ToolResult> {
  try {
    const issuesMod = await import("../modules/issues/issues");
    const summaryMod = await import("../modules/issues/deadlines-summary");
    const summary = summaryMod.summarizeOverdue(issuesMod.getIssues());
    return {
      ok: true,
      data: { ...summary, text: summaryMod.describeOverdue(summary) ?? "No issue is past its due date." },
    };
  } catch (e) {
    return { ok: false, error: `Overdue issues unavailable: ${e instanceof Error ? e.message : String(e)}` };
  }
}

async function summarizeClashesTool(): Promise<ToolResult> {
  const clash = services.tryUse("clash");
  if (!clash) return { ok: false, error: "Clash module not loaded" };
  const list = clash.listClashes?.() ?? [];
  if (!list.length) {
    return { ok: true, data: { total: 0, clusters: [], note: "No clash results in memory" } };
  }
  const byKind: Record<string, number> = {};
  const clusters = new Map<string, { aCat: string; bCat: string; count: number; kind: string }>();
  for (const c of list) {
    byKind[c.kind] = (byKind[c.kind] ?? 0) + 1;
    const key = `${c.a.cat}|${c.b.cat}|${c.kind}`;
    const e = clusters.get(key);
    if (e) e.count++;
    else clusters.set(key, { aCat: c.a.cat, bCat: c.b.cat, count: 1, kind: c.kind });
  }
  const top = [...clusters.values()].sort((a, b) => b.count - a.count).slice(0, 10);
  return { ok: true, data: { total: list.length, byKind, topClusters: top } };
}

/* ═════════════════════════════════════════════════════════════════════════
   Issues
   ═════════════════════════════════════════════════════════════════════════ */
async function createIssueTool(args: Record<string, any>): Promise<ToolResult> {
  const title = String(args.title ?? "").trim();
  if (!title) return { ok: false, error: "Title is required" };
  const description = String(args.description ?? "").trim();
  const priority = String(args.priority ?? "medium");
  const issues = (ctx.features as any).issues;
  if (!issues?.createIssue) return { ok: false, error: "Issues module not loaded" };
  try {
    const issue = issues.createIssue(title, description);
    if (priority && issue) issue.priority = priority;
    return { ok: true, data: { id: issue.id, title: issue.title } };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/* ═════════════════════════════════════════════════════════════════════════
   Semantic search — dynamic import of ai-embeddings
   ═════════════════════════════════════════════════════════════════════════ */
async function semanticSearchTool(args: Record<string, any>): Promise<ToolResult> {
  const query = String(args.query ?? "").trim();
  if (!query) return { ok: false, error: "Query is required" };
  const limit = Math.min(Number(args.limit) || 20, 100);
  try {
    const mod: any = await import("./ai-embeddings");
    const stats = await mod.getIndexStats();
    if (!stats.total) {
      return {
        ok: false,
        error:
          "Semantic index is empty. Call build_semantic_index first, or " +
          "ask the user to build it from the settings panel.",
      };
    }
    const hits = await mod.semanticSearch(query, limit);
    return { ok: true, data: { query, count: hits.length, hits } };
  } catch (err) {
    return {
      ok: false,
      error:
        `Semantic search unavailable: ${err instanceof Error ? err.message : err}. ` +
        `Ensure src/features/ai-embeddings.ts exists.`,
    };
  }
}

async function buildSemanticIndexTool(args: Record<string, any>): Promise<ToolResult> {
  const modelId = args.modelId ? String(args.modelId) : undefined;
  const maxPerModel = args.maxPerModel ? Number(args.maxPerModel) : undefined;
  try {
    const mod: any = await import("./ai-embeddings");
    const cfg = mod.loadEmbeddingConfig();
    let lastPhase = "";
    await mod.buildIndex({
      cfg,
      modelIds: modelId ? [modelId] : undefined,
      maxPerModel,
      onProgress: (p: any) => { lastPhase = p.phase; },
    });
    const stats = await mod.getIndexStats();
    return { ok: true, data: { ...stats, lastPhase } };
  } catch (err) {
    return {
      ok: false,
      error:
        `Semantic index build failed: ${err instanceof Error ? err.message : err}. ` +
        `Ensure src/features/ai-embeddings.ts exists.`,
    };
  }
}

/* ═════════════════════════════════════════════════════════════════════════
   Scheduling — all dynamic
   ═════════════════════════════════════════════════════════════════════════ */
async function listScheduleTemplatesTool(): Promise<ToolResult> {
  try {
    const mod: any = await import("../modules/schedules/schedule-templates");
    return {
      ok: true,
      data: mod.BUILT_IN_TEMPLATES.map((t: any) => ({
        id: t.id,
        name: t.name,
        description: t.description,
        category: t.category,
        hasGrouping: !!t.grouping?.length,
        hasFormulas: t.columns.some((c: any) => c.format === "formula"),
        usesCost: !!t.useCostData,
        usesLiveQuantities: !!t.useLiveQuantities,
      })),
    };
  } catch (err) {
    return {
      ok: false,
      error:
        `Schedule templates unavailable: ${err instanceof Error ? err.message : err}. ` +
        `Ensure src/modules/schedules/schedule-templates.ts exists.`,
    };
  }
}

async function runScheduleTool(args: Record<string, any>): Promise<ToolResult> {
  const templateId = String(args.templateId ?? "");
  const maxRows = Math.min(Number(args.maxRows) || 50, 500);
  if (!templateId) return { ok: false, error: "Missing templateId" };

  try {
    const tplMod: any = await import("../modules/schedules/schedule-templates");
    const genMod: any = await import("../modules/schedules/schedule-generator");

    const tpl = tplMod.getTemplate(templateId);
    if (!tpl) {
      const available = tplMod.BUILT_IN_TEMPLATES.map((t: any) => t.id).join(", ");
      return { ok: false, error: `No template with id "${templateId}". Available: ${available}` };
    }

    const run = await genMod.runSchedule(tpl);
    const dataRows = run.rows.filter((r: any) => !r.subtotal);
    const groupRows = run.rows.filter((r: any) => r.subtotal);

    return {
      ok: true,
      data: {
        template: tpl.name,
        templateId,
        totalRows: dataRows.length,
        totalGroups: groupRows.length,
        totals: run.totals,
        sampleRows: dataRows.slice(0, maxRows).map((r: any) => r.values),
        sampleGroupRows: groupRows.slice(0, 30).map((r: any) => ({
          path: r.groupPath,
          depth: r.depth,
          subtotals: r.subtotalValues,
          label: r.values,
        })),
      },
    };
  } catch (err) {
    return {
      ok: false,
      error:
        `Schedule run failed: ${err instanceof Error ? err.message : err}. ` +
        `Ensure the schedule modules exist and export runSchedule.`,
    };
  }
}

async function scheduleDiffTool(): Promise<ToolResult> {
  try {
    const diffMod: any = await import("../modules/schedules/schedule-diff");
    const schedules = (ctx.features as any).schedules;
    if (!schedules?.getDefinition) {
      return { ok: false, error: "Schedules panel not loaded" };
    }
    const def = schedules.getDefinition();
    const snaps = diffMod.listSnapshots(def.id);
    if (!snaps.length) {
      return {
        ok: true,
        data: {
          note:
            "No snapshots for the current schedule yet. The user needs to " +
            "click 'Snapshot' in the Schedules panel first.",
        },
      };
    }
    const diff = schedules.diffLatest?.();
    if (!diff) return { ok: false, error: "Could not compute diff" };
    return {
      ok: true,
      data: {
        snapshotLabel: diff.snapshotLabel,
        takenAt: diff.snapshotAt,
        added: diff.added.length,
        removed: diff.removed.length,
        changed: diff.changed.length,
        unchanged: diff.unchanged,
        summary: diffMod.summarizeDiff(diff),
      },
    };
  } catch (err) {
    return {
      ok: false,
      error:
        `Schedule diff unavailable: ${err instanceof Error ? err.message : err}. ` +
        `Ensure schedule-diff.ts exists.`,
    };
  }
}

async function listSavedSchedulesTool(): Promise<ToolResult> {
  try {
    const mod: any = await import("../modules/schedules/schedule-store");
    return {
      ok: true,
      data: mod.listSavedSchedules().map((s: any) => ({
        id: s.id,
        name: s.name,
        category: s.category,
        columns: s.columns.map((c: any) => c.key),
        grouping: s.grouping?.map((g: any) => g.key) ?? [],
        updatedAt: s.updatedAt,
      })),
    };
  } catch (err) {
    return {
      ok: false,
      error:
        `Saved schedules unavailable: ${err instanceof Error ? err.message : err}. ` +
        `Ensure schedule-store.ts exists.`,
    };
  }
}

async function listScheduleColumnsTool(): Promise<ToolResult> {
  try {
    const builder: any = await import("../modules/schedules/schedule-builder");
    const catalog: any = await import("../modules/schedules/schedule-catalog");
    return {
      ok: true,
      data: {
        columns: builder.listColumnTemplates().map((c: any) => ({
          key: c.key,
          header: c.header,
          format: c.format,
          unit: c.unit,
        })),
        categories: catalog.CATEGORY_CATALOG.map((c: any) => ({
          ifc: c.ifc,
          label: c.label,
          discipline: c.discipline,
        })),
      },
    };
  } catch (err) {
    return {
      ok: false,
      error:
        `Column catalog unavailable: ${err instanceof Error ? err.message : err}. ` +
        `Ensure schedule-builder.ts and schedule-catalog.ts exist.`,
    };
  }
}

async function createScheduleTool(args: Record<string, any>): Promise<ToolResult> {
  const name = String(args.name ?? "").trim();
  if (!name) return { ok: false, error: "Name is required" };
  try {
    const builder: any = await import("../modules/schedules/schedule-builder");
    const store: any = await import("../modules/schedules/schedule-store");

    const spec: any = {
      name,
      category: args.category ? String(args.category) : null,
      categories: Array.isArray(args.categories)
        ? args.categories.map(String)
        : undefined,
      columns: Array.isArray(args.columns) ? args.columns.map(String) : undefined,
      grouping: Array.isArray(args.grouping) ? args.grouping.map(String) : undefined,
      sortBy: args.sortBy ? String(args.sortBy) : undefined,
      scheduleFilters: Array.isArray(args.filters) ? args.filters : undefined,
      useCostData: args.useCostData !== false,
      useLiveQuantities: args.useLiveQuantities !== false,
      kind: ["key", "material", "standard"].includes(args.kind) ? args.kind : undefined,
      keySchedule: args.keySchedule && typeof args.keySchedule === "object" ? args.keySchedule : undefined,
      embedded: args.embedded && typeof args.embedded === "object"
        ? {
            relation: args.embedded.relation,
            category: args.embedded.category ?? null,
            // Embedded columns are column objects in the definition;
            // the AI names keys, resolved like top-level columns.
            columns: (Array.isArray(args.embedded.columns) ? args.embedded.columns : [])
              .map((k: any) => builder.getColumnTemplate(String(k)))
              .filter(Boolean),
          }
        : undefined,
      materialTakeoff: args.materialTakeoff && typeof args.materialTakeoff === "object"
        ? { includeLayers: args.materialTakeoff.includeLayers === true }
        : undefined,
    };

    const def = builder.buildSchedule(spec);
    const stored = store.saveSchedule(def);

    try {
      const panel = (ctx.features as any).schedules;
      if (panel?.load) panel.load(stored.id);
    } catch { /* */ }

    return {
      ok: true,
      data: {
        id: stored.id,
        name: stored.name,
        category: stored.category,
        categories: stored.categories ?? null,
        columns: stored.columns.map((c: any) => c.key),
        grouping: stored.grouping?.map((g: any) => g.key) ?? [],
        filters: stored.filters ?? [],
        kind: stored.kind ?? "standard",
        saved: true,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error:
        `Could not create schedule: ${err instanceof Error ? err.message : err}. ` +
        `Ensure schedule-builder.ts and schedule-store.ts exist.`,
    };
  }
}

async function runSavedScheduleTool(args: Record<string, any>): Promise<ToolResult> {
  const id = String(args.id ?? "");
  const maxRows = Math.min(Number(args.maxRows) || 50, 500);
  if (!id) return { ok: false, error: "Missing schedule id" };
  try {
    const store: any = await import("../modules/schedules/schedule-store");
    const genMod: any = await import("../modules/schedules/schedule-generator");
    const stored = store.getSavedSchedule(id);
    if (!stored) return { ok: false, error: `No saved schedule with id "${id}"` };
    const run = await genMod.runSchedule(stored);
    const dataRows = run.rows.filter((r: any) => !r.subtotal);
    return {
      ok: true,
      data: {
        id,
        name: stored.name,
        totalRows: dataRows.length,
        totalGroups: run.rows.filter((r: any) => r.subtotal).length,
        totals: run.totals,
        sampleRows: dataRows.slice(0, maxRows).map((r: any) => r.values),
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: `Run failed: ${err instanceof Error ? err.message : err}`,
    };
  }
}

/* ═════════════════════════════════════════════════════════════════════════
   Destructive tools
   ═════════════════════════════════════════════════════════════════════════ */
async function deleteElementsTool(args: Record<string, any>): Promise<ToolResult> {
  const ids = Array.isArray(args.ids) ? args.ids.map((x: any) => String(x)) : [];
  if (!ids.length) return { ok: false, error: "No ids provided" };
  const authoring = services.tryUse("authoring");
  if (!authoring?.selectAllAuthored || !authoring?.deleteSelectedElement) {
    return { ok: false, error: "Authoring module does not support this operation" };
  }
  try {
    authoring.selectAllAuthored(ids);
    authoring.deleteSelectedElement();
    return { ok: true, data: { deleted: ids.length } };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function clearAllElementsTool(): Promise<ToolResult> {
  const authoring = services.tryUse("authoring");
  if (!authoring?.clearAllElements) {
    return { ok: false, error: "Authoring module not loaded" };
  }
  try {
    authoring.clearAllElements(true);
    return { ok: true, data: { cleared: true } };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/* ═════════════════════════════════════════════════════════════════════════
   Setup — register AI-friendly commands
   ═════════════════════════════════════════════════════════════════════════ */
/* ═════════════════════════════════════════════════════════════════════════
   Auto-modelling from linked drawing
   ═════════════════════════════════════════════════════════════════════════ */
const WALL_LAYER_RE = /wall|a-wall|mur|muro|parede|wand|walls|جدار|حائط|حوائط/i;

function cadApi(): any {
  return (ctx.features as any)?.cadLinks ?? null;
}

async function listCadLinksTool(): Promise<ToolResult> {
  const api = cadApi();
  const links: any[] = api?.list?.() ?? [];
  if (!links.length) return { ok: false, error: "No drawing drawing is linked. Link a DWG/DXF first (Insert > Link drawing)." };
  const { collectLayerSegments } = await import("../modules/cad-link/core");
  return {
    ok: true,
    data: links.map((l) => {
      const layers = [...new Set<string>(l.geoPlan.groups.map((g: any) => g.layer))].map((name) => ({
        name,
        lines: collectLayerSegments(l.geoPlan, new Set([name]), 0.05).length,
        looksLikeWalls: WALL_LAYER_RE.test(name),
      }));
      return { id: l.id, name: l.name, elevation: l.options?.elevation ?? 0, layers };
    }),
  };
}

async function createLinearElementsTool(args: Record<string, any>): Promise<ToolResult> {
  const allowed = new Set(["wall", "beam", "strip", "duct", "pipe", "cable-tray", "conduit", "mline"]);
  type LinearElementType = "wall" | "beam" | "strip" | "duct" | "pipe" | "cable-tray" | "conduit" | "mline";
  const type = String(args.type ?? "").trim() as LinearElementType;
  if (!allowed.has(type)) return { ok: false, error: `Unsupported linear element type: ${type || "(missing)"}` };
  if (!Array.isArray(args.segments) || args.segments.length < 1) {
    return { ok: false, error: "At least one segment is required. Each segment needs start and end [x,z] coordinates in metres." };
  }
  if (args.segments.length > 100) return { ok: false, error: "A single AI modeling request is limited to 100 segments. Split larger requests into smaller batches." };

  const positive = (value: any, label: string): number | undefined => {
    if (value === undefined || value === null) return undefined;
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) throw new Error(`${label} must be a positive number in metres.`);
    return n;
  };
  const finite = (value: any, label: string): number => {
    const n = Number(value);
    if (!Number.isFinite(n)) throw new Error(`${label} must be a finite number in metres.`);
    return n;
  };

  let segments: Array<{ start: [number, number]; end: [number, number]; elevation?: number; thickness?: number; height?: number }>;
  let defaultThickness: number | undefined;
  let defaultHeight: number | undefined;
  let defaultElevation: number | undefined;
  let locationLine = "wall-centerline";
  try {
    defaultThickness = positive(args.thickness, "thickness");
    defaultHeight = positive(args.height, "height");
    defaultElevation = args.elevation == null ? undefined : finite(args.elevation, "elevation");
    if (args.locationLine != null) locationLine = String(args.locationLine);
    const validLocationLines = new Set(["wall-centerline", "core-centerline", "finish-exterior", "finish-interior", "core-exterior", "core-interior"]);
    if (type === "wall" && !validLocationLines.has(locationLine)) throw new Error("Unsupported wall locationLine.");
    segments = args.segments.map((raw: any, index: number) => {
      if (!raw || !Array.isArray(raw.start) || !Array.isArray(raw.end) || raw.start.length !== 2 || raw.end.length !== 2) {
        throw new Error(`Segment ${index + 1} must contain start and end arrays with exactly two coordinates [x,z].`);
      }
      const start: [number, number] = [finite(raw.start[0], `Segment ${index + 1} start.x`), finite(raw.start[1], `Segment ${index + 1} start.z`)];
      const end: [number, number] = [finite(raw.end[0], `Segment ${index + 1} end.x`), finite(raw.end[1], `Segment ${index + 1} end.z`)];
      if (Math.hypot(end[0] - start[0], end[1] - start[1]) < 0.001) throw new Error(`Segment ${index + 1} is shorter than 1 mm or has identical endpoints.`);
      return {
        start, end,
        ...(raw.elevation != null ? { elevation: finite(raw.elevation, `Segment ${index + 1} elevation`) } : {}),
        ...(raw.thickness != null ? { thickness: positive(raw.thickness, `Segment ${index + 1} thickness`) } : {}),
        ...(raw.height != null ? { height: positive(raw.height, `Segment ${index + 1} height`) } : {}),
      };
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }

  const auth: any = await import("./authoring");
  if (typeof auth.addLinearElement !== "function") return { ok: false, error: "The native authoring engine is not ready; linear element placement is unavailable." };
  const service = services.tryUse("authoring");
  const getElements = () => {
    try { const value = service?.getElements?.(); return Array.isArray(value) ? value : []; }
    catch { return []; }
  };
  const getIds = () => new Set(getElements().map((el: any) => String(el?.id ?? "")).filter(Boolean));
  const beforeIds = getIds();
  const beforeCount = Number(service?.getElementCount?.() ?? getElements().length);
  const previousLevel = typeof auth.getLevel === "function" ? auth.getLevel() : undefined;
  const previousLine = typeof auth.getWallLocationLine === "function" ? auth.getWallLocationLine() : undefined;
  const previousOffset = typeof auth.getWallOffset === "function" ? auth.getWallOffset() : undefined;
  const failures: Array<{ index: number; error: string }> = [];

  try {
    if (type === "wall") {
      auth.setWallLocationLine?.(locationLine);
      // AI geometry is defined by its stated reference line; never inherit a stale manual offset.
      auth.setWallOffset?.(0);
    }
    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i];
      const elevation = segment.elevation ?? defaultElevation ?? previousLevel ?? 0;
      const resolvedThickness = segment.thickness ?? defaultThickness;
      const resolvedHeight = segment.height ?? defaultHeight;
      const size = {
        ...(resolvedThickness !== undefined ? { thickness: resolvedThickness } : {}),
        ...(resolvedHeight !== undefined ? { height: resolvedHeight } : {}),
      };
      const idsBefore = getIds();
      const countBefore = Number(service?.getElementCount?.() ?? getElements().length);
      try {
        await auth.addLinearElement(type, segment.start[0], segment.start[1], segment.end[0], segment.end[1], elevation, size);
      } catch (err) {
        failures.push({ index: i + 1, error: err instanceof Error ? err.message : String(err) });
        continue;
      }
      const idsAfter = getIds();
      const createdIds = [...idsAfter].filter((id) => !idsBefore.has(id));
      const countAfter = Number(service?.getElementCount?.() ?? getElements().length);
      if (!createdIds.length && !(Number.isFinite(countBefore) && Number.isFinite(countAfter) && countAfter > countBefore)) {
        failures.push({ index: i + 1, error: "The authoring engine did not confirm that an element was committed." });
      }
    }
  } finally {
    try { if (previousLevel !== undefined) auth.setLevel?.(previousLevel); } catch { /* restore best-effort */ }
    try {
      if (type === "wall") {
        if (previousLine !== undefined) auth.setWallLocationLine?.(previousLine);
        if (previousOffset !== undefined) auth.setWallOffset?.(previousOffset);
      }
    } catch { /* restore best-effort */ }
  }

  const afterIds = getIds();
  const createdIds = [...afterIds].filter((id) => !beforeIds.has(id));
  const afterCount = Number(service?.getElementCount?.() ?? getElements().length);
  const createdCount = createdIds.length || (Number.isFinite(beforeCount) && Number.isFinite(afterCount) ? Math.max(0, afterCount - beforeCount) : 0);
  if (!createdCount) {
    return { ok: false, error: "No native elements were confirmed as created. Check that an active project is open and the authoring module is initialized.", data: { requested: segments.length, failures } };
  }
  return {
    ok: failures.length === 0,
    data: {
      type,
      requested: segments.length,
      created: createdCount,
      elementIds: createdIds,
      units: "metres",
      coordinatePlane: "X/Z plan; Y elevation",
      defaultElevationMetres: defaultElevation ?? previousLevel ?? 0,
      failures,
    },
    ...(failures.length ? { error: `${createdCount} of ${segments.length} elements were confirmed; ${failures.length} segment(s) failed.` } : {}),
  };
}

async function createRoomTool(args: Record<string, any>): Promise<ToolResult> {
  const text = String(args.text ?? "").trim();
  if (!text) {
    return { ok: false, error: "Describe the room in words, e.g. \"draw a 4×6 room with a door and two windows\"." };
  }
  const service = services.tryUse("authoring");
  const authoring = service as unknown as {
    createElementByType?: (type: string, params: Record<string, unknown>, hostId?: string) => Promise<string | null>;
  } | null;
  // Pull the creation call into a local: narrowing a property access does
  // not survive the await below, narrowing a local does.
  const createElementByType = authoring?.createElementByType;
  if (typeof createElementByType !== "function") {
    return { ok: false, error: "The native authoring engine is not ready; room modelling is unavailable." };
  }
  try {
    const mod = await import("../modules/nl-model/index");
    const request = mod.parseRoomCommand(text);
    const plan = mod.planRoom(request);
    const built = await mod.executeRoomPlan({ createElementByType }, plan);
    return {
      ok: true,
      data: {
        text,
        room: { width: request.width, depth: request.depth, wallHeight: request.wallHeight, origin: request.origin },
        walls: built.wallIds,
        doors: plan.openings.filter((o) => o.type === "door").length,
        windows: plan.openings.filter((o) => o.type === "window").length,
        openingIds: built.openingIds,
        units: "metres",
        coordinatePlane: "X/Z plan; Y elevation",
      },
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function createWallsFromCadTool(args: Record<string, any>): Promise<ToolResult> {
  const api = cadApi();
  const links: any[] = api?.list?.() ?? [];
  if (!links.length) return { ok: false, error: "No drawing drawing is linked. Link a DWG/DXF first (Insert > Link drawing)." };
  const link = (args.linkId ? links.find((l) => l.id === args.linkId) : links[0]) as any;
  if (!link) return { ok: false, error: `drawing link not found: ${args.linkId}` };

  const allLayers: string[] = [...new Set<string>(link.geoPlan.groups.map((g: any) => g.layer))];
  let layers: string[] = Array.isArray(args.layers) && args.layers.length ? args.layers.map(String) : allLayers.filter((n) => WALL_LAYER_RE.test(n));
  const unknown = layers.filter((n) => !allLayers.includes(n));
  if (unknown.length) return { ok: false, error: `Unknown layer(s): ${unknown.join(", ")}. Available: ${allLayers.join(", ")}` };
  if (!layers.length) {
    return { ok: false, error: `No layer name looks like walls. Pick the wall layer(s) from: ${allLayers.join(", ")} and call again with layers.` };
  }

  const { collectLayerSegments } = await import("../modules/cad-link/core");
  const { detectWalls } = await import("../modules/cad-link/wall-detect");
  const segs = collectLayerSegments(link.geoPlan, new Set(layers), 0.02);
  if (!segs.length) return { ok: false, error: `No lines on layer(s): ${layers.join(", ")}` };

  const num = (v: any, d: number) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
  const res = detectWalls(segs, {
    minThickness: num(args.minThickness, 0.05),
    maxThickness: num(args.maxThickness, 0.6),
    defaultThickness: num(args.defaultThickness, 0.2),
    includeSingleLines: args.includeSingleLines === true,
    bridgeGap: args.bridgeGap === 0 ? 0 : num(args.bridgeGap, 1.2),
  });
  const summary = {
    link: link.name, layers, inputLines: res.stats.inputSegments, mergedLines: res.stats.mergedLines,
    walls: res.walls.length, fromParallelPairs: res.stats.pairedWalls, fromSingleLines: res.stats.singleLineWalls,
    thicknessesMetres: res.stats.thicknesses,
  };
  if (!res.walls.length) {
    return { ok: false, error: "No walls could be detected (no parallel line pairs). If walls are drawn as single lines, call again with includeSingleLines=true.", data: summary };
  }
  if (args.dryRun === true) return { ok: true, data: { ...summary, created: 0, dryRun: true } };
  if (res.walls.length > 3000) return { ok: false, error: `${res.walls.length} walls detected - too many to create at once. Restrict the layers.`, data: summary };

  const auth: any = await import("./authoring");
  const height = num(args.height, 3);
  const elevation = link.options?.elevation ?? 0;
  // The detected lines are centre lines: model them on the wall centre line, then restore the user's setting.
  const prevLine = auth.getWallLocationLine?.(); const prevOff = auth.getWallOffset?.();
  try { auth.setWallLocationLine?.("wall-centerline"); auth.setWallOffset?.(0); } catch { /* */ }
  let created = 0;
  try {
    for (const w of res.walls) {
      try { await auth.addLinearElement("wall", w.x1, w.z1, w.x2, w.z2, elevation, { thickness: w.thickness, height }); created++; }
      catch (e) { console.warn("[ai-tools] wall failed", e); }
    }
  } finally {
    try { if (prevLine) auth.setWallLocationLine?.(prevLine); if (prevOff != null) auth.setWallOffset?.(prevOff); } catch { /* */ }
  }
  try { await executeTool({ id: "t", name: "focus_camera", args: {} }); } catch { /* */ }
  return { ok: true, data: { ...summary, created, heightMetres: height, elevationMetres: elevation } };
}

/* ═════════════════════════════════════════════════════════════════════════
   2D drawing engine bridge (docked AI copilot)
   ═════════════════════════════════════════════════════════════════════════ */
async function getCadStateTool(): Promise<ToolResult> {
  const cad = await import("./cad-viewer");
  return { ok: true, data: cad.getCadAiState() };
}

async function runCadCommandTool(args: Record<string, any>): Promise<ToolResult> {
  const text = String(args?.command ?? "").trim();
  if (!text) return { ok: false, error: "No command text given. Pass the command line text in 'command'." };
  const cad = await import("./cad-viewer");
  const res = cad.runCadAiCommand(text);
  if (!res.ok) return { ok: false, error: res.error };
  const state = cad.getCadAiState();
  return {
    ok: true,
    data: {
      executed: text,
      drawing: state.drawing,
      dirty: state.dirty,
      entityCount: state.entityCount,
      note: "Command was handed to the drawing command line like typed input. Re-read get_cad_state to verify.",
    },
  };
}

export function setupAiTools(): void {
  registerCommand({
    id: "ai.selectDoors",
    label: "AI · Select all doors",
    category: "AI",
    run: () => executeTool({ id: "t", name: "select_by_category", args: { category: "IFCDOOR" } }),
  });
  registerCommand({
    id: "ai.selectWalls",
    label: "AI · Select all walls",
    category: "AI",
    run: () => executeTool({ id: "t", name: "select_by_category", args: { category: "IFCWALL" } }),
  });
  registerCommand({
    id: "ai.selectPipes",
    label: "AI · Select all pipes",
    category: "AI",
    run: () => executeTool({ id: "t", name: "select_by_category", args: { category: "IFCPIPESEGMENT" } }),
  });
  registerCommand({
    id: "ai.focusSelection",
    label: "AI · Focus on selection",
    category: "AI",
    run: () => executeTool({ id: "t", name: "focus_camera", args: {} }),
  });
  registerCommand({
    id: "ai.slabMetrics",
    label: "AI · Slab area and volume",
    category: "AI",
    run: async () => {
      const { uiAlert } = await import("../core/notify");
      const res = await executeTool({ id: "t", name: "get_slab_metrics", args: {} });
      if (!res.ok) { uiAlert(res.error || "Could not measure a slab."); return; }
      const d: any = res.data;
      uiAlert(
        `${d.slab}\n\nArea: ${d.area}\nVolume: ${d.volume}\nThickness: ${d.thickness}\n\n` +
        "Area is the slab's outer plan boundary; openings are not subtracted. Volume is that area times the thickness.",
      );
    },
  });
  registerCommand({
    id: "ai.buildIndex",
    label: "AI · Build semantic index",
    category: "AI",
    run: () => executeTool({ id: "t", name: "build_semantic_index", args: {} }),
  });
  registerCommand({
    id: "ai.clearIndex",
    label: "AI · Clear semantic index",
    category: "AI",
    run: async () => {
      try {
        const mod: any = await import("./ai-embeddings");
        await mod.clearIndex();
      } catch { /* */ }
    },
  });
  registerCommand({
    id: "ai.runDoorSchedule",
    label: "AI · Run door schedule",
    category: "AI",
    run: () => executeTool({ id: "t", name: "run_schedule", args: { templateId: "tpl-door" } }),
  });
  registerCommand({
    id: "ai.runWallSchedule",
    label: "AI · Run wall schedule",
    category: "AI",
    run: () => executeTool({ id: "t", name: "run_schedule", args: { templateId: "tpl-wall" } }),
  });
  registerCommand({
    id: "ai.runCostSummary",
    label: "AI · Run cost summary",
    category: "AI",
    run: () => executeTool({ id: "t", name: "run_schedule", args: { templateId: "tpl-cost-summary" } }),
  });
  registerCommand({
    id: "ai.listSavedSchedules",
    label: "AI · List saved schedules",
    category: "AI",
    run: () => executeTool({ id: "t", name: "list_saved_schedules", args: {} }),
  });
}
