/**
 * Transfer Project Standards + Documentation Templates dialog
 * (Batch 8 Wave 4, audit 76) — Manage ▸ Transfer Standards /
 * Documentation Templates, and the command palette.
 *
 * Three jobs, one canonical dialog (no duplicate transfer/template UI
 * elsewhere):
 *  - Transfer: pick a source — a standards file (.json exported here)
 *    or another saved project in this app — tick the standard
 *    categories (with source counts), choose the conflict policy, and
 *    apply. The file/project is validated whole before anything is
 *    merged; an invalid source is refused with the reason and nothing
 *    changes. The report names added/updated/skipped/renamed per
 *    category.
 *  - Export: write the current project's selected categories to a
 *    versioned standards file.
 *  - Templates: save the current project's documentation standards
 *    (optionally levels/views and sheets) as a named template, list
 *    templates with what they seed, delete user templates. New
 *    projects pick a template on the home screen.
 *
 * Definitions only: per-view bindings, keynote assignments, model
 * geometry and revision history never travel, and the dialog says so.
 */
import {
  buildStandardsFile, buildTemplateFromSnapshot, extractStandards,
  formatTransferReport, parseStandardsFile, summarizeBag,
  templateSummaryLine, validateBag,
  type ConflictPolicy, type DocumentationTemplate, type StandardsBag,
} from "../modules/standards/transfer-standards";
import {
  currentStandardsSnapshot, snapshotFromProjectDoc,
  transferIntoCurrentProject,
} from "../modules/standards/apply-standards";
import {
  deleteDocumentationTemplate, listDocumentationTemplates,
  saveDocumentationTemplate,
} from "../modules/standards/documentation-templates";
import { getCurrentProject } from "../modules/projects/projects";
import * as projectStore from "../modules/projects/store";
import { getLevels } from "./authoring";
import { registerCommand } from "./command-palette";
import { confirmDialog, promptLine } from "./form-modal";
import { uiAlert } from "../core/notify";
import { APP_VERSION } from "../version";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" } as Record<string, string>)[c]);

const LABEL = "font-size:12px;color:#94a3b8;display:block;margin-bottom:4px;";
const FIELD = "box-sizing:border-box;background:#1e293b;border:1px solid #475569;color:#f8fafc;padding:6px 10px;border-radius:6px;font-size:13px;";
const BTN = "background:#334155;color:#f8fafc;border:1px solid #475569;padding:6px 12px;border-radius:6px;font-size:12px;cursor:pointer;";
const PRIMARY = "background:#2563eb;color:#fff;border:none;padding:8px 18px;border-radius:6px;font-size:13px;font-weight:600;cursor:pointer;";
const SECTION = "background:#0f172a;padding:14px;border-radius:8px;border:1px solid #334155;";
const NOTE = "font-size:12px;color:#94a3b8;line-height:1.5;";

type Tab = "transfer" | "export" | "templates";

function categoryChecklist(bag: StandardsBag, prefix: string): string {
  return summarizeBag(bag).map((s) => `
    <label style="display:flex;align-items:center;gap:8px;padding:4px 0;font-size:13px;${s.count ? "cursor:pointer" : "opacity:.55"}">
      <input type="checkbox" class="${prefix}-cat" data-id="${s.id}"
        ${s.count ? "checked" : "disabled"} />
      <span>${esc(s.label)}</span>
      <span style="margin-inline-start:auto;color:#94a3b8;font-size:12px;text-align:end">
        ${s.count ? `${s.count}` : esc(s.emptyNote)}
      </span>
    </label>`).join("");
}

function checkedCategories(card: HTMLElement, prefix: string): string[] {
  return [...card.querySelectorAll<HTMLInputElement>(`.${prefix}-cat`)]
    .filter((cb) => cb.checked && !cb.disabled)
    .map((cb) => cb.getAttribute("data-id") || "")
    .filter(Boolean);
}

