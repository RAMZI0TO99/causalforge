import { useState } from "react";
import { Activity, Pause, Pin, PinOff, Play } from "lucide-react";
import type { CausalModel } from "../../../engine/schema.ts";
import type {
  DeterministicResult,
  DivergenceInsight,
  MonteCarloResult,
} from "../../../engine/simulator.ts";

export interface PinnedSnapshot {
  label: string;
  result: DeterministicResult;
}

interface Props {
  model: CausalModel;
  selectedStockId: string;
  onSelectStock: (id: string) => void;
  baseline: DeterministicResult;
  intervention: DeterministicResult;
  unpatchedBaseline?: DeterministicResult | null;
  pinnedSnapshot: PinnedSnapshot | null;
  onTogglePinSnapshot: () => void;
  monteCarlo: MonteCarloResult;
  divergence: DivergenceInsight;
  hasLeversChanged: boolean;
  activePatchCount: number;
  scrubIndex: number;
  onScrubIndex: (idx: number) => void;
  isPlaying: boolean;
  onTogglePlay: () => void;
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
  pinnedSnapshot,
  onTogglePinSnapshot,
  monteCarlo,
  divergence,
  hasLeversChanged,
  activePatchCount,
  scrubIndex,
  onScrubIndex,
  isPlaying,
  onTogglePlay,
}: Props) {
  // Transient hover crosshair separates preview from locked scrubIndex so leaving the chart restores final readout cleanly
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  const stock = model.stocks.find((s) => s.id === selectedStockId) ?? model.stocks[0];
  const times = intervention.times;
  const maxIdx = Math.max(0, times.length - 1);
  const safeScrub = Math.max(0, Math.min(maxIdx, scrubIndex));
  const displayIdx = hoverIndex !== null ? Math.max(0, Math.min(maxIdx, hoverIndex)) : safeScrub;

  const baseVals = baseline.series[stock.id] ?? [];
  const intVals = intervention.series[stock.id] ?? [];
  const unpatchedVals = unpatchedBaseline?.series[stock.id] ?? null;
  const pinnedVals = pinnedSnapshot?.result.series[stock.id] ?? null;
  const env = monteCarlo.envelopes[stock.id];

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
  scan(pinnedVals);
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
  const padT = 16;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const maxT = times[maxIdx] || 1;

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

  const inspectT = times[displayIdx] ?? 0;
  const inspectBase = baseVals[displayIdx] ?? 0;
  const inspectInt = intVals[displayIdx] ?? 0;
  const inspectPinned = pinnedVals ? pinnedVals[displayIdx] : null;
  const inspectP10 = env?.p10[displayIdx] ?? inspectInt;
  const inspectP90 = env?.p90[displayIdx] ?? inspectInt;

  const indexFromPointer = (e: React.MouseEvent<SVGSVGElement>): number => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * W;
    const clamped = Math.max(padL, Math.min(W - padR, relX));
    const ratio = (clamped - padL) / plotW;
    return Math.max(0, Math.min(maxIdx, Math.round(ratio * maxIdx)));
  };

  const canPin = Boolean(pinnedSnapshot) || hasLeversChanged || activePatchCount > 0;

  return (
    <section className="panel" aria-labelledby="traj-heading">
      <div className="panel-header">
        <h2 id="traj-heading" className="panel-title">
          <Activity size={17} aria-hidden="true" />
          What-if forecast
        </h2>
        <div className="telemetry-strip">
          <span className="telemetry-pill">
            t = {inspectT.toFixed(1)} {model.time_unit}
          </span>
          <span className="telemetry-pill">
            {hasLeversChanged ? "What-if" : "Forecast"}:{" "}
            <strong>
              {fmt(inspectInt)} {stock.unit}
            </strong>
          </span>
          <span
            className="telemetry-pill"
            title="Middle 80% range (10th to 90th percentile) across 48 randomized Monte Carlo runs"
          >
            Likely range (80%): {fmt(inspectP10)}–{fmt(inspectP90)}
          </span>
          <button
            type="button"
            className="btn-secondary"
            style={{ minHeight: 26, padding: "2px 9px", fontSize: "0.76rem" }}
            disabled={!canPin}
            title={
              canPin
                ? "Freeze the current curve so you can compare it side-by-side against another slider plan"
                : "Move a slider or apply a Red-Team fix first to pin a scenario for A/B comparison"
            }
            onClick={onTogglePinSnapshot}
          >
            {pinnedSnapshot ? (
              <>
                <PinOff size={12} aria-hidden="true" />
                Clear pinned
              </>
            ) : (
              <>
                <Pin size={12} aria-hidden="true" />
                Pin A/B scenario
              </>
            )}
          </button>
        </div>
      </div>

      <div className="stock-pills" role="group" aria-label="Select tracked metric to plot">
        {model.stocks.map((st) => {
          const bVal = baseline.series[st.id]?.[displayIdx] ?? 0;
          const iVal = intervention.series[st.id]?.[displayIdx] ?? 0;
          const diff = iVal - bVal;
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
                {fmt(iVal)} {st.unit}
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
          aria-label={`What-if forecast chart for ${stock.label} in ${stock.unit} over ${model.horizon} ${model.time_unit}`}
          style={{ cursor: "crosshair" }}
          onMouseMove={(e) => {
            if (!isPlaying) setHoverIndex(indexFromPointer(e));
          }}
          onMouseLeave={() => setHoverIndex(null)}
          onClick={(e) => {
            if (!isPlaying) {
              const idx = indexFromPointer(e);
              setHoverIndex(null);
              onScrubIndex(idx);
            }
          }}
        >
          {yTicks.map((val, i) => {
            const y = yOf(val);
            return (
              <g key={i}>
                <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#E2EAF4" strokeWidth={1} />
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

          {ribbonPath && <path d={ribbonPath} fill="rgba(35, 85, 214, 0.14)" />}

          {unpatchedVals && activePatchCount > 0 && (
            <path
              d={toLinePath(unpatchedVals)}
              fill="none"
              stroke="#C23523"
              strokeWidth={1.6}
              strokeDasharray="3 4"
              opacity={0.78}
            />
          )}

          {pinnedVals && (
            <path
              d={toLinePath(pinnedVals)}
              fill="none"
              stroke="#0D7263"
              strokeWidth={2.1}
              strokeDasharray="8 3 2 3"
              opacity={0.92}
            />
          )}

          <path
            d={toLinePath(baseVals)}
            fill="none"
            stroke="#5D6F89"
            strokeWidth={1.8}
            strokeDasharray="6 4"
          />

          <path
            d={toLinePath(intVals)}
            fill="none"
            stroke="#2355D6"
            strokeWidth={2.6}
            strokeLinejoin="round"
          />

          <line
            x1={xOf(inspectT)}
            y1={padT}
            x2={xOf(inspectT)}
            y2={padT + plotH}
            stroke="#0F1B2D"
            strokeWidth={1.1}
            strokeDasharray="2 3"
            opacity={0.5}
          />
          <circle
            cx={xOf(inspectT)}
            cy={yOf(inspectBase)}
            r={3.5}
            fill="#5D6F89"
            stroke="#FFFFFF"
            strokeWidth={1.5}
          />
          {inspectPinned !== null && (
            <circle
              cx={xOf(inspectT)}
              cy={yOf(inspectPinned)}
              r={4}
              fill="#0D7263"
              stroke="#FFFFFF"
              strokeWidth={1.5}
            />
          )}
          <circle
            cx={xOf(inspectT)}
            cy={yOf(inspectInt)}
            r={4.8}
            fill="#2355D6"
            stroke="#FFFFFF"
            strokeWidth={1.8}
          />
        </svg>

        <div className="scrubber-bar">
          <button
            type="button"
            className="btn-secondary"
            style={{ minHeight: 28, padding: "2px 10px", fontSize: "0.78rem" }}
            onClick={onTogglePlay}
            aria-label={isPlaying ? "Pause timeline animation" : "Play timeline animation"}
          >
            {isPlaying ? (
              <>
                <Pause size={12} aria-hidden="true" />
                Pause
              </>
            ) : (
              <>
                <Play size={12} aria-hidden="true" />
                Play timeline
              </>
            )}
          </button>
          <label htmlFor="time-scrubber" className="sr-only">
            Scrub simulation timestamp
          </label>
          <input
            id="time-scrubber"
            type="range"
            className="lever-slider"
            style={{ flex: 1, height: 18 }}
            min={0}
            max={maxIdx}
            step={1}
            value={safeScrub}
            onChange={(e) => {
              setHoverIndex(null);
              onScrubIndex(Number(e.target.value));
            }}
          />
          <span
            className="mono-num"
            style={{ fontSize: "0.78rem", color: "var(--ink-secondary)", whiteSpace: "nowrap" }}
          >
            t = {inspectT.toFixed(1)} / {model.horizon} {model.time_unit}
          </span>
        </div>

        <div className="chart-legend">
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: "#2355D6" }} />
            {hasLeversChanged ? "Your what-if plan" : "Active forecast"}
          </span>
          <span className="legend-item">
            <span className="legend-swatch legend-swatch--dashed" />
            {activePatchCount > 0
              ? "Patched baseline (default levers)"
              : hasLeversChanged
                ? "Baseline (default levers)"
                : "Baseline (drag a slider to compare)"}
          </span>
          <span className="legend-item">
            <span className="legend-swatch legend-swatch--ribbon" />
            Likely range (80%, {monteCarlo.runs} runs)
          </span>
          {pinnedSnapshot && (
            <span className="legend-item">
              <span
                className="legend-swatch"
                style={{ borderTop: "2px dashed #0D7263", height: 0 }}
              />
              {pinnedSnapshot.label} ({inspectPinned !== null ? fmt(inspectPinned) : ""})
            </span>
          )}
          {activePatchCount > 0 && unpatchedVals && (
            <span className="legend-item">
              <span
                className="legend-swatch"
                style={{ borderTop: "2px dotted #C23523", height: 0 }}
              />
              Original pre-patch model
            </span>
          )}
        </div>
      </div>

      <div className="divergence-box" aria-live="polite">
        <div>{divergence.summaryText}</div>
        {pinnedSnapshot && (
          <div
            className="mono-num"
            style={{ marginTop: 5, fontSize: "0.8rem", color: "var(--accent-viridian)" }}
          >
            vs. {pinnedSnapshot.label} (final {stock.label}):{" "}
            {(() => {
              const pFin = pinnedSnapshot.result.metrics[stock.id]?.final ?? 0;
              const cFin = intervention.metrics[stock.id]?.final ?? 0;
              const d = cFin - pFin;
              return `${fmt(pFin)} → ${fmt(cFin)} ${stock.unit} (${d >= 0 ? "+" : ""}${fmt(d)})`;
            })()}
          </div>
        )}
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
