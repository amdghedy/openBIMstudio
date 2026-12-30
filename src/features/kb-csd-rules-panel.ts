/**
 * MEP — CSD rule profile panel.
 *
 * The project's CSD clearances as rules the engineer owns: add a rule, give it
 * the document and clause it comes from, approve it with a name and a date,
 * revoke it, or import/export the profile as JSON. Nothing here invents a
 * value: a fresh project starts with an empty profile, because this build ships
 * no jurisdiction's rules.
 *
 * The store is modules/mep/kb-csd-profile.ts; validation and compilation are
 * modules/mep/kb-csd-rules.ts. The profile lives with the project (projects.ts
 * hydrates and saves it through getKbCsdProfile/setKbCsdProfile), and the CSD
 * panel compiles it so an approved rule, not a typed number, can set the
 * clearance it packs with.
 */
import { ctx } from "../core/context";
import { notify } from "../core/notify";
import { registerCommand } from "./command-palette";
import {
  addKbCsdRule,
  approveKbCsdRule,
  bumpKbCsdProfileRevision,
  createKbCsdProfile,
  kbCsdProfileStats,
  loadKbCsdProfileSession,
  parseKbCsdProfile,
  removeKbCsdRule,
  saveKbCsdProfileSession,
  revokeKbCsdRule,
  serializeKbCsdProfile,
  type KbCsdProfileResult,
} from "../modules/mep/kb-csd-profile";
import type { KbCsdRule, KbCsdRuleProfile, KbRuleSourceKind } from "../modules/mep/kb-csd-rules";

const MODAL_ID = "obs-kb-csd-modal";
const DEFAULT_ID = "project-csd";
const SOURCE_KINDS: KbRuleSourceKind[] = ["project-specification", "consultant-instruction", "approved-rfi", "engineering-decision", "standard"];

const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as Record<string, string>)[c]);
const num = (v: unknown, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback);

/* ── the profile that belongs to the open project ───────────────────────── */
let currentProfile: KbCsdRuleProfile | null = null;
let hydrated = false;

/**
 * The project's CSD rule profile, or an empty one for a project that has none.
 * Before any project is opened the profile comes from the session mirror, so an
 * edit made in a session with no project file survives a reload.
 */
export function getKbCsdProfile(): KbCsdRuleProfile {
  if (!hydrated) {
    hydrated = true;
    const mirrored = loadKbCsdProfileSession();
    if (mirrored) currentProfile = mirrored;
  }
  if (!currentProfile) currentProfile = createKbCsdProfile({ id: DEFAULT_ID, name: "Project CSD rules", jurisdiction: "project-defined" });
  return currentProfile;
}

/**
 * Replace the profile — projects.ts calls this when a project is opened. The
 * project is authoritative from then on, so its copy (or its absence) replaces
 * the session mirror too.
 */
export function setKbCsdProfile(profile: KbCsdRuleProfile | null | undefined): void {
  hydrated = true;
  currentProfile = profile && Array.isArray(profile.rules) ? profile : null;
  saveKbCsdProfileSession(currentProfile);
}

/** Apply a store result: keep the profile on success, surface the refusal. */
function commit(result: KbCsdProfileResult, okMessage: string): boolean {
  if (!result.applied) {
    const message = result.diagnostics.filter((d) => d.severity === "error").map((d) => d.message).join(" ");
    notify("warn", message || "The rule profile refused that change.");
    return false;
  }
  currentProfile = result.profile;
  saveKbCsdProfileSession(currentProfile);
  notify("success", okMessage);
  return true;
}

function describeRule(rule: KbCsdRule): string {
  switch (rule.kind) {
    case "pair-clearance": return `${rule.systems[0]} ↔ ${rule.systems[1]}: ${rule.value.toFixed(3)} m apart`;
    case "edge-clearance": return `${rule.system}: ${rule.value.toFixed(3)} m from the section edge`;
    case "service-order": return `${rule.upperSystem} above ${rule.lowerSystem}, ${rule.gap.toFixed(3)} m gap`;
    case "preferred-side": return `${rule.system} prefers the ${rule.side} (strength ${rule.strength})`;
    case "discipline-restriction": return `${rule.discipline}: ${(rule.allowedSystems ?? []).join(", ") || "—"} allowed, ${(rule.prohibitedSystems ?? []).join(", ") || "—"} prohibited`;
    case "system-priority": return `${rule.system}: priority ${rule.priority}`;
    default: return (rule as KbCsdRule).kind;
  }
}

