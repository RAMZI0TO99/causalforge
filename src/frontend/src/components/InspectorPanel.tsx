import { useState } from "react";
import { Check, Download, Pencil, RotateCcw, ShieldCheck, X } from "lucide-react";
import type { CausalModel, PipelineTelemetry } from "../../../engine/schema.ts";
import { verifyModel } from "../../../engine/verifier.ts";

interface Props {
  model: CausalModel;
  telemetry: PipelineTelemetry;
  manualEditCount?: number;
  onResetManualEdits?: () => void;
  onUpdateStockEquation?: (stockId: string, newEquation: string) => void;
}

export function InspectorPanel({
  model,
  telemetry,
  manualEditCount = 0,
  onResetManualEdits,
  onUpdateStockEquation,
}: Props) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftEq, setDraftEq] = useState<string>("");
  const [compileErr, setCompileErr] = useState<string | null>(null);

  const handleExport = () => {
    const blob = new Blob([JSON.stringify({ model, telemetry }, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${model.id}-causalforge.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const startEdit = (stockId: string, currentEq: string) => {
    setEditingId(stockId);
    setDraftEq(currentEq);
    setCompileErr(null);
  };

  const submitEdit = (stockId: string) => {
    const candidate: CausalModel = {
      ...model,
      stocks: model.stocks.map((s) => (s.id === stockId ? { ...s, equation: draftEq.trim() } : s)),
    };
    const check = verifyModel(candidate, { postPatch: true });
    if (!check.ok) {
      setCompileErr(check.errors.join("; "));
      return;
    }
    setCompileErr(null);
    setEditingId(null);
    onUpdateStockEquation?.(stockId, draftEq.trim());
  };

  const triggerSecurityDemo = () => {
    const primary = model.stocks.find((s) => s.id === model.primary_stock_id) ?? model.stocks[0];
    const malicious = `eval(1) + ${primary.id}`;
    setEditingId(primary.id);
    setDraftEq(malicious);
    const candidate: CausalModel = {
      ...model,
      stocks: model.stocks.map((s) => (s.id === primary.id ? { ...s, equation: malicious } : s)),
    };
    const check = verifyModel(candidate, { postPatch: true });
    if (!check.ok) {
      setCompileErr(check.errors.join("; "));
    }
  };

  return (
    <div>
      <div className="inspector-section">
        <div className="panel-header" style={{ marginBottom: 8 }}>
          <h3 className="inspector-heading" style={{ margin: 0 }}>
            Model equations (verified AST, zero eval)
          </h3>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {manualEditCount > 0 && onResetManualEdits && (
              <button
                type="button"
                className="btn-secondary"
                style={{ minHeight: 28, padding: "2px 9px", fontSize: "0.76rem" }}
                onClick={() => {
                  setEditingId(null);
                  setCompileErr(null);
                  onResetManualEdits();
                }}
              >
                <RotateCcw size={12} aria-hidden="true" />
                Reset edits ({manualEditCount})
              </button>
            )}
            <button
              type="button"
              className="btn-secondary"
              style={{ minHeight: 28, padding: "2px 9px", fontSize: "0.76rem" }}
              onClick={triggerSecurityDemo}
            >
              <ShieldCheck size={13} aria-hidden="true" />
              Test eval() block
            </button>
            <button
              type="button"
              className="btn-secondary"
              style={{ minHeight: 28, padding: "2px 9px", fontSize: "0.76rem" }}
              onClick={handleExport}
            >
              <Download size={13} aria-hidden="true" />
              Export JSON
            </button>
          </div>
        </div>

        {model.stocks.map((s) => {
          const isEditing = editingId === s.id;
          return (
            <div key={s.id} style={{ marginBottom: 10 }}>
              <div className="lever-meta" style={{ alignItems: "center" }}>
                <strong>{s.label}</strong>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                  <span className="mono-num">
                    init {s.initial} [{s.min}..{s.max}] {s.unit}
                  </span>
                  {onUpdateStockEquation && !isEditing && (
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ minHeight: 24, padding: "2px 8px", fontSize: "0.74rem" }}
                      onClick={() => startEdit(s.id, s.equation)}
                    >
                      <Pencil size={11} aria-hidden="true" />
                      Edit
                    </button>
                  )}
                </span>
              </div>

              {isEditing ? (
                <div style={{ marginTop: 6, display: "flex", flexDirection: "column", gap: 6 }}>
                  <label htmlFor={`eq-edit-${s.id}`} className="sr-only">
                    Edit rate equation for {s.label}
                  </label>
                  <input
                    id={`eq-edit-${s.id}`}
                    type="text"
                    className="composer-input mono-num"
                    style={{ minHeight: 34, padding: "5px 8px", fontSize: "0.8rem" }}
                    value={draftEq}
                    onChange={(e) => setDraftEq(e.target.value)}
                  />
                  {compileErr && (
                    <div
                      role="alert"
                      style={{ fontSize: "0.78rem", color: "var(--accent-crimson)" }}
                    >
                      AST Verifier rejected: {compileErr}
                    </div>
                  )}
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      className="btn-patch btn-patch--applied"
                      onClick={() => submitEdit(s.id)}
                    >
                      <Check size={12} aria-hidden="true" />
                      Compile &amp; simulate
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => {
                        setEditingId(null);
                        setCompileErr(null);
                      }}
                    >
                      <X size={12} aria-hidden="true" />
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <code className="eq-code">
                  d({s.id})/dt = {s.equation}
                </code>
              )}
            </div>
          );
        })}

        {model.auxiliaries.length > 0 && (
          <>
            <h3 className="inspector-heading" style={{ marginTop: 12 }}>
              Derived intermediate rates (acyclic)
            </h3>
            {model.auxiliaries.map((a) => (
              <div key={a.id} style={{ marginBottom: 6 }}>
                <code className="eq-code">
                  {a.id} = {a.equation}
                </code>
              </div>
            ))}
          </>
        )}
      </div>

      <div className="inspector-section">
        <h3 className="inspector-heading">Assumptions</h3>
        <ul className="inspector-list">
          {model.assumptions.map((a, i) => (
            <li key={i}>{a}</li>
          ))}
        </ul>
      </div>

      <div className="inspector-section">
        <h3 className="inspector-heading">Honest limitations &amp; failure boundaries</h3>
        <ul className="inspector-list">
          {model.known_limitations.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      </div>

      <div className="inspector-section">
        <h3 className="inspector-heading">AI compiler &amp; audit trace</h3>
        <ul className="inspector-list mono-num">
          <li>Source: {telemetry.source}</li>
          <li>Architect model: {telemetry.architectModel}</li>
          {telemetry.criticModel && <li>Red-Team Critic: {telemetry.criticModel}</li>}
          <li>AST self-repair retries: {telemetry.repairAttempts}</li>
          {telemetry.criticRepairAttempts !== undefined && telemetry.criticRepairAttempts > 0 && (
            <li>Critic patch self-repair retries: {telemetry.criticRepairAttempts}</li>
          )}
          <li>Compile latency: {telemetry.latencyMs} ms</li>
          <li>
            Solver: RK4 (horizon {model.horizon} {model.time_unit}, dt={model.dt})
          </li>
        </ul>
        {telemetry.repairDiagnostics && telemetry.repairDiagnostics.length > 0 && (
          <div className="repair-trace" style={{ marginTop: 8 }}>
            <strong>Compiler errors caught &amp; auto-fixed on attempt 1:</strong>
            <ul className="inspector-list" style={{ marginTop: 4 }}>
              {telemetry.repairDiagnostics.map((d, i) => (
                <li key={i}>{d}</li>
              ))}
            </ul>
          </div>
        )}
        {telemetry.warnings.length > 0 && (
          <div className="repair-trace" style={{ marginTop: 8 }}>
            <strong>Verifier diagnostics:</strong>
            <ul className="inspector-list" style={{ marginTop: 4 }}>
              {telemetry.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
