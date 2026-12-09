import { useState } from "react";
import { Activity } from "lucide-react";
import type { CausalModel } from "../../../engine/schema.ts";
import type {
  DeterministicResult,
  DivergenceInsight,
  MonteCarloResult,
} from "../../../engine/simulator.ts";

interface Props {
  model: CausalModel;
  selectedStockId: string;
  onSelectStock: (id: string) => void;
  baseline: DeterministicResult;
  intervention: DeterministicResult;
  unpatchedBaseline?: DeterministicResult | null;
  monteCarlo: MonteCarloResult;
  divergence: DivergenceInsight;
  hasLeversChanged: boolean;
  activePatchCount: number;
}

function fmt(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 10000) return `${(n / 1000).toFixed(1)}k`;
  if (abs >= 100) return n.toFixed(0);
  if (abs >= 10) return n.toFixed(1);
  return n.toFixed(2);
}

export function TrajectoryChart({
  model,
  selectedStockId,
  onSelectStock,
  baseline,
  intervention,
  unpatchedBaseline,
  monteCarlo,
  divergence,
  hasLeversChanged,
  activePatchCount,
}: Props) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const stock = model.stocks.find((s) => s.id === selectedStockId) ?? model.stocks[0];
  const times = intervention.times;
  const baseVals = baseline.series[stock.id] ?? [];
  const intVals = intervention.series[stock.id] ?? [];
  const unpatchedVals = unpatchedBaseline?.series[stock.id] ?? null;
  const env = monteCarlo.envelopes[stock.id];

  // Compute y-domain cleanly across curves + P10/P90 envelope
  let yMin = Infinity;
  let yMax = -Infinity;
  const scan = (arr?: number[] | null) => {
    if (!arr) return;
    for (const v of arr) {
      if (v < yMin) yMin = v;
      if (v > yMax) yMax = v;
    }
  };
  scan(baseVals);
  scan(intVals);
  scan(unpatchedVals);
  scan(env?.p10);
  scan(env?.p90);

  if (!Number.isFinite(yMin) || !Number.isFinite(yMax) || yMax - yMin < 1e-6) {
    yMin = stock.min;
    yMax = stock.max;
  } else {
    const pad = (yMax - yMin) * 0.1;
    yMin = Math.max(stock.min, yMin - pad);
    yMax = Math.min(stock.max, yMax + pad);
    if (yMax - yMin < 1e-6) {
      yMin = stock.min;
      yMax = stock.max;
    }
  }

  const W = 760;
  const H = 248;
  const padL = 56;
  const padR = 20;
  const padT = 18;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const maxT = times[times.length - 1] || 1;

  const xOf = (t: number) => padL + (t / maxT) * plotW;
  const yOf = (v: number) => padT + plotH - ((v - yMin) / (yMax - yMin)) * plotH;

  const toLinePath = (vals: number[]) =>
    vals
      .map((v, i) => `${i === 0 ? "M" : "L"}${xOf(times[i]).toFixed(1)},${yOf(v).toFixed(1)}`)
      .join(" ");

  const ribbonPath = (() => {
    if (!env || env.p90.length !== times.length) return "";
    const top = env.p90
      .map((v, i) => `${i === 0 ? "M" : "L"}${xOf(times[i]).toFixed(1)},${yOf(v).toFixed(1)}`)
      .join(" ");
    const bottom = [...env.p10]
      .reverse()
      .map((v, ri) => {
        const i = times.length - 1 - ri;
        return `L${xOf(times[i]).toFixed(1)},${yOf(v).toFixed(1)}`;
      })
      .join(" ");
    return `${top} ${bottom} Z`;
  })();

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((frac) => yMin + frac * (yMax - yMin));
  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((frac) => frac * maxT);

  const inspectIdx = hoverIdx !== null ? hoverIdx : times.length - 1;
  const inspectT = times[inspectIdx] ?? 0;
  const inspectBase = baseVals[inspectIdx] ?? 0;
  const inspectInt = intVals[inspectIdx] ?? 0;
  const inspectP10 = env?.p10[inspectIdx] ?? inspectInt;
  const inspectP90 = env?.p90[inspectIdx] ?? inspectInt;

  const handlePointerMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * W;
    const clamped = Math.max(padL, Math.min(W - padR, relX));
    const ratio = (clamped - padL) / plotW;
    const idx = Math.round(ratio * (times.length - 1));
    setHoverIdx(Math.max(0, Math.min(times.length - 1, idx)));
  };

  return (
    <section className="panel" aria-labelledby="traj-heading">
      <div className="panel-header">
        <h2 id="traj-heading" className="panel-title">
          <Activity size={17} aria-hidden="true" />
          Counterfactual trajectories
        </h2>
        <div className="telemetry-strip">
          <span className="telemetry-pill">
            t = {inspectT.toFixed(1)} {model.time_unit}
          </span>
          <span className="telemetry-pill">
            {hasLeversChanged ? "Intervention" : "Active"}:{" "}
            <strong>
              {fmt(inspectInt)} {stock.unit}
            </strong>
          </span>
          <span className="telemetry-pill">
            P10–P90: {fmt(inspectP10)}–{fmt(inspectP90)}
          </span>
        </div>
      </div>

      <div className="stock-pills" role="group" aria-label="Select state variable to plot">
        {model.stocks.map((st) => {
          const bFinal = baseline.metrics[st.id]?.final ?? 0;
          const iFinal = intervention.metrics[st.id]?.final ?? 0;
          const diff = iFinal - bFinal;
          const isSelected = st.id === stock.id;
          return (
            <button
              key={st.id}
              type="button"
              className={`stock-pill ${isSelected ? "stock-pill--active" : ""}`}
              aria-pressed={isSelected}
              onClick={() => onSelectStock(st.id)}
            >
              <span>{st.label}</span>
              <span className="mono-num">
                {fmt(iFinal)} {st.unit}
              </span>
              {hasLeversChanged && Math.abs(diff) > 1e-4 && (
                <span className={`mono-num ${diff >= 0 ? "delta-pos" : "delta-neg"}`}>
                  ({diff >= 0 ? "+" : ""}
                  {fmt(diff)})
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="chart-wrap">
        <svg
          className="chart-svg"
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={`Counterfactual trajectory chart for ${stock.label} in ${stock.unit} over ${model.horizon} ${model.time_unit}`}
          onMouseMove={handlePointerMove}
          onMouseLeave={() => setHoverIdx(null)}
        >
          {/* Horizontal gridlines & Y ticks */}
          {yTicks.map((val, i) => {
            const y = yOf(val);
            return (
              <g key={i}>
                <line
                  x1={padL}
                  y1={y}
                  x2={W - padR}
                  y2={y}
                  stroke="#E2EAF4"
                  strokeWidth={1}
                />
                <text
                  x={padL - 8}
                  y={y + 4}
                  textAnchor="end"
                  fontSize="11"
                  fontFamily="IBM Plex Mono, monospace"
                  fill="#5D6F89"
                >
                  {fmt(val)}
                </text>
              </g>
            );
          })}

          {/* X ticks */}
          {xTicks.map((tVal, i) => {
            const x = xOf(tVal);
            return (
              <g key={i}>
                <line
                  x1={x}
                  y1={padT + plotH}
                  x2={x}
                  y2={padT + plotH + 5}
                  stroke="#A9BBD4"
                  strokeWidth={1}
                />
                <text
                  x={x}
                  y={H - 10}
                  textAnchor="middle"
                  fontSize="11"
                  fontFamily="IBM Plex Mono, monospace"
                  fill="#5D6F89"
                >
                  {tVal.toFixed(0)} {i === xTicks.length - 1 ? model.time_unit : ""}
                </text>
              </g>
            );
          })}

          {/* Monte Carlo P10-P90 Uncertainty Ribbon */}
          {ribbonPath && <path d={ribbonPath} fill="rgba(35, 85, 214, 0.14)" />}

          {/* Optional Unpatched Reference when Red-Team Patch is active */}
          {unpatchedVals && activePatchCount > 0 && (
            <path
              d={toLinePath(unpatchedVals)}
              fill="none"
              stroke="#C23523"
              strokeWidth={1.6}
              strokeDasharray="3 4"
              opacity={0.75}
            />
          )}

          {/* Baseline curve (dashed slate) */}
          <path
            d={toLinePath(baseVals)}
            fill="none"
            stroke="#5D6F89"
            strokeWidth={1.8}
            strokeDasharray="6 4"
          />

          {/* Active Intervention / Patched curve (solid cobalt) */}
          <path
            d={toLinePath(intVals)}
            fill="none"
            stroke="#2355D6"
            strokeWidth={2.6}
            strokeLinejoin="round"
          />

          {/* Hover / Active inspection crosshair */}
          <line
            x1={xOf(inspectT)}
            y1={padT}
            x2={xOf(inspectT)}
            y2={padT + plotH}
            stroke="#0F1B2D"
            strokeWidth={1}
            strokeDasharray="2 3"
            opacity={hoverIdx !== null ? 0.55 : 0.25}
          />
          <circle
            cx={xOf(inspectT)}
            cy={yOf(inspectBase)}
            r={3.5}
            fill="#5D6F89"
            stroke="#FFFFFF"
            strokeWidth={1.5}
          />
          <circle
            cx={xOf(inspectT)}
            cy={yOf(inspectInt)}
            r={4.8}
            fill="#2355D6"
            stroke="#FFFFFF"
            strokeWidth={1.8}
          />
        </svg>

        <div className="chart-legend">
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: "#2355D6" }} />
            {hasLeversChanged ? "Your intervention" : "Simulated trajectory"}
          </span>
          <span className="legend-item">
            <span className="legend-swatch legend-swatch--dashed" />
            Baseline (default levers)
          </span>
          <span className="legend-item">
            <span className="legend-swatch legend-swatch--ribbon" />
            Monte Carlo uncertainty (P10–P90, {monteCarlo.runs} runs)
          </span>
          {activePatchCount > 0 && unpatchedVals && (
            <span className="legend-item">
              <span
                className="legend-swatch"
                style={{ borderTop: "2px dotted #C23523", height: 0 }}
              />
              Pre-patch model
            </span>
          )}
        </div>
      </div>

      <div className="divergence-box" aria-live="polite">
        <div>{divergence.summaryText}</div>
        {divergence.warnings.length > 0 && (
          <ul className="divergence-warnings">
            {divergence.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
