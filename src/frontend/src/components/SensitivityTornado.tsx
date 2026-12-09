import type { CausalModel } from "../../../engine/schema.ts";
import type { SensitivityResult } from "../../../engine/simulator.ts";

interface Props {
  model: CausalModel;
  sensitivity: SensitivityResult;
  mode: "auto" | "final" | "peak";
  onChangeMode: (m: "auto" | "final" | "peak") => void;
}

export function SensitivityTornado({ model, sensitivity, mode, onChangeMode }: Props) {
  const stock = model.stocks.find((s) => s.id === sensitivity.stockId) ?? model.stocks[0];
  const maxSwing = Math.max(1e-6, ...sensitivity.bars.map((b) => b.swing));

  return (
    <div>
      <div className="panel-header" style={{ marginBottom: 10 }}>
        <p className="critic-body" style={{ margin: 0, fontSize: "0.8rem" }}>
          Impact of ±15% lever shift on <strong>{stock.label}</strong> ({sensitivity.metricMode}{" "}
          value)
        </p>
        <div role="group" aria-label="Sensitivity metric mode" style={{ display: "flex", gap: 4 }}>
          {(["final", "peak"] as const).map((m) => (
            <button
              key={m}
              type="button"
              className={`preset-chip ${sensitivity.metricMode === m ? "preset-chip--active" : ""}`}
              style={{ minHeight: 26, padding: "2px 9px", fontSize: "0.76rem" }}
              aria-pressed={sensitivity.metricMode === m}
              onClick={() => onChangeMode(mode === m ? "auto" : m)}
            >
              {m === "final" ? "Final" : "Peak"}
            </button>
          ))}
        </div>
      </div>

      <div className="tornado-list">
        {sensitivity.bars.map((bar) => {
          const widthPct = Math.max(4, Math.min(100, (bar.swing / maxSwing) * 100));
          const isPositive = bar.signedEffect >= 0;
          return (
            <div key={bar.paramId} className="tornado-row">
              <div className="tornado-head">
                <strong>{bar.label}</strong>
                <span className={`mono-num ${isPositive ? "delta-pos" : "delta-neg"}`}>
                  {isPositive ? "+" : ""}
                  {bar.signedEffect.toFixed(1)} {stock.unit}
                </span>
              </div>
              <div className="tornado-track" aria-hidden="true">
                <div
                  className={`tornado-fill ${isPositive ? "tornado-fill--pos" : "tornado-fill--neg"}`}
                  style={{ width: `${widthPct}%` }}
                />
              </div>
              <div className="lever-meta">
                <span>
                  Low ({bar.lowValue.toFixed(2)}): {bar.lowOutcome.toFixed(1)} {stock.unit}
                </span>
                <span>
                  High ({bar.highValue.toFixed(2)}): {bar.highOutcome.toFixed(1)} {stock.unit}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