export function openKbCsdRulesPanel(): void {
  document.getElementById(MODAL_ID)?.remove();

  const overlay = document.createElement("div");
  overlay.id = MODAL_ID;
  overlay.style.cssText =
    "position:fixed;inset:0;z-index:10030;background:#080c14cc;display:flex;align-items:center;justify-content:center;padding:18px;" +
    "font:13px/1.5 system-ui;color:#e5e7eb";
  document.body.appendChild(overlay);

  const card = document.createElement("section");
  card.style.cssText =
    "width:min(940px,96vw);max-height:90vh;overflow:auto;background:#111827;border:1px solid #374151;border-radius:12px;padding:18px";
  overlay.appendChild(card);

  const close = () => overlay.remove();
  overlay.addEventListener("mousedown", (e) => { if (e.target === overlay) close(); });

  const inputStyle = "padding:4px 6px;background:#0b1220;color:#e5e7eb;border:1px solid #374151;border-radius:5px;font:12px ui-monospace,monospace";
  const label = (text: string, body: string) =>
    `<label style="display:flex;flex-direction:column;gap:2px;color:#94a3b8;font-size:11px">${text}${body}</label>`;

  const kind = { value: "pair-clearance" as KbCsdRule["kind"] };

  function render(): void {
    const profile = getKbCsdProfile();
    const stats = kbCsdProfileStats(profile);
    const rows = profile.rules.map((rule) => {
      const approved = rule.approval === "approved";
      return `<tr style="border-top:1px solid #1f2937">
        <td style="padding:5px 6px;font:11px ui-monospace,monospace;color:#93c5fd">${esc(rule.id)}</td>
        <td style="padding:5px 6px">${esc(describeRule(rule))}</td>
        <td style="padding:5px 6px;font:11px ui-monospace,monospace;color:${approved ? "#34d399" : "#fbbf24"}">${approved ? "approved" : "draft"}</td>
        <td style="padding:5px 6px;font:11px ui-monospace,monospace;color:#94a3b8">${esc(rule.source.documentId)}${rule.source.revision ? " rev " + esc(rule.source.revision) : ""} § ${esc(rule.source.clause)}</td>
        <td style="padding:5px 6px;white-space:nowrap">
          <button data-kb-approve="${esc(rule.id)}" style="padding:3px 8px;border-radius:5px;cursor:pointer;font:11px system-ui;background:${approved ? "#1f2937" : "#047857"};color:${approved ? "#6b7280" : "#fff"};border:0">${approved ? "Approved" : "Approve"}</button>
          ${approved ? `<button data-kb-revoke="${esc(rule.id)}" style="margin-inline-start:4px;padding:3px 8px;border-radius:5px;cursor:pointer;font:11px system-ui;background:transparent;color:#fbbf24;border:1px solid #4b5563">Revoke</button>` : ""}
          <button data-kb-remove="${esc(rule.id)}" style="margin-inline-start:4px;padding:3px 8px;border-radius:5px;cursor:pointer;font:11px system-ui;background:transparent;color:#f87171;border:1px solid #4b5563">Remove</button>
        </td>
      </tr>`;
    }).join("");

    card.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:4px">
        <div style="font-weight:700;font-size:15px;flex:1">CSD rule profile</div>
        <button id="obs-kb-close" style="padding:4px 10px;background:transparent;color:#94a3b8;border:1px solid #374151;border-radius:5px;cursor:pointer">Close</button>
      </div>
      <div style="color:#94a3b8;font-size:11.5px;margin-bottom:12px" data-kb-stats="${stats.total}/${stats.approved}/${stats.draft}">
        ${stats.total} rule(s) · ${stats.approved} approved · ${stats.draft} draft ·
        ${stats.withProvenance} with a document/clause · revision ${esc(profile.revision)} · ${esc(profile.jurisdiction)}
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin-bottom:12px">
        ${label("Profile name", `<input id="obs-kb-name" value="${esc(profile.name)}" style="${inputStyle};width:200px"/>`)}
        ${label("Jurisdiction", `<input id="obs-kb-jur" value="${esc(profile.jurisdiction)}" style="${inputStyle};width:150px"/>`)}
        ${label("Revision", `<input id="obs-kb-rev" value="${esc(profile.revision)}" style="${inputStyle};width:70px"/>`)}
        <button id="obs-kb-save-meta" style="padding:5px 12px;background:#1d4ed8;color:#fff;border:0;border-radius:6px;cursor:pointer;font-weight:600">Save header</button>
        <button id="obs-kb-export" style="padding:5px 12px;background:transparent;color:#cbd5e1;border:1px solid #4b5563;border-radius:6px;cursor:pointer">Export JSON</button>
        <button id="obs-kb-import" style="padding:5px 12px;background:transparent;color:#cbd5e1;border:1px solid #4b5563;border-radius:6px;cursor:pointer">Import JSON…</button>
        <input id="obs-kb-file" type="file" accept="application/json,.json" style="display:none"/>
      </div>
      ${stats.total ? `<table style="width:100%;border-collapse:collapse;font-size:12px;color:#cbd5e1">
        <thead><tr style="color:#94a3b8;text-align:start">
          <th style="padding:4px 6px;font-weight:600;text-align:start">Rule</th>
          <th style="padding:4px 6px;font-weight:600;text-align:start">What it says</th>
          <th style="padding:4px 6px;font-weight:600;text-align:start">State</th>
          <th style="padding:4px 6px;font-weight:600;text-align:start">Provenance</th>
          <th style="padding:4px 6px"></th>
        </tr></thead><tbody>${rows}</tbody></table>`
        : `<div style="padding:10px 0;color:#94a3b8;font-size:12px">No rules yet. A project with no rules packs with the clearances the engineer types into the CSD panel.</div>`}
      <div style="margin-top:14px;padding-top:12px;border-top:1px solid #1f2937">
        <div style="font-weight:600;margin-bottom:8px">Add a rule</div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end">
          ${label("Kind", `<select id="obs-kb-kind" style="${inputStyle};width:170px">
            ${(["pair-clearance", "edge-clearance", "service-order", "system-priority"] as KbCsdRule["kind"][]).map((k) =>
              `<option value="${k}"${kind.value === k ? " selected" : ""}>${k}</option>`).join("")}
          </select>`)}
          <span id="obs-kb-fields" style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end"></span>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin-top:10px">
          ${label("Source", `<select id="obs-kb-src" style="${inputStyle};width:170px">
            ${SOURCE_KINDS.map((k) => `<option value="${k}"${k === "project-specification" ? " selected" : ""}>${k}</option>`).join("")}
          </select>`)}
          ${label("Document", `<input id="obs-kb-doc" placeholder="MEP-STD-001" style="${inputStyle};width:150px"/>`)}
          ${label("Clause", `<input id="obs-kb-clause" placeholder="5.2" style="${inputStyle};width:80px"/>`)}
          ${label("Revision", `<input id="obs-kb-docrev" placeholder="A" style="${inputStyle};width:60px"/>`)}
          ${label("Approved by", `<input id="obs-kb-by" placeholder="name" style="${inputStyle};width:130px"/>`)}
          ${label("Approved on", `<input id="obs-kb-on" type="date" style="${inputStyle};width:130px"/>`)}
          <button id="obs-kb-add" style="padding:6px 14px;background:#047857;color:#fff;border:0;border-radius:6px;cursor:pointer;font-weight:600">Add rule</button>
        </div>
        <div style="margin-top:10px;font-size:11px;color:#6b7280;line-height:1.55">
          A rule is stored as a draft until it is approved. Approval needs the approver, the date and the document/clause it
          comes from — a rule with no provenance cannot be approved, and only approved, in-force rules change what the CSD panel packs with.
          This build ships no jurisdiction's clearances; every value here is the project's own.
        </div>
      </div>`;

    card.querySelector("#obs-kb-close")?.addEventListener("click", close);

    card.querySelector("#obs-kb-save-meta")?.addEventListener("click", () => {
      const p = getKbCsdProfile();
      const name = String((card.querySelector("#obs-kb-name") as HTMLInputElement)?.value || "").trim();
      const jurisdiction = String((card.querySelector("#obs-kb-jur") as HTMLInputElement)?.value || "").trim();
      const revision = String((card.querySelector("#obs-kb-rev") as HTMLInputElement)?.value || "").trim();
      const renamed = { ...p, name: name || p.name, jurisdiction: jurisdiction || p.jurisdiction };
      currentProfile = renamed;
      saveKbCsdProfileSession(currentProfile);
      if (revision && revision !== p.revision) {
        if (!commit(bumpKbCsdProfileRevision(renamed, revision), `Rule profile revision ${revision}`)) return;
      } else {
        notify("success", "Rule profile header saved");
      }
      render();
    });

    card.querySelector("#obs-kb-export")?.addEventListener("click", () => {
      const profile = getKbCsdProfile();
      const blob = new Blob([serializeKbCsdProfile(profile)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${profile.id || "csd-rules"}-rev${profile.revision || "01"}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      notify("info", "Rule profile exported");
    });

    card.querySelector("#obs-kb-import")?.addEventListener("click", () => (card.querySelector("#obs-kb-file") as HTMLInputElement)?.click());
    card.querySelector("#obs-kb-file")?.addEventListener("change", () => {
      const file = (card.querySelector("#obs-kb-file") as HTMLInputElement)?.files?.[0];
      if (!file) return;
      void file.text().then((text) => {
        const parsed = parseKbCsdProfile(text);
        if (!parsed.profile) {
          notify("warn", "Imported profile refused: " + (parsed.diagnostics.find((d) => d.severity === "error")?.message ?? "invalid profile"));
          return;
        }
        currentProfile = parsed.profile;
        saveKbCsdProfileSession(currentProfile);
        notify("success", `Rule profile imported — ${parsed.profile.rules.length} rule(s), revision ${parsed.profile.revision}`);
        render();
      });
    });

    // kind-specific inputs
    const fields = card.querySelector("#obs-kb-fields") as HTMLElement | null;
    const paintFields = () => {
      if (!fields) return;
      const k = kind.value;
      fields.innerHTML =
        k === "pair-clearance"
          ? label("System A", `<input id="obs-kb-a" placeholder="supply-air" style="${inputStyle};width:120px"/>`) +
            label("System B", `<input id="obs-kb-b" placeholder="chilled-water" style="${inputStyle};width:120px"/>`) +
            label("Clearance (m)", `<input id="obs-kb-v" type="number" step="0.005" min="0" value="0.05" style="${inputStyle};width:90px"/>`)
          : k === "edge-clearance"
            ? label("System", `<input id="obs-kb-a" placeholder="supply-air" style="${inputStyle};width:120px"/>`) +
              label("Edge clearance (m)", `<input id="obs-kb-v" type="number" step="0.005" min="0" value="0.05" style="${inputStyle};width:90px"/>`)
            : k === "service-order"
              ? label("Upper system", `<input id="obs-kb-a" placeholder="cable-tray" style="${inputStyle};width:120px"/>`) +
                label("Lower system", `<input id="obs-kb-b" placeholder="chilled-water" style="${inputStyle};width:120px"/>`) +
                label("Gap (m)", `<input id="obs-kb-v" type="number" step="0.005" min="0" value="0.05" style="${inputStyle};width:90px"/>`)
              : label("System", `<input id="obs-kb-a" placeholder="supply-air" style="${inputStyle};width:120px"/>`) +
                label("Priority", `<input id="obs-kb-v" type="number" step="1" value="1" style="${inputStyle};width:70px"/>`);
    };
    paintFields();
    card.querySelector("#obs-kb-kind")?.addEventListener("change", () => {
      kind.value = String((card.querySelector("#obs-kb-kind") as HTMLSelectElement)?.value || "pair-clearance") as KbCsdRule["kind"];
      paintFields();
    });

    card.querySelector("#obs-kb-add")?.addEventListener("click", () => {
      const read = (sel: string) => String((card.querySelector(sel) as HTMLInputElement)?.value || "").trim();
      const id = `r-${Date.now().toString(36)}`;
      const source = {
        kind: (read("#obs-kb-src") || "project-specification") as KbRuleSourceKind,
        documentId: read("#obs-kb-doc"),
        clause: read("#obs-kb-clause"),
        ...(read("#obs-kb-docrev") ? { revision: read("#obs-kb-docrev") } : {}),
      };
      const value = num((card.querySelector("#obs-kb-v") as HTMLInputElement)?.value, 0);
      const a = read("#obs-kb-a");
      const b = read("#obs-kb-b");
      let rule: KbCsdRule;
      if (kind.value === "pair-clearance") {
        rule = { id, title: `${a} to ${b} clearance`, kind: "pair-clearance", systems: [a, b], value, approval: "draft", source };
      } else if (kind.value === "edge-clearance") {
        rule = { id, title: `${a} edge clearance`, kind: "edge-clearance", system: a, value, approval: "draft", source };
      } else if (kind.value === "service-order") {
        rule = { id, title: `${a} above ${b}`, kind: "service-order", upperSystem: a, lowerSystem: b, gap: value, approval: "draft", source };
      } else {
        rule = { id, title: `${a} priority`, kind: "system-priority", system: a, priority: value, approval: "draft", source };
      }
      const added = addKbCsdRule(getKbCsdProfile(), rule);
      const by = read("#obs-kb-by");
      const on = read("#obs-kb-on");
      // Say everything approval still needs, in one message. A user who filled
      // the rule but left the approval fields blank used to get a plain "Rule
      // added as a draft" - which reads as done - and then found out one field
      // at a time by clicking Approve on a rule the CSD panel will not pack with.
      const missing: string[] = [];
      if (!by) missing.push("the approver's name");
      if (!on) missing.push("an ISO approval date");
      const draftMessage = missing.length
        ? `Rule added as a draft. Approving it still needs ${missing.join(" and ")}.`
        : "Rule added as a draft";
      if (!commit(added, draftMessage)) return;
      if (by && on) {
        const approved = approveKbCsdRule(added.profile, id, { approvedBy: by, approvedAt: on });
        commit(approved, `Rule approved by ${by}`);
      }
      render();
    });

    for (const b of Array.from(card.querySelectorAll("[data-kb-approve]"))) {
      b.addEventListener("click", () => {
        const id = (b as HTMLElement).dataset.kbApprove || "";
        const by = String((card.querySelector("#obs-kb-by") as HTMLInputElement)?.value || "").trim();
        const on = String((card.querySelector("#obs-kb-on") as HTMLInputElement)?.value || "").trim();
        const rule = getKbCsdProfile().rules.find((r) => r.id === id);
        if (rule?.approval === "approved") { notify("info", "That rule is already approved"); return; }
        if (commit(approveKbCsdRule(getKbCsdProfile(), id, { approvedBy: by, approvedAt: on }), "Rule approved")) render();
      });
    }
    for (const b of Array.from(card.querySelectorAll("[data-kb-revoke]"))) {
      b.addEventListener("click", () => {
        const id = (b as HTMLElement).dataset.kbRevoke || "";
        if (commit(revokeKbCsdRule(getKbCsdProfile(), id), "Rule revoked — back to draft")) render();
      });
    }
    for (const b of Array.from(card.querySelectorAll("[data-kb-remove]"))) {
      b.addEventListener("click", () => {
        const id = (b as HTMLElement).dataset.kbRemove || "";
        currentProfile = removeKbCsdRule(getKbCsdProfile(), id).profile;
        saveKbCsdProfileSession(currentProfile);
        notify("info", "Rule removed");
        render();
      });
    }
  }

  render();
}

// Service handle for other features and probes.
try {
  (ctx.features as any).kbCsdRulesPanel = {
    open: openKbCsdRulesPanel,
    getProfile: getKbCsdProfile,
    setProfile: setKbCsdProfile,
  };
} catch {
  /* ctx not ready — palette command still registered below */
}

try {
  registerCommand({
    id: "mep.csdRuleProfile",
    label: "MEP — CSD rule profile (project clearances with provenance)",
    category: "MEP",
    hint: "Add, approve and export the project's CSD clearance rules; approved rules are what the CSD panel packs with",
    run: () => openKbCsdRulesPanel(),
  });
} catch {
  /* command palette deferred */
}
