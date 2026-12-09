import { Download } from "lucide-react";
import type { CausalModel, PipelineTelemetry } from "../../../engine/schema.ts";

interface Props {
  model: CausalModel;
  telemetry: PipelineTelemetry;
}

export function InspectorPanel({ model, telemetry }: Props) {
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

  return (
    <div>
      <div className="inspector-section">
        <div className="panel-header" style={{ marginBottom: 8 }}>
          <h3 className="inspector-heading" style={{ margin: 0 }}>
            Verified ODE equations (AST compiled, zero eval)
          </h3>
          <button type="button" className="btn-secondary" onClick={handleExport}>
            <Download size={13} aria-hidden="true" />
            Export JSON
          </button>
        </div>

        {model.stocks.map((s) => (
          <div key={s.id} style={{ marginBottom: 8 }}>
            <div className="lever-meta">
              <strong>{s.label}</strong>
              <span className="mono-num">
                init {s.initial} [{s.min}..{s.max}] {s.unit}
              </span>
            </div>
            <code className="eq-code">
              d({s.id})/dt = {s.equation}
            </code>
          </div>
        ))}

        {model.auxiliaries.length > 0 && (
          <>
            <h3 className="inspector-heading" style={{ marginTop: 12 }}>
              Derived auxiliaries (acyclic DAG)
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
        <h3 className="inspector-heading">Explicit assumptions</h3>
        <ul className="inspector-list">
          {model.assumptions.map((a, i) => (
            <li key={i}>{a}</li>
          ))}
        </ul>
      </div>

      <div className="inspector-section">
        <h3 className="inspector-heading">Known limitations & failure boundaries</h3>
        <ul className="inspector-list">
          {model.known_limitations.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      </div>

      <div className="inspector-section">
        <h3 className="inspector-heading">AI pipeline telemetry</h3>
        <ul className="inspector-list mono-num">
          <li>Source: {telemetry.source}</li>
          <li>Architect model: {telemetry.architectModel}</li>
          {telemetry.criticModel && <li>Red-Team Critic: {telemetry.criticModel}</li>}
          <li>AST self-repair retries: {telemetry.repairAttempts}</li>
          <li>Compile latency: {telemetry.latencyMs} ms</li>
          <li>
            Integrator: RK4 (horizon {model.horizon} {model.time_unit}, dt={model.dt})
          </li>
        </ul>
      </div>
    </div>
  );
}
