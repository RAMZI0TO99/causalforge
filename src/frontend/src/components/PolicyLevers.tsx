import { ArrowDownRight, ArrowUpRight, RotateCcw, Sliders, Zap } from "lucide-react";
import type { Parameter } from "../../../engine/schema.ts";

interface Props {
  parameters: Parameter[];
  baseParamIds: Set<string>;
  overrides: Record<string, number>;
  selectedStockLabel: string;
  lastOptSummary: string | null;
  onOptimize: (goal: "maximize" | "minimize") => void;
  onChangeLever: (id: string, value: number) => void;
  onResetLevers: () => void;
}

export function PolicyLevers({
  parameters,
  baseParamIds,
  overrides,
  selectedStockLabel,
  lastOptSummary,
  onOptimize,
  onChangeLever,
  onResetLevers,
}: Props) {
  const changedCount = parameters.filter(
    (p) => overrides[p.id] !== undefined && Math.abs(overrides[p.id] - p.value) > p.step * 0.25
  ).length;

  return (
    <section className="panel" aria-labelledby="levers-heading">
      <div className="panel-header">
        <h2 id="levers-heading" className="panel-title">
          <Sliders size={17} aria-hidden="true" />
          Policy levers
        </h2>
        <button
          type="button"
          className="btn-secondary"
          disabled={changedCount === 0}
          onClick={onResetLevers}
        >
          <RotateCcw size={13} aria-hidden="true" />
          Reset levers
        </button>
      </div>

      {/* Deterministic <25ms Policy Goal-Seek Optimizer (zero LLM tokens) */}
      <div className="optimizer-bar">
        <div className="optimizer-head">
          <span className="optimizer-label">
            <Zap size={13} aria-hidden="true" />
            Auto-optimize <strong>{selectedStockLabel}</strong>
          </span>
          <div style={{ display: "flex", gap: 6 }}>
            <button
              type="button"
              className="btn-opt"
              title="Run instant local search (~15ms, 130+ RK4 rollouts) to find lever settings that maximize this metric"
              onClick={() => onOptimize("maximize")}
            >
              <ArrowUpRight size={13} aria-hidden="true" />
              Maximize
            </button>
            <button
              type="button"
              className="btn-opt"
              title="Run instant local search (~15ms, 130+ RK4 rollouts) to find lever settings that minimize this metric"
              onClick={() => onOptimize("minimize")}
            >
              <ArrowDownRight size={13} aria-hidden="true" />
              Minimize
            </button>
          </div>
        </div>
        {lastOptSummary && (
          <div className="optimizer-result mono-num" role="status" aria-live="polite">
            {lastOptSummary}
          </div>
        )}
      </div>

      <div className="lever-list">
        {parameters.map((p) => {
          const val = overrides[p.id] !== undefined ? overrides[p.id] : p.value;
          const delta = val - p.value;
          const isModified = Math.abs(delta) > p.step * 0.25;
          const fromPatch = !baseParamIds.has(p.id);
          const inputId = `lever-${p.id}`;

          return (
            <div key={p.id} className="lever-item">
              <div className="lever-top">
                <label htmlFor={inputId} className="lever-name">
                  <span>{p.label}</span>
                  {fromPatch && <span className="lever-tag-new">Added by Critic</span>}
                </label>
                <span className="lever-val">
                  {Number(val.toFixed(3))} {p.unit}
                  {isModified && (
                    <span className={delta >= 0 ? "delta-pos" : "delta-neg"}>
                      {" "}
                      ({delta >= 0 ? "+" : ""}
                      {Number(delta.toFixed(3))})
                    </span>
                  )}
                </span>
              </div>

              <input
                id={inputId}
                type="range"
                className="lever-slider"
                min={p.min}
                max={p.max}
                step={p.step}
                value={val}
                aria-describedby={`${inputId}-desc`}
                onChange={(e) => onChangeLever(p.id, Number(e.target.value))}
              />

              <div id={`${inputId}-desc`} className="lever-meta">
                <span>{p.description}</span>
                <span
                  className="mono-num"
                  style={{ whiteSpace: "nowrap" }}
                  title="Input uncertainty range used for the 80% Monte Carlo confidence band"
                >
                  ±{Math.round(p.uncertainty_pct * 100)}% range
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
