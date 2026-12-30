/**
 * MEP — Coordinate services (CSD) panel.
 *
 * Takes the MEP runs in the current selection (or every MEP run in the model
 * when nothing is selected), packs them into a corridor cross-section with
 * the clearances the engineer types in, draws the arrangement, and moves the
 * runs to it — one undo step.
 *
 * The packing is csd-packing.ts (bounded deterministic search); the model
 * side — section frame, which runs take part, the plan/elevation deltas — is
 * modules/mep/csd-coordination.ts. Nothing here computes geometry itself.
 *
 * Honest scope, stated in the panel too: the clearances are the values the
 * engineer enters. The app ships no jurisdiction's CSD rules; project rules
 * with document/clause provenance live in modules/mep/kb-csd-rules.ts, which
 * this panel does not read yet. Runs at an angle to the section axis are
 * listed and left where they are.
 */
import { ctx } from "../core/context";
import { history } from "./history";
import { registerCommand } from "./command-palette";
import { getElements, getSelectedIds, transformElements } from "./authoring";
import { csdTranslationPlan } from "../modules/mep/csd-translate";
import { notify } from "../core/notify";
import {
  compileKbCsdRules,
  type KbCsdRuleProfile,
} from "../modules/mep/kb-csd-rules";
import {
  buildCsdCoordination,
  movesAreNoops,
  movesForCandidate,
  type CsdCoordination,
  type CsdRunInput,
  type CsdRunMove,
} from "../modules/mep/csd-coordination";

const MEP_TYPES = new Set(["duct", "pipe", "cable-tray", "conduit"]);
const TYPE_COLOR: Record<string, string> = {
  duct: "#38bdf8",
  pipe: "#22c55e",
  "cable-tray": "#f59e0b",
  conduit: "#a855f7",
};
const MODAL_ID = "obs-mep-csd-modal";