export function openTransferStandardsPanel(tab: Tab = "transfer"): void {
  document.getElementById("obs-transfer-standards")?.remove();
  const current = getCurrentProject();

  const overlay = document.createElement("div");
  overlay.id = "obs-transfer-standards";
  overlay.style.cssText =
    "position:fixed;inset:0;background:rgba(2,6,23,.72);z-index:12000;"
    + "display:flex;align-items:center;justify-content:center;padding:16px;";
  const card = document.createElement("div");
  card.style.cssText =
    "background:#1e293b;color:#f8fafc;border:1px solid #475569;border-radius:10px;"
    + "width:min(680px,100%);max-height:92vh;display:flex;flex-direction:column;"
    + "font-family:system-ui,sans-serif;box-shadow:0 24px 64px rgba(0,0,0,.5);";
  card.innerHTML = `
    <div style="padding:16px 20px 0;">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <h2 style="margin:0;font-size:17px;">Transfer Project Standards</h2>
        <button id="obs-ts-close" style="${BTN}">Close</button>
      </div>
      <p style="${NOTE}margin:8px 0 0;">
        ${current
          ? `Target project: <strong>${esc(current.name)}</strong>.`
          : "No project is open — open or create one before transferring or exporting."}
        Definitions only: view bindings, keynote assignments, model geometry
        and revision history do not travel. Colour schemes are built-in only
        in this app, so there is no user colour scheme to transfer.
      </p>
      <div style="display:flex;gap:8px;margin-top:12px;">
        ${(["transfer", "export", "templates"] as Tab[]).map((t) => `
          <button class="obs-ts-tab" data-tab="${t}" style="${BTN}">
            ${t === "transfer" ? "Transfer in" : t === "export" ? "Export standards file" : "Documentation templates"}
          </button>`).join("")}
      </div>
    </div>
    <div style="padding:16px 20px;overflow-y:auto;display:flex;flex-direction:column;gap:14px;">
      <div id="obs-ts-pane-transfer" style="display:flex;flex-direction:column;gap:14px;">
        <div style="${SECTION}">
          <span style="${LABEL}">Source</span>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            <button id="obs-ts-pick-file" style="${BTN}">Standards file (.json)…</button>
            <select id="obs-ts-source-project" style="${FIELD}flex:1;min-width:200px;">
              <option value="">Another saved project…</option>
            </select>
          </div>
          <div id="obs-ts-source-status" style="${NOTE}margin-top:8px;">
            No source chosen yet. A source is validated whole before anything
            is merged — an invalid file is refused with the reason.
          </div>
        </div>
        <div style="${SECTION}">
          <span style="${LABEL}">Standard categories in the source</span>
          <div id="obs-ts-categories">
            <div style="${NOTE}">Choose a source to see its categories and counts.</div>
          </div>
        </div>
        <div style="${SECTION}">
          <span style="${LABEL}">When a standard of the same name already exists</span>
          <div style="display:flex;flex-direction:column;gap:6px;font-size:13px;">
            <label style="cursor:pointer;"><input type="radio" name="obs-ts-policy" value="overwrite" checked />
              Overwrite existing (references to it keep working)</label>
            <label style="cursor:pointer;"><input type="radio" name="obs-ts-policy" value="keep" />
              Keep existing (skip duplicates)</label>
            <label style="cursor:pointer;"><input type="radio" name="obs-ts-policy" value="rename" />
              Rename duplicates (keep both, e.g. “Concrete (2)”)</label>
          </div>
        </div>
        <div id="obs-ts-report" style="${NOTE}white-space:pre-wrap;"></div>
      </div>

      <div id="obs-ts-pane-export" style="display:none;flex-direction:column;gap:14px;">
        <div style="${SECTION}">
          <span style="${LABEL}">Categories to export from this project</span>
          <div id="obs-ts-export-categories"></div>
          <p style="${NOTE}margin:8px 0 0;">
            The file is versioned and stamped with the app version and source
            project. Categories this project never customised export as
            nothing — there is no custom standard to carry.
          </p>
        </div>
        <div id="obs-ts-export-status" style="${NOTE}"></div>
      </div>

      <div id="obs-ts-pane-templates" style="display:none;flex-direction:column;gap:14px;">
        <div style="${SECTION}">
          <span style="${LABEL}">Save this project as a documentation template</span>
          <p style="${NOTE}margin:0 0 8px;">
            A template seeds a new project's documentation standards.
            Model geometry, elements, linked models, annotations and
            revision history are never carried.
          </p>
          <div style="display:flex;flex-direction:column;gap:6px;font-size:13px;">
            <label><input type="checkbox" id="obs-ts-tpl-views" checked />
              Include levels and views</label>
            <label><input type="checkbox" id="obs-ts-tpl-sheets" checked />
              Include sheets (also carries the views they place)</label>
          </div>
          <div style="margin-top:10px;">
            <button id="obs-ts-tpl-save" style="${BTN}">Save as Documentation Template…</button>
          </div>
          <div id="obs-ts-tpl-status" style="${NOTE}margin-top:8px;"></div>
        </div>
        <div style="${SECTION}">
          <span style="${LABEL}">Templates (pick one on the home screen when creating a project)</span>
          <div id="obs-ts-tpl-list"></div>
        </div>
      </div>
    </div>
    <div style="padding:14px 20px;background:#0f172a;border-top:1px solid #334155;display:flex;justify-content:space-between;align-items:center;gap:12px;">
      <div id="obs-ts-status" style="font-size:13px;color:#94a3b8;">Ready</div>
      <button id="obs-ts-apply" style="${PRIMARY}">Transfer Standards</button>
      <button id="obs-ts-export" style="${PRIMARY}display:none;">Export Standards File</button>
    </div>`;
  overlay.appendChild(card);
  document.body.appendChild(overlay);

  const $ = <T extends HTMLElement>(sel: string) => card.querySelector<T>(sel)!;
  const status = $<HTMLDivElement>("#obs-ts-status");
  const applyBtn = $<HTMLButtonElement>("#obs-ts-apply");
  const exportBtn = $<HTMLButtonElement>("#obs-ts-export");
  applyBtn.disabled = true;
  if (!current) { applyBtn.disabled = true; exportBtn.disabled = true; }

  const showTab = (t: Tab) => {
    for (const pane of ["transfer", "export", "templates"] as Tab[]) {
      $<HTMLDivElement>(`#obs-ts-pane-${pane}`).style.display =
        pane === t ? "flex" : "none";
    }
    applyBtn.style.display = t === "transfer" ? "" : "none";
    exportBtn.style.display = t === "export" ? "" : "none";
    card.querySelectorAll<HTMLButtonElement>(".obs-ts-tab").forEach((b) => {
      b.style.background = b.dataset.tab === t ? "#2563eb" : "#334155";
    });
    if (t === "export") refreshExport();
    if (t === "templates") refreshTemplates();
  };
  card.querySelectorAll<HTMLButtonElement>(".obs-ts-tab").forEach((b) =>
    b.addEventListener("click", () => showTab(b.dataset.tab as Tab)));
  $("#obs-ts-close").addEventListener("click", () => overlay.remove());
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) overlay.remove();
  });

  /* ── Transfer source ─────────────────────────────────────────── */
  let sourceBag: StandardsBag | null = null;
  let sourceLabel = "";
  const sourceStatus = $<HTMLDivElement>("#obs-ts-source-status");
  const setSource = (bag: StandardsBag, label: string) => {
    const validation = validateBag(bag);
    if (!validation.ok) {
      sourceBag = null;
      applyBtn.disabled = true;
      sourceStatus.textContent =
        `Refused: ${label} is invalid — ${validation.issues.join("; ")}. Nothing was changed.`;
      $("#obs-ts-categories").innerHTML =
        `<div style="${NOTE}">No valid source.</div>`;
      return;
    }
    sourceBag = bag;
    sourceLabel = label;
    $("#obs-ts-categories").innerHTML = categoryChecklist(bag, "obs-ts-in");
    const total = summarizeBag(bag).reduce((n, s) => n + s.count, 0);
    sourceStatus.textContent = total
      ? `Source: ${label} — ${total} standard(s) across `
        + `${summarizeBag(bag).filter((s) => s.count).length} categories. Tick what to transfer.`
      : `Source: ${label} — it carries no customised standards, so there is nothing to transfer.`;
    applyBtn.disabled = !current || total === 0;
  };

  $("#obs-ts-pick-file").addEventListener("click", () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      void file.text().then((text) => {
        const parsed = parseStandardsFile(text);
        if (!parsed.ok) {
          sourceBag = null;
          applyBtn.disabled = true;
          sourceStatus.textContent =
            `Refused: ${parsed.error}. Nothing was changed.`;
          return;
        }
        setSource(parsed.file.standards,
          `"${file.name}" (from ${parsed.file.sourceProject || "unknown project"}, ${parsed.file.app || "unknown app"})`);
      }).catch(() => {
        sourceStatus.textContent = "The selected file could not be read. Nothing was changed.";
      });
    };
    input.click();
  });

  const projectSelect = $<HTMLSelectElement>("#obs-ts-source-project");
  void projectStore.listProjectDocs().then((docs) => {
    const others = docs
      .filter((d) => d.id !== current?.id)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    projectSelect.innerHTML = '<option value="">Another saved project…</option>'
      + others.map((d) =>
        `<option value="${esc(d.id)}">${esc(d.name)}</option>`).join("");
    if (!others.length) {
      projectSelect.innerHTML =
        '<option value="">No other saved projects in this app</option>';
      projectSelect.disabled = true;
    }
    projectSelect.addEventListener("change", () => {
      const doc = others.find((d) => d.id === projectSelect.value);
      if (!doc) return;
      setSource(
        extractStandards(snapshotFromProjectDoc(doc as unknown as Record<string, unknown>)),
        `saved project "${doc.name}" (as last saved)`);
    });
  }).catch(() => {
    projectSelect.innerHTML =
      '<option value="">Saved projects could not be listed</option>';
    projectSelect.disabled = true;
  });

  applyBtn.addEventListener("click", () => {
    if (!sourceBag || !current) return;
    const selected = checkedCategories(card, "obs-ts-in");
    if (!selected.length) {
      uiAlert("Tick at least one standard category to transfer.");
      return;
    }
    const policy = (card.querySelector<HTMLInputElement>(
      'input[name="obs-ts-policy"]:checked')?.value ?? "overwrite") as ConflictPolicy;
    try {
      const { merged, issues } = transferIntoCurrentProject(
        sourceBag, selected, policy);
      const lines = [
        `Transferred from ${sourceLabel} (${policy}):`,
        ...formatTransferReport(merged.report),
      ];
      if (issues.length) {
        lines.push("Issues:", ...issues.map((i) => `  ${i}`));
      }
      $<HTMLDivElement>("#obs-ts-report").textContent = lines.join("\n");
      const t = merged.report.totals;
      status.textContent =
        `Done: ${t.added} added, ${t.updated} updated, ${t.skipped} skipped`
        + (issues.length ? ` — with ${issues.length} issue(s), see report` : "")
        + ". Project marked unsaved; autosave will store it.";
    } catch (err) {
      // Validation refused the whole transfer; nothing was applied.
      $<HTMLDivElement>("#obs-ts-report").textContent =
        `Transfer refused: ${err instanceof Error ? err.message : String(err)}. Nothing was changed.`;
      status.textContent = "Transfer refused — nothing changed.";
    }
  });

  /* ── Export ──────────────────────────────────────────────────── */
  let exportBag: StandardsBag = {};
  function refreshExport(): void {
    exportBag = current ? extractStandards(currentStandardsSnapshot()) : {};
    $("#obs-ts-export-categories").innerHTML =
      categoryChecklist(exportBag, "obs-ts-out");
  }
  exportBtn.addEventListener("click", () => {
    if (!current) return;
    const selected = checkedCategories(card, "obs-ts-out");
    if (!selected.length) {
      uiAlert("Tick at least one standard category to export.");
      return;
    }
    try {
      const bag = extractStandards(currentStandardsSnapshot(), selected);
      const file = buildStandardsFile(bag, current.name, APP_VERSION);
      const safe = current.name.replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "")
        || "project";
      const blob = new Blob([JSON.stringify(file, null, 2)],
        { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${safe}-standards.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 8000);
      const total = summarizeBag(bag).reduce((n, s) => n + s.count, 0);
      $<HTMLDivElement>("#obs-ts-export-status").textContent =
        `Exported ${total} standard(s) in ${selected.length} categories to ${safe}-standards.json.`;
    } catch (err) {
      $<HTMLDivElement>("#obs-ts-export-status").textContent =
        `Export failed: ${err instanceof Error ? err.message : String(err)}`;
    }
  });

  /* ── Templates ───────────────────────────────────────────────── */
  function refreshTemplates(): void {
    const { templates, issues } = listDocumentationTemplates();
    $("#obs-ts-tpl-list").innerHTML =
      templates.map((t) => `
        <div style="display:flex;gap:8px;align-items:flex-start;padding:8px 0;border-bottom:1px solid #334155;">
          <div style="flex:1;">
            <div style="font-size:13px;"><strong>${esc(t.name)}</strong>
              ${t.builtIn ? '<span style="color:#94a3b8;">(built-in)</span>' : ""}</div>
            <div style="${NOTE}">${esc(t.description || templateSummaryLine(t))}</div>
            <div style="${NOTE}">${esc(templateSummaryLine(t))}</div>
          </div>
          ${t.builtIn ? "" : `<button class="obs-ts-tpl-delete" data-id="${esc(t.id)}" style="${BTN}">Delete</button>`}
        </div>`).join("")
      + (issues.length
        ? `<div style="${NOTE}color:#fbbf24;margin-top:8px;">${issues.map(esc).join("<br>")}</div>`
        : "");
    card.querySelectorAll<HTMLButtonElement>(".obs-ts-tpl-delete")
      .forEach((b) => b.addEventListener("click", async () => {
        const id = b.dataset.id ?? "";
        const tpl = listDocumentationTemplates().templates.find((t) => t.id === id);
        if (!tpl) return;
        if (!(await confirmDialog(
          "Delete documentation template",
          `Delete the template "${tpl.name}"? Projects already created from it are unaffected.`,
        ))) return;
        const ok = deleteDocumentationTemplate(id);
        $<HTMLDivElement>("#obs-ts-tpl-status").textContent = ok
          ? `Deleted template "${tpl.name}".`
          : `Could not delete "${tpl.name}" — storage refused the write.`;
        refreshTemplates();
      }));
  }

  $("#obs-ts-tpl-save").addEventListener("click", async () => {
    if (!current) {
      uiAlert("No project is open — open the project to save as a template first.");
      return;
    }
    const name = await promptLine(
      "Save as Documentation Template", "Template name:", `${current.name} documentation`);
    if (!name?.trim()) return;
    const includeSheets = $<HTMLInputElement>("#obs-ts-tpl-sheets").checked;
    const includeViews = $<HTMLInputElement>("#obs-ts-tpl-views").checked;
    const template: DocumentationTemplate = buildTemplateFromSnapshot(
      currentStandardsSnapshot(getLevels()),
      {
        id: `tpl-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
        name: name.trim(),
        includeLevelsViews: includeViews,
        includeSheets,
      },
    );
    const result = saveDocumentationTemplate(template);
    $<HTMLDivElement>("#obs-ts-tpl-status").textContent = result.ok
      ? `${result.replaced ? "Updated" : "Saved"} template "${template.name}". `
        + `${templateSummaryLine(template)} Pick it on the home screen when creating a project.`
      : `Template not saved: ${result.error}`;
    if (result.ok) refreshTemplates();
  });

  showTab(tab);
}

registerCommand({
  id: "manage.transfer_standards",
  label: "Manage: Transfer Project Standards",
  category: "Manage",
  hint: "Copy object styles, types, templates, filters, materials, print sets and other standards from a file or another saved project, selectively",
  run: () => openTransferStandardsPanel("transfer"),
});
registerCommand({
  id: "manage.documentation_templates",
  label: "Manage: Documentation Templates",
  category: "Manage",
  hint: "Save this project's documentation standards as a template for new projects; list and delete templates",
  run: () => openTransferStandardsPanel("templates"),
});
