import { RotateCcw, Sliders } from "lucide-react";
import type { Parameter } from "../../../engine/schema.ts";

interface Props {
  parameters: Parameter[];
  baseParamIds: Set<string>;
  overrides: Record<string, number>;
  onChangeLever: (id: string, value: number) => void;
  onResetLevers: () => void;
}

export function PolicyLevers({
  parameters,
  baseParamIds,
  overrides,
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
                  {fromPatch && <span className="lever-tag-new">Critic patch</span>}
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
                <span className="mono-num">
                  ±{Math.round(p.uncertainty_pct * 100)}%
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