const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as Record<string, string>)[c]);
const num = (v: unknown, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
const fmt = (v: number) => (Math.abs(v) < 0.005 ? "0.00" : v.toFixed(2));

interface CollectedRuns {
  runs: CsdRunInput[];
  source: "selection" | "model";
}

/** MEP runs with a plan line and a size — from the selection, else the model. */
export function collectCsdRuns(): CollectedRuns {
  const usable = getElements().filter((el) => {
    if (!MEP_TYPES.has(String(el.type))) return false;
    const p = el.params as any;
    return Array.isArray(p?.start) && Array.isArray(p?.end);
  });
  const selected = new Set(getSelectedIds());
  const chosen = usable.filter((el) => selected.has(el.id));
  const source: "selection" | "model" = chosen.length ? "selection" : "model";
  const list = chosen.length ? chosen : usable;
  const runs: CsdRunInput[] = list.map((el) => {
    const p = el.params as any;
    const width = Math.max(0.02, num(p.thickness, num(p.width, 0.1)));
    const height = Math.max(0.02, num(p.height, width));
    return {
      id: el.id,
      label: String(el.name || `${el.type} ${String(el.id).slice(-4)}`),
      type: String(el.type),
      system: String((el.properties as any)?.system ?? ""),
      width,
      height,
      start: [num(p.start?.[0]), num(p.start?.[1])] as [number, number],
      end: [num(p.end?.[0]), num(p.end?.[1])] as [number, number],
      elevation: num(p.elevation),
    };
  });
  return { runs, source };
}

/** Draw the arrangement as a section: metres in, a scaled SVG out. */
function sectionSvg(coordination: CsdCoordination, candidateIndex: number): string {
  const cand = coordination.result?.candidates?.[candidateIndex];
  const { boundary } = coordination;
  if (!cand) return `<div style="padding:14px;color:#94a3b8;font:12px system-ui">No arrangement to draw.</div>`;
  const scale = Math.min(520 / boundary.width, 260 / boundary.height);
  const w = boundary.width * scale;
  const h = boundary.height * scale;
  const pad = 10;
  const rects = cand.placements.map((p) => {
    const x = p.x * scale;
    const y = h - (p.y + p.height) * scale;
    const rw = Math.max(1, p.width * scale);
    const rh = Math.max(1, p.height * scale);
    const color = TYPE_COLOR[p.system] || TYPE_COLOR[p.id.split("-")[0]] || "#64748b";
    const label = p.width * scale > 26 && p.height * scale > 12
      ? `<text x="${(x + rw / 2).toFixed(1)}" y="${(y + rh / 2 + 3.5).toFixed(1)}" text-anchor="middle" font-size="9" fill="#0b1220" font-family="ui-monospace,monospace">${esc(Math.round(p.width * 1000))}</text>`
      : "";
    return `<g><rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" rx="1.5" fill="${color}" fill-opacity="0.85" stroke="#0b1220" stroke-width="0.8"/>${label}</g>`;
  }).join("");
  return `<svg width="${(w + pad * 2).toFixed(0)}" height="${(h + pad * 2).toFixed(0)}" viewBox="0 0 ${(w + pad * 2).toFixed(0)} ${(h + pad * 2).toFixed(0)}" style="background:#0b1220;border-radius:6px" data-csd-svg="1">
    <g transform="translate(${pad},${pad})">
      <rect x="0" y="0" width="${w.toFixed(1)}" height="${h.toFixed(1)}" fill="#111827" stroke="#334155" stroke-width="1"/>
      ${rects}
    </g>
  </svg>`;
}

function candidateButtons(coordination: CsdCoordination, index: number): string {
  const cands = coordination.result?.candidates ?? [];
  if (cands.length < 2) return "";
  return `<div style="display:flex;gap:6px;flex-wrap:wrap;margin:8px 0 0">` + cands.slice(0, 5).map((c, i) =>
    `<button data-csd-cand="${i}" style="padding:3px 9px;border-radius:12px;cursor:pointer;font:11px ui-monospace,monospace;
      background:${i === index ? "#1d4ed8" : "#1a1d27"};color:${i === index ? "#fff" : "#cbd5e1"};border:1px solid ${i === index ? "#2563eb" : "#334155"}">
      ${i + 1} · ${(c.metrics.utilization * 100).toFixed(0)}%</button>`).join("") + `</div>`;
}

function movesTable(moves: CsdRunMove[]): string {
  if (!moves.length) return "";
  return `<table style="width:100%;border-collapse:collapse;font:11px ui-monospace,monospace;color:#cbd5e1">
    <thead><tr style="color:#94a3b8;text-align:start">
      <th style="padding:4px 6px;font-weight:600">Run</th>
      <th style="padding:4px 6px;font-weight:600">Lateral (m)</th>
      <th style="padding:4px 6px;font-weight:600">Elevation (m)</th>
      <th style="padding:4px 6px;font-weight:600">Move (m)</th>
    </tr></thead><tbody>` + moves.map((mv) =>
      `<tr style="border-top:1px solid #1f2937">
        <td style="padding:4px 6px;color:${TYPE_COLOR[String(mv.label).split(" ")[0]] || "#e2e8f0"}">${esc(mv.label)}</td>
        <td style="padding:4px 6px">${fmt(mv.lateralFrom)} → ${fmt(mv.lateralTo)}</td>
        <td style="padding:4px 6px">${fmt(mv.elevationFrom)} → ${fmt(mv.elevationTo)}</td>
        <td style="padding:4px 6px">${fmt(Math.hypot(mv.dx, mv.dz))} across · ${fmt(mv.dy)} up</td>
      </tr>`).join("") + `</tbody></table>`;
}

/**
 * Move the runs to the chosen arrangement — one undoable step.
 *
 * Plain translations, one per run and one per fitting that rides on a moved
 * run, with no `follow` pass: the follow machinery re-aims elbows and carries
 * neighbouring ends, and on runs joined by fittings that moved the runs again
 * after the translation (a previewed 0.05 m rise landed as 0.10 m, and a
 * straight run came out skewed). csdTranslationPlan decides the whole set up
 * front, so what lands is what the table said.
 */
export async function applyCsdMoves(moves: CsdRunMove[]): Promise<number> {
  const real = moves.filter((mv) => Math.abs(mv.dx) > 0.001 || Math.abs(mv.dz) > 0.001 || Math.abs(mv.dy) > 0.001);
  if (!real.length) return 0;
  const plan = csdTranslationPlan(
    real.map((mv) => ({ id: mv.id, dx: mv.dx, dz: mv.dz, dy: mv.dy })),
    getElements().map((el) => ({ id: el.id, type: String(el.type), params: el.params as any })),
  );
  await history.transaction("Coordinate services (CSD)", () => {
    for (const mv of plan) {
      transformElements([mv.id], (el) => {
        const p = el.params as any;
        if (Array.isArray(p.start)) p.start = [p.start[0] + mv.dx, p.start[1] + mv.dz];
        if (Array.isArray(p.end)) p.end = [p.end[0] + mv.dx, p.end[1] + mv.dz];
        if (Array.isArray(p.point)) p.point = [p.point[0] + mv.dx, p.point[1] + mv.dz];
        if (p.elevation != null) p.elevation = num(p.elevation) + mv.dy;
        if (p.endElevation != null) p.endElevation = num(p.endElevation) + mv.dy;
      });
    }
  });
  return real.length;
}

export interface CsdRuleUse {
  appliedRuleIds: string[];
  blockedIds: string[];
  pairClearance: number;
  edgeClearance: number;
  profileLabel: string;
  diagnostics: string[];
}

/**
 * The project's approved CSD rules, compiled for these runs.
 *
 * Only two kinds of rule can change what this panel packs: pair and edge
 * clearances (which set the values below) and discipline restrictions (which
 * block a service outright). The compilation needs a positive section boundary,
 * so a neutral one is passed — the boundary is not what a clearance value
 * depends on. Preferred-side and service-order rules are the solver's business
 * and this panel does not claim to honour them.
 */
export function compileCsdRulesForRuns(runs: CsdRunInput[]): CsdRuleUse {
  const empty: CsdRuleUse = { appliedRuleIds: [], blockedIds: [], pairClearance: 0, edgeClearance: 0, profileLabel: "", diagnostics: [] };
  const handle = (ctx.features as any).kbCsdRulesPanel;
  const profile: KbCsdRuleProfile | null = typeof handle?.getProfile === "function" ? handle.getProfile() : null;
  if (!profile || !Array.isArray(profile.rules) || !profile.rules.length) return empty;
  // A run's system, not its element type. The old fallback (`run.system ||
  // run.type`) put "duct" where a rule names "supply-air", so every
  // system-scoped rule matched nothing and the panel quietly packed at the
  // typed default - an approved clearance that never applied. An anonymous run
  // now stays anonymous and says so, instead of borrowing a type name that no
  // rule will ever use.
  const systemless = runs.filter((run) => !String(run.system ?? "").trim());
  const compiled = compileKbCsdRules({
    profile,
    context: { discipline: "MEP", effectiveDate: new Date().toISOString().slice(0, 10) },
    boundary: { width: 100, height: 100 },
    items: runs.map((run) => ({ id: run.id, system: String(run.system ?? "").trim(), width: run.width, height: run.height })),
  });
  let pairClearance = 0;
  let edgeClearance = 0;
  for (const item of compiled.items) {
    edgeClearance = Math.max(edgeClearance, item.edgeClearance ?? 0);
    for (const value of Object.values(item.pairClearances ?? {})) pairClearance = Math.max(pairClearance, value);
  }
  const diagnostics = compiled.diagnostics.filter((d) => d.severity !== "info").map((d) => d.message);
  if (systemless.length) {
    // Say it: a rule profile with system-scoped rules cannot reach a run that
    // never recorded its system, and the packer then uses the typed values.
    diagnostics.push(
      `${systemless.length} of ${runs.length} run(s) carry no system (${systemless
        .slice(0, 3)
        .map((run) => run.label)
        .join(", ")}${systemless.length > 3 ? ", …" : ""}), so rules that name systems cannot match them. ` +
        "Route runs through Systems ▸ Fab Parts ▸ MEP Auto-Route, which records the system, or set the clearance here.",
    );
  }
  return {
    appliedRuleIds: compiled.appliedRuleIds,
    blockedIds: compiled.blockedItemIds,
    pairClearance,
    edgeClearance,
    profileLabel: compiled.appliedRuleIds.length || compiled.blockedItemIds.length ? `${profile.name} rev ${profile.revision}` : "",
    diagnostics,
  };
}

export function openMepCsdPanel(): void {
  document.getElementById(MODAL_ID)?.remove();
  const collected = collectCsdRuns();
  const ruleUse = compileCsdRulesForRuns(collected.runs);
  if (ruleUse.blockedIds.length) {
    const blocked = new Set(ruleUse.blockedIds);
    collected.runs = collected.runs.filter((run) => !blocked.has(run.id));
  }
  const state = {
    width: 0,
    height: 0,
    clearance: ruleUse.pairClearance > 0 ? ruleUse.pairClearance : 0.05,
    edge: ruleUse.edgeClearance > 0 ? ruleUse.edgeClearance : 0.05,
    vertical: "none" as "top" | "bottom" | "none",
    candidate: 0,
    coordination: null as CsdCoordination | null,
  };

  const overlay = document.createElement("div");
  overlay.id = MODAL_ID;
  overlay.style.cssText =
    "position:fixed;inset:0;z-index:10030;background:#080c14cc;display:flex;align-items:center;justify-content:center;padding:18px;" +
    "font:13px/1.5 system-ui;color:#e5e7eb";
  document.body.appendChild(overlay);

  const card = document.createElement("section");
  card.style.cssText =
    "width:min(920px,96vw);max-height:90vh;overflow:auto;background:#111827;border:1px solid #374151;border-radius:12px;padding:18px";
  overlay.appendChild(card);

  const close = () => overlay.remove();
  overlay.addEventListener("mousedown", (e) => { if (e.target === overlay) close(); });

  const inputStyle = "width:82px;padding:4px 6px;background:#0b1220;color:#e5e7eb;border:1px solid #374151;border-radius:5px;font:12px ui-monospace,monospace";
  const field = (label: string, id: string, value: number, step: number) =>
    `<label style="display:flex;flex-direction:column;gap:2px;color:#94a3b8;font-size:11px">${label}
      <input id="${id}" type="number" step="${step}" min="0" value="${value}" style="${inputStyle}"/></label>`;

  function render(): void {
    const { runs, source } = collected;
    if (runs.length < 2) {
      card.innerHTML = `
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px">
          <div style="font-weight:700;font-size:15px;flex:1">Coordinate services (CSD)</div>
          <button id="obs-csd-close" style="padding:4px 10px;background:transparent;color:#94a3b8;border:1px solid #374151;border-radius:5px;cursor:pointer">Close</button>
        </div>
        <div style="color:#94a3b8;font-size:12.5px;line-height:1.6">
          ${runs.length ? "Select at least two MEP runs." : "No MEP runs in the model yet."}<br>
          Draw ducts, pipes, cable trays or conduit, select two or more of them, then run this again.
        </div>`;
      card.querySelector("#obs-csd-close")?.addEventListener("click", close);
      return;
    }

    const coord = state.coordination ?? buildCsdCoordination(runs, {
      boundary: state.width > 0 && state.height > 0 ? { width: state.width, height: state.height } : undefined,
      clearance: state.clearance,
      edgeClearance: state.edge,
      verticalPreference: state.vertical,
    });
    state.coordination = coord;
    if (state.width <= 0) state.width = coord.boundary.width;
    if (state.height <= 0) state.height = coord.boundary.height;

    const moves = movesForCandidate(coord, state.candidate);
    const status = coord.result?.status ?? "invalid-input";
    const util = coord.result?.candidates?.[state.candidate]?.metrics?.utilization ?? 0;
    const noop = movesAreNoops(moves, 0.01);

    card.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:4px">
        <div style="font-weight:700;font-size:15px;flex:1">Coordinate services (CSD)</div>
        <button id="obs-csd-close" style="padding:4px 10px;background:transparent;color:#94a3b8;border:1px solid #374151;border-radius:5px;cursor:pointer">Close</button>
      </div>
      <div style="color:#94a3b8;font-size:11.5px;margin-bottom:12px">
        ${runs.length} MEP run(s) from the ${source === "selection" ? "current selection" : "model (nothing was selected)"} ·
        section axis ${coord.frame ? `${coord.frame.axis[0] ? "x" : "z"}` : "—"} ·
        ${coord.skipped.length ? `${coord.skipped.length} run(s) left out` : "all runs take part"}
      </div>
      <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end;margin-bottom:12px">
        ${field("Section width (m)", "obs-csd-w", state.width, 0.05)}
        ${field("Section height (m)", "obs-csd-h", state.height, 0.05)}
        ${field("Clearance (m)", "obs-csd-c", state.clearance, 0.01)}
        ${field("Edge (m)", "obs-csd-e", state.edge, 0.01)}
        <label style="display:flex;flex-direction:column;gap:2px;color:#94a3b8;font-size:11px">Prefer
          <select id="obs-csd-v" style="${inputStyle};width:96px">
            <option value="none"${state.vertical === "none" ? " selected" : ""}>compact</option>
            <option value="top"${state.vertical === "top" ? " selected" : ""}>top</option>
            <option value="bottom"${state.vertical === "bottom" ? " selected" : ""}>bottom</option>
          </select></label>
        <button id="obs-csd-pack" style="padding:6px 14px;background:#1d4ed8;color:#fff;border:0;border-radius:6px;cursor:pointer;font-weight:600">Pack</button>
      </div>
      <div style="display:flex;gap:16px;flex-wrap:wrap;align-items:flex-start">
        <div>${sectionSvg(coord, state.candidate)}${candidateButtons(coord, state.candidate)}</div>
        <div style="flex:1;min-width:260px">
          <div style="font:11px ui-monospace,monospace;color:#94a3b8;margin-bottom:6px" data-csd-status="${status}">
            ${status === "solved" ? "arrangement found" : status === "partial" ? "best arrangement found (bounded search)" : status === "infeasible" ? "no arrangement fits this section" : "invalid input"}
            · ${(util * 100).toFixed(0)}% of the section used
            · ${coord.result?.exploredNodes ?? 0} positions tried
          </div>
          ${movesTable(moves)}
          ${coord.skipped.length ? `<div style="margin-top:10px;font-size:11.5px;color:#fbbf24">Left out: ` +
            coord.skipped.map((s) => `${esc(s.label)} (${esc(s.reason)})`).join(", ") + `</div>` : ""}
          ${(coord.diagnostics ?? []).length ? `<div style="margin-top:8px;font-size:11px;color:#6b7280">${coord.diagnostics.map(esc).join("<br>")}</div>` : ""}
          <button id="obs-csd-apply" ${noop || !moves.length ? "disabled" : ""}
            style="margin-top:12px;padding:7px 16px;border-radius:6px;font-weight:600;cursor:${noop ? "default" : "pointer"};
            background:${noop ? "#1f2937" : "#047857"};color:${noop ? "#6b7280" : "#fff"};border:0">
            ${noop ? "Already coordinated" : `Apply to ${moves.length} run(s)`}
          </button>
          ${ruleUse.appliedRuleIds.length || ruleUse.blockedIds.length ? `<div style="margin-top:10px;font-size:11.5px;color:#93c5fd" data-csd-rules="${ruleUse.appliedRuleIds.length}">
            ${ruleUse.appliedRuleIds.length} approved rule(s) applied from ${esc(ruleUse.profileLabel)}:
            ${ruleUse.appliedRuleIds.map(esc).join(", ")}${ruleUse.pairClearance > 0 ? ` · strictest pair clearance ${fmt(ruleUse.pairClearance)} m` : ""}${ruleUse.edgeClearance > 0 ? ` · edge ${fmt(ruleUse.edgeClearance)} m` : ""}
            ${ruleUse.blockedIds.length ? `<br><span style="color:#f87171">${ruleUse.blockedIds.length} run(s) blocked by a discipline restriction and left out: ${ruleUse.blockedIds.length}</span>` : ""}
          </div>` : ""}
          ${ruleUse.diagnostics.length ? `<div style="margin-top:6px;font-size:11px;color:#fbbf24">${ruleUse.diagnostics.map(esc).join("<br>")}</div>` : ""}
          <div style="margin-top:10px;font-size:11px;color:#6b7280;line-height:1.55">
            ${ruleUse.appliedRuleIds.length
              ? "The clearance values above come from the project's approved rules (Systems ▸ CSD Rules) and can be overridden here for this run."
              : "Clearances are the values above — this build ships no jurisdiction's CSD rules, and this project has no approved rules yet (Systems ▸ CSD Rules)."}
            The packer takes one clearance for every pair, so the strictest approved pair clearance is the one used.
            Runs at an angle to the section axis are listed and left where they are. Each apply is one undo step.
          </div>
        </div>
      </div>`;

    card.querySelector("#obs-csd-close")?.addEventListener("click", close);
    const repack = () => {
      state.width = num((card.querySelector("#obs-csd-w") as HTMLInputElement)?.value, state.width);
      state.height = num((card.querySelector("#obs-csd-h") as HTMLInputElement)?.value, state.height);
      state.clearance = Math.max(0, num((card.querySelector("#obs-csd-c") as HTMLInputElement)?.value, state.clearance));
      state.edge = Math.max(0, num((card.querySelector("#obs-csd-e") as HTMLInputElement)?.value, state.edge));
      state.vertical = String((card.querySelector("#obs-csd-v") as HTMLSelectElement)?.value || "none") as "top" | "bottom" | "none";
      state.candidate = 0;
      state.coordination = null;
      render();
    };
    card.querySelector("#obs-csd-pack")?.addEventListener("click", repack);
    for (const id of ["#obs-csd-w", "#obs-csd-h", "#obs-csd-c", "#obs-csd-e"]) {
      card.querySelector(id)?.addEventListener("change", repack);
    }
    card.querySelector("#obs-csd-v")?.addEventListener("change", repack);
    for (const b of Array.from(card.querySelectorAll("[data-csd-cand]"))) {
      b.addEventListener("click", () => {
        state.candidate = Number((b as HTMLElement).dataset.csdCand || 0);
        render();
      });
    }
    card.querySelector("#obs-csd-apply")?.addEventListener("click", () => {
      void (async () => {
        const count = await applyCsdMoves(moves);
        if (!count) { notify("info", "Nothing moved — the runs already sit in this arrangement"); return; }
        notify("success", `Coordinated ${count} service run(s) — one undo step`);
        state.coordination = null;
        render();
      })();
    });
  }

  render();
}

// Service handle for other features and probes (same pattern as the system
// browser): the panel is reachable without going through the palette.
try {
  (ctx.features as any).mepCsdPanel = { open: openMepCsdPanel, collectRuns: collectCsdRuns, applyMoves: applyCsdMoves };
} catch {
  /* ctx not ready — palette command still registered below */
}

try {
  registerCommand({
    id: "mep.csdCoordinate",
    label: "MEP — Coordinate services (CSD cross-section packing)",
    category: "MEP",
    hint: "Packs the selected MEP runs into a corridor cross-section with the clearances you enter, and moves them there in one undo step",
    run: () => openMepCsdPanel(),
  });
} catch {
  /* command palette deferred */
}
