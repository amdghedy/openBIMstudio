/**
 * MEP — panel feeder cascade and demand roll-up.
 *
 * The distribution engine (modules/mep/distribution.ts) could roll demand up a
 * panel hierarchy, size feeder conductors and flag a bad tree — but nothing in
 * the app could record the hierarchy, so the engine was unreachable: panels
 * and loads could be created in the MEP lifecycle panel, while the upstream /
 * downstream relationship between them had nowhere to live.
 *
 * This panel is that missing half. It shows the cascade the model carries,
 * adds and removes feeder links through the lifecycle (which persists them in
 * the project snapshot), and surfaces the engine's diagnostics — cycles, two
 * parents feeding one board, unknown panels, feeder breakers too small for the
 * rolled-up current — instead of storing a broken tree quietly.
 */
import { ctx } from "../core/context";
import { registerCommand } from "./command-palette";
import { notify, uiAlert } from "../core/notify";

const PANEL_ID = "obs-mep-distribution-panel";
const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as Record<string, string>)[c]);
const fmtVA = (v: number) => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(2)} kVA` : `${Math.round(v)} VA`);
const fmtA = (v: number) => `${v.toFixed(1)} A`;

type Any = Record<string, any>;

function lifecycle(): Any | null {
  const lc = (ctx.features as Any)?.mep?.lifecycle ?? null;
  return lc && typeof lc.getDistribution === "function" ? lc : null;
}

export function openMepDistributionPanel(): void {
  document.getElementById(PANEL_ID)?.remove();
  const lc = lifecycle();
  if (!lc) {
    uiAlert("The MEP lifecycle service is not available yet — open a project first.");
    return;
  }

  const overlay = document.createElement("div");
  overlay.id = PANEL_ID;
  overlay.style.cssText =
    "position:fixed;inset:0;z-index:10040;background:#080c14cc;display:flex;align-items:center;justify-content:center;padding:18px;font:13px/1.5 system-ui;color:#e5e7eb";
  document.body.appendChild(overlay);
  const card = document.createElement("section");
  card.style.cssText =
    "width:min(1000px,96vw);max-height:88vh;overflow:auto;background:#111827;border:1px solid #374151;border-radius:12px;padding:18px";
  overlay.appendChild(card);
  const close = () => overlay.remove();
  overlay.addEventListener("mousedown", (e) => { if (e.target === overlay) close(); });

  const inputStyle =
    "padding:4px 6px;background:#0b1220;color:#e5e7eb;border:1px solid #374151;border-radius:5px;font:12px ui-monospace,monospace";

  function render(): void {
    const snap = lc!.snapshot();
    const dist = lc!.getDistribution();
    const links: Any[] = lc!.getPanelLinks();
    const panels: Any[] = snap.panels ?? [];
    const byId = new Map(panels.map((p) => [p.id, p]));
    const rollupById = new Map<string, Any>((dist.rollups ?? []).map((r: Any) => [r.panelId, r]));
    const order = [...(dist.rollups ?? [])].sort((a: Any, b: Any) => a.depth - b.depth || String(a.panelId).localeCompare(String(b.panelId)));
    const errors = (dist.diagnostics ?? []).filter((d: Any) => d.severity === "error");
    const warns = (dist.diagnostics ?? []).filter((d: Any) => d.severity !== "error");

    if (!panels.length) {
      card.innerHTML = `
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px">
          <div style="font-weight:700;font-size:15px;flex:1">Panel feeder cascade</div>
          <button id="obs-dist-close" style="padding:4px 10px;background:transparent;color:#94a3b8;border:1px solid #374151;border-radius:5px;cursor:pointer">Close</button>
        </div>
        <div style="color:#94a3b8;font-size:12.5px;line-height:1.6">
          No electrical panels in this project yet. Create panels and loads in the MEP lifecycle panel first,
          then come back to link them into a distribution cascade.
        </div>`;
      card.querySelector("#obs-dist-close")?.addEventListener("click", close);
      return;
    }

    const options = panels.map((p) => `<option value="${esc(p.id)}">${esc(p.name ?? p.id)}</option>`).join("");
    const rows = order.map((r: Any) => {
      const p = byId.get(r.panelId) as Any;
      const pad = 8 + r.depth * 16;
      const feeder = r.feedBreakerA == null ? "—" : fmtA(Number(r.feedBreakerA));
      const bad = r.upstreamPanelId && r.feedBreakerA != null && r.totalDemandCurrentA > Number(r.feedBreakerA);
      return `<tr style="border-top:1px solid #1f2937">
        <td style="padding:5px 6px"><span style="padding-left:${pad}px">${r.depth ? "↳ " : ""}<strong>${esc(p?.name ?? r.panelId)}</strong></span></td>
        <td style="padding:5px 6px;text-align:right">${fmtVA(r.ownDemandVA)}</td>
        <td style="padding:5px 6px;text-align:right">${fmtVA(r.downstreamDemandVA)}</td>
        <td style="padding:5px 6px;text-align:right;color:#7dd3fc">${fmtVA(r.totalDemandVA)}</td>
        <td style="padding:5px 6px;text-align:right">${fmtA(r.totalDemandCurrentA)}</td>
        <td style="padding:5px 6px;text-align:right;color:${bad ? "#f87171" : "#cbd5e1"}">${feeder}${bad ? " ⚠" : ""}</td>
        <td style="padding:5px 6px;color:#94a3b8">${esc(r.upstreamPanelId ?? "source")}</td>
      </tr>`;
    }).join("");

    const linkRows = links.length
      ? links.map((l, i) => `<div style="display:flex;gap:8px;align-items:center;padding:3px 0;font:11.5px ui-monospace,monospace;color:#cbd5e1">
          <span style="flex:1">${esc(byId.get(l.downstreamPanelId)?.name ?? l.downstreamPanelId)} ← fed from ${esc(byId.get(l.upstreamPanelId)?.name ?? l.upstreamPanelId)}
          ${l.feedBreakerA != null ? ` · ${fmtA(Number(l.feedBreakerA))} feeder` : ""}${l.cableLengthM != null ? ` · ${l.cableLengthM} m` : ""}${l.cableMm2 != null ? ` · ${l.cableMm2} mm²` : ""}</span>
          <button data-dist-rm="${i}" style="padding:1px 8px;background:transparent;color:#f87171;border:1px solid #7f1d1d;border-radius:4px;cursor:pointer">Remove</button>
        </div>`).join("")
      : `<div style="color:#6b7280;font-size:11.5px">No feeder links yet — every panel is its own source.</div>`;

    card.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:4px">
        <div style="font-weight:700;font-size:15px;flex:1">Panel feeder cascade</div>
        <button id="obs-dist-close" style="padding:4px 10px;background:transparent;color:#94a3b8;border:1px solid #374151;border-radius:5px;cursor:pointer">Close</button>
      </div>
      <div style="color:#94a3b8;font-size:11.5px;margin-bottom:12px" data-dist-summary="${dist.treeOk ? "ok" : "broken"}">
        ${panels.length} panel(s) · ${links.length} feeder link(s) ·
        ${dist.treeOk ? "hierarchy is a tree" : "hierarchy is NOT a tree — see diagnostics"} ·
        ${(dist.leafPanelIds ?? []).length} leaf panel(s)
      </div>
      <table style="width:100%;border-collapse:collapse;font:11.5px ui-monospace,monospace">
        <thead><tr style="color:#94a3b8;text-align:left">
          <th style="padding:4px 6px;font-weight:600">Panel</th>
          <th style="padding:4px 6px;font-weight:600;text-align:right">Own</th>
          <th style="padding:4px 6px;font-weight:600;text-align:right">Downstream</th>
          <th style="padding:4px 6px;font-weight:600;text-align:right">Total</th>
          <th style="padding:4px 6px;font-weight:600;text-align:right">Current</th>
          <th style="padding:4px 6px;font-weight:600;text-align:right">Feeder</th>
          <th style="padding:4px 6px;font-weight:600">Fed from</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>

      <div style="margin-top:14px;padding:10px;background:#0b1220;border:1px solid #1f2937;border-radius:8px">
        <div style="font-weight:600;font-size:12px;margin-bottom:6px">Feed a panel from another</div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end">
          <label style="display:flex;flex-direction:column;gap:2px;color:#94a3b8;font-size:11px">Downstream
            <select id="obs-dist-down" style="${inputStyle}">${options}</select></label>
          <label style="display:flex;flex-direction:column;gap:2px;color:#94a3b8;font-size:11px">Fed from
            <select id="obs-dist-up" style="${inputStyle}">${options}</select></label>
          <label style="display:flex;flex-direction:column;gap:2px;color:#94a3b8;font-size:11px">Feeder breaker (A)
            <input id="obs-dist-breaker" type="number" min="0" step="1" value="40" style="${inputStyle};width:90px"/></label>
          <label style="display:flex;flex-direction:column;gap:2px;color:#94a3b8;font-size:11px">Cable (m)
            <input id="obs-dist-len" type="number" min="0" step="1" value="" placeholder="—" style="${inputStyle};width:80px"/></label>
          <label style="display:flex;flex-direction:column;gap:2px;color:#94a3b8;font-size:11px">Cable (mm²)
            <input id="obs-dist-mm2" type="number" min="0" step="0.5" value="" placeholder="—" style="${inputStyle};width:80px"/></label>
          <button id="obs-dist-add" style="padding:6px 14px;background:#1d4ed8;color:#fff;border:0;border-radius:6px;cursor:pointer;font-weight:600">Add feeder</button>
        </div>
        <div style="margin-top:10px">${linkRows}</div>
      </div>

      ${(dist.diagnostics ?? []).length ? `<div style="margin-top:12px;font-size:11.5px">
        <div style="font-weight:600;margin-bottom:4px">Diagnostics (${errors.length} error(s), ${warns.length} other)</div>
        ${(dist.diagnostics ?? []).map((d: Any) => `<div style="color:${d.severity === "error" ? "#f87171" : d.severity === "warning" ? "#fbbf24" : "#94a3b8"}">
          · ${esc(d.message)}${d.panelId ? ` <span style="color:#6b7280">(${esc(d.panelId)})</span>` : ""}</div>`).join("")}
      </div>` : ""}
      <div style="margin-top:12px;font-size:11px;color:#6b7280;line-height:1.55">
        Demand rolls up from each panel's own schedule; a feeder's diversity factor scales what the upstream bus carries.
        Feeder conductors are sized from the rolled-up current and the cable length you enter, and a feeder breaker smaller
        than that current is flagged. Nothing here claims code compliance.
      </div>`;

    card.querySelector("#obs-dist-close")?.addEventListener("click", close);
    card.querySelector("#obs-dist-add")?.addEventListener("click", () => {
      const down = String((card.querySelector("#obs-dist-down") as HTMLSelectElement)?.value ?? "");
      const up = String((card.querySelector("#obs-dist-up") as HTMLSelectElement)?.value ?? "");
      if (!down || !up) { notify("warn", "Pick both panels"); return; }
      if (down === up) { notify("warn", "A panel cannot be fed from itself"); return; }
      const breakerRaw = String((card.querySelector("#obs-dist-breaker") as HTMLInputElement)?.value ?? "").trim();
      const lenRaw = String((card.querySelector("#obs-dist-len") as HTMLInputElement)?.value ?? "").trim();
      const mm2Raw = String((card.querySelector("#obs-dist-mm2") as HTMLInputElement)?.value ?? "").trim();
      const link: Any = { downstreamPanelId: down, upstreamPanelId: up };
      if (breakerRaw) link.feedBreakerA = Number(breakerRaw);
      if (lenRaw) link.cableLengthM = Number(lenRaw);
      if (mm2Raw) link.cableMm2 = Number(mm2Raw);
      const next = [...lc!.getPanelLinks().filter((l: Any) => l.downstreamPanelId !== down), link];
      const diags = lc!.setPanelLinks(next) as Any[];
      const errs = diags.filter((d) => d.severity === "error");
      if (errs.length) notify("warn", `Feeder stored with ${errs.length} diagnostic(s) — ${errs[0].message}`);
      else notify("success", `Feeder added: ${byId.get(down)?.name ?? down} fed from ${byId.get(up)?.name ?? up}`);
      render();
    });
    for (const btn of Array.from(card.querySelectorAll("[data-dist-rm]"))) {
      btn.addEventListener("click", () => {
        const i = Number((btn as HTMLElement).dataset.distRm ?? -1);
        const next = lc!.getPanelLinks().filter((_: Any, idx: number) => idx !== i);
        lc!.setPanelLinks(next);
        notify("success", "Feeder removed");
        render();
      });
    }
  }

  render();
}

try {
  (ctx.features as Any).mepDistributionPanel = { open: openMepDistributionPanel };
} catch {
  /* ctx not ready */
}

try {
  registerCommand({
    id: "mep.panelCascade",
    label: "MEP — Panel feeder cascade & demand roll-up",
    category: "MEP",
    hint: "Links electrical panels into an upstream/downstream hierarchy and shows each panel's rolled-up demand, feeder current and hierarchy diagnostics",
    run: () => openMepDistributionPanel(),
  });
} catch {
  /* command palette deferred */
}
