import { useState } from "react";
import { Activity, Compass, Pause, Pin, PinOff, Play } from "lucide-react";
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

function computeDomain(
  arrays: Array<number[] | null | undefined>,
  fallbackMin: number,
  fallbackMax: number
): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const arr of arrays) {
    if (!arr) continue;
    for (const v of arr) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi - lo < 1e-6) {
    return [fallbackMin, fallbackMax];
  }
  const pad = (hi - lo) * 0.1;
  const minVal = Math.max(fallbackMin, lo - pad);
  const maxVal = Math.min(fallbackMax, hi + pad);
  if (maxVal - minVal < 1e-6) return [fallbackMin, fallbackMax];
  return [minVal, maxVal];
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
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [viewMode, setViewMode] = useState<"timeseries" | "phase">("timeseries");
  const [phaseYOverride, setPhaseYOverride] = useState<string | null>(null);

  const stock = model.stocks.find((s) => s.id === selectedStockId) ?? model.stocks[0];
  const otherStocks = model.stocks.filter((s) => s.id !== stock.id);
  const phaseYStock =
    otherStocks.find((s) => s.id === phaseYOverride) ?? otherStocks[0] ?? stock;

  const times = intervention.times;
  const maxIdx = Math.max(0, times.length - 1);
  const safeScrub = Math.max(0, Math.min(maxIdx, scrubIndex));
  const displayIdx = hoverIndex !== null ? Math.max(0, Math.min(maxIdx, hoverIndex)) : safeScrub;

  const baseVals = baseline.series[stock.id] ?? [];
  const intVals = intervention.series[stock.id] ?? [];
  const unpatchedVals = unpatchedBaseline?.series[stock.id] ?? null;
  const pinnedVals = pinnedSnapshot?.result.series[stock.id] ?? null;
  const env = monteCarlo.envelopes[stock.id];

  const [yMin, yMax] = computeDomain(
    [baseVals, intVals, unpatchedVals, pinnedVals, env?.p10, env?.p90],
    stock.min,
    stock.max
  );

  // Phase portrait Y series
  const baseYVals = baseline.series[phaseYStock.id] ?? [];
  const intYVals = intervention.series[phaseYStock.id] ?? [];
  const unpatchedYVals = unpatchedBaseline?.series[phaseYStock.id] ?? null;
  const pinnedYVals = pinnedSnapshot?.result.series[phaseYStock.id] ?? null;
  const [pxMin, pxMax] = computeDomain(
    [baseVals, intVals, unpatchedVals, pinnedVals],
    stock.min,
    stock.max
  );
  const [pyMin, pyMax] = computeDomain(
    [baseYVals, intYVals, unpatchedYVals, pinnedYVals],
    phaseYStock.min,
    phaseYStock.max
  );

  const W = 760;
  const H = 256;
  const padL = 62;
  const padR = 22;
  const padT = 16;
  const padB = 38;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const maxT = times[maxIdx] || 1;

  // Time-series scales
  const xOf = (t: number) => padL + (t / maxT) * plotW;
  const yOf = (v: number) => padT + plotH - ((v - yMin) / (yMax - yMin)) * plotH;

  // Phase-portrait scales
  const pxOf = (v: number) => padL + ((v - pxMin) / (pxMax - pxMin)) * plotW;
  const pyOf = (v: number) => padT + plotH - ((v - pyMin) / (pyMax - pyMin)) * plotH;

  const toLinePath = (vals: number[]) =>
    vals
      .map((v, i) => `${i === 0 ? "M" : "L"}${xOf(times[i]).toFixed(1)},${yOf(v).toFixed(1)}`)
      .join(" ");

  const toPhasePath = (xs: number[], ys: number[]) => {
    const n = Math.min(xs.length, ys.length);
    const pts: string[] = [];
    for (let i = 0; i < n; i++) {
      pts.push(`${i === 0 ? "M" : "L"}${pxOf(xs[i]).toFixed(1)},${pyOf(ys[i]).toFixed(1)}`);
    }
    return pts.join(" ");
  };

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
  const pxTicks = [0, 0.25, 0.5, 0.75, 1].map((frac) => pxMin + frac * (pxMax - pxMin));
  const pyTicks = [0, 0.25, 0.5, 0.75, 1].map((frac) => pyMin + frac * (pyMax - pyMin));

  const inspectT = times[displayIdx] ?? 0;
  const inspectBase = baseVals[displayIdx] ?? 0;
  const inspectInt = intVals[displayIdx] ?? 0;
  const inspectPinned = pinnedVals ? pinnedVals[displayIdx] : null;
  const inspectP10 = env?.p10[displayIdx] ?? inspectInt;
  const inspectP90 = env?.p90[displayIdx] ?? inspectInt;

  // Phase directional markers along active trajectory (25%, 55%, 82%)
  const phaseArrows = [0.25, 0.55, 0.82]
    .map((frac) => {
      const idx = Math.max(1, Math.min(maxIdx - 1, Math.round(frac * maxIdx)));
      const x1 = pxOf(intVals[idx - 1] ?? 0);
      const y1 = pyOf(intYVals[idx - 1] ?? 0);
      const x2 = pxOf(intVals[idx + 1] ?? 0);
      const y2 = pyOf(intYVals[idx + 1] ?? 0);
      const dist = Math.hypot(x2 - x1, y2 - y1);
      if (dist < 4) return null;
      const angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
      return { x: pxOf(intVals[idx] ?? 0), y: pyOf(intYVals[idx] ?? 0), angle, key: idx };
    })
    .filter((a): a is { x: number; y: number; angle: number; key: number } => Boolean(a));

  const indexFromTimePointer = (e: React.MouseEvent<SVGSVGElement>): number => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * W;
    const clamped = Math.max(padL, Math.min(W - padR, relX));
    const ratio = (clamped - padL) / plotW;
    return Math.max(0, Math.min(maxIdx, Math.round(ratio * maxIdx)));
  };

  const indexFromPhasePointer = (e: React.MouseEvent<SVGSVGElement>): number => {
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = ((e.clientX - rect.left) / rect.width) * W;
    const my = ((e.clientY - rect.top) / rect.height) * H;
    let bestIdx = safeScrub;
    let bestD2 = Infinity;
    for (let i = 0; i <= maxIdx; i++) {
      const dx = pxOf(intVals[i] ?? 0) - mx;
      const dy = pyOf(intYVals[i] ?? 0) - my;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestIdx = i;
      }
    }
    return bestIdx;
  };

  const canPin = Boolean(pinnedSnapshot) || hasLeversChanged || activePatchCount > 0;
  const showScorecard = hasLeversChanged || activePatchCount > 0 || Boolean(pinnedSnapshot);

  return (
    <section className="panel" aria-labelledby="traj-heading">
      <div className="panel-header">
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <h2 id="traj-heading" className="panel-title">
            {viewMode === "timeseries" ? (
              <Activity size={17} aria-hidden="true" />
            ) : (
              <Compass size={17} aria-hidden="true" />
            )}
            What-if forecast
          </h2>
          {model.stocks.length >= 2 && (
            <div className="mode-toggle" role="group" aria-label="Chart view mode">
              <button
                type="button"
                className={`mode-toggle-btn ${viewMode === "timeseries" ? "mode-toggle-btn--active" : ""}`}
                aria-pressed={viewMode === "timeseries"}
                onClick={() => setViewMode("timeseries")}
              >
                Time series
              </button>
              <button
                type="button"
                className={`mode-toggle-btn ${viewMode === "phase" ? "mode-toggle-btn--active" : ""}`}
                aria-pressed={viewMode === "phase"}
                onClick={() => setViewMode("phase")}
              >
                Phase portrait
              </button>
            </div>
          )}
        </div>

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
          {viewMode === "timeseries" && (
            <span
              className="telemetry-pill"
              title="Middle 80% range (10th to 90th percentile) across 48 randomized Monte Carlo runs"
            >
              Likely range (80%): {fmt(inspectP10)}–{fmt(inspectP90)}
            </span>
          )}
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

        {viewMode === "phase" && otherStocks.length > 0 && (
          <label className="phase-axis-select">
            <span>Y-axis:</span>
            <select
              aria-label="Select phase portrait Y-axis metric"
              value={phaseYStock.id}
              onChange={(e) => setPhaseYOverride(e.target.value)}
            >
              {otherStocks.map((os) => (
                <option key={os.id} value={os.id}>
                  {os.label}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <div className="chart-wrap">
        {viewMode === "timeseries" ? (
          <svg
            className="chart-svg"
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label={`What-if forecast chart for ${stock.label} in ${stock.unit} over ${model.horizon} ${model.time_unit}`}
            style={{ cursor: "crosshair" }}
            onMouseMove={(e) => {
              if (!isPlaying) setHoverIndex(indexFromTimePointer(e));
            }}
            onMouseLeave={() => setHoverIndex(null)}
            onClick={(e) => {
              if (!isPlaying) {
                const idx = indexFromTimePointer(e);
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
                    y={H - 12}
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
        ) : (
          <svg
            className="chart-svg"
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label={`2D phase portrait plotting ${stock.label} on X-axis against ${phaseYStock.label} on Y-axis`}
            style={{ cursor: "crosshair" }}
            onMouseMove={(e) => {
              if (!isPlaying) setHoverIndex(indexFromPhasePointer(e));
            }}
            onMouseLeave={() => setHoverIndex(null)}
            onClick={(e) => {
              if (!isPlaying) {
                const idx = indexFromPhasePointer(e);
                setHoverIndex(null);
                onScrubIndex(idx);
              }
            }}
          >
            {/* Phase Grid */}
            {pyTicks.map((val, i) => {
              const y = pyOf(val);
              return (
                <g key={`py-${i}`}>
                  <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#E2EAF4" strokeWidth={1} />
                  <text
                    x={padL - 8}
                    y={y + 4}
                    textAnchor="end"
                    fontSize="10.5"
                    fontFamily="IBM Plex Mono, monospace"
                    fill="#5D6F89"
                  >
                    {fmt(val)}
                  </text>
                </g>
              );
            })}
            {pxTicks.map((val, i) => {
              const x = pxOf(val);
              return (
                <g key={`px-${i}`}>
                  <line x1={x} y1={padT} x2={x} y2={padT + plotH} stroke="#EEF3F9" strokeWidth={1} />
                  <text
                    x={x}
                    y={padT + plotH + 15}
                    textAnchor="middle"
                    fontSize="10.5"
                    fontFamily="IBM Plex Mono, monospace"
                    fill="#5D6F89"
                  >
                    {fmt(val)}
                  </text>
                </g>
              );
            })}

            {/* Axis Labels */}
            <text
              x={padL + plotW / 2}
              y={H - 4}
              textAnchor="middle"
              fontSize="11"
              fontWeight="600"
              fill="#43536B"
            >
              X: {stock.label} ({stock.unit})
            </text>
            <text
              x={14}
              y={padT + plotH / 2}
              textAnchor="middle"
              fontSize="11"
              fontWeight="600"
              fill="#43536B"
              transform={`rotate(-90, 14, ${padT + plotH / 2})`}
            >
              Y: {phaseYStock.label}
            </text>

            {/* Unpatched pre-patch phase trajectory */}
            {unpatchedVals && unpatchedYVals && activePatchCount > 0 && (
              <path
                d={toPhasePath(unpatchedVals, unpatchedYVals)}
                fill="none"
                stroke="#C23523"
                strokeWidth={1.6}
                strokeDasharray="3 4"
                opacity={0.78}
              />
            )}

            {/* Pinned A/B phase trajectory */}
            {pinnedVals && pinnedYVals && (
              <path
                d={toPhasePath(pinnedVals, pinnedYVals)}
                fill="none"
                stroke="#0D7263"
                strokeWidth={2}
                strokeDasharray="8 3 2 3"
                opacity={0.9}
              />
            )}

            {/* Baseline phase trajectory */}
            <path
              d={toPhasePath(baseVals, baseYVals)}
              fill="none"
              stroke="#5D6F89"
              strokeWidth={1.8}
              strokeDasharray="6 4"
            />

            {/* Active what-if phase trajectory */}
            <path
              d={toPhasePath(intVals, intYVals)}
              fill="none"
              stroke="#2355D6"
              strokeWidth={2.6}
              strokeLinejoin="round"
            />

            {/* Directional arrows along trajectory showing flow of time */}
            {phaseArrows.map((arr) => (
              <path
                key={arr.key}
                d="M -4 -3.5 L 4.5 0 L -4 3.5 z"
                fill="#2355D6"
                transform={`translate(${arr.x.toFixed(1)}, ${arr.y.toFixed(1)}) rotate(${arr.angle.toFixed(1)})`}
              />
            ))}

            {/* Start point (t = 0) */}
            <circle
              cx={pxOf(intVals[0] ?? 0)}
              cy={pyOf(intYVals[0] ?? 0)}
              r={4.5}
              fill="#FFFFFF"
              stroke="#0F1B2D"
              strokeWidth={2}
            />
            <text
              x={pxOf(intVals[0] ?? 0) + 8}
              y={pyOf(intYVals[0] ?? 0) - 6}
              fontSize="10"
              fontWeight="600"
              fontFamily="IBM Plex Mono, monospace"
              fill="#0F1B2D"
            >
              t=0
            </text>

            {/* Current scrubbed state cursor on 2D attractor */}
            <circle
              cx={pxOf(intVals[displayIdx] ?? 0)}
              cy={pyOf(intYVals[displayIdx] ?? 0)}
              r={5.5}
              fill="#2355D6"
              stroke="#FFFFFF"
              strokeWidth={2}
            />
          </svg>
        )}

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
          {viewMode === "timeseries" && (
            <span className="legend-item">
              <span className="legend-swatch legend-swatch--ribbon" />
              Likely range (80%, {monteCarlo.runs} runs)
            </span>
          )}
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

        {/* Multi-stock Tradeoff Scorecard whenever a what-if plan, pin, or Red-Team fix is active */}
        {showScorecard && (
          <div className="scorecard-wrap">
            <table className="scorecard-table">
              <thead>
                <tr>
                  <th scope="col">Metric</th>
                  <th scope="col">{pinnedSnapshot ? "Pinned A" : "Baseline"}</th>
                  <th scope="col">Active Final</th>
                  <th scope="col">Change</th>
                </tr>
              </thead>
              <tbody>
                {model.stocks.map((st) => {
                  const refFinal = pinnedSnapshot
                    ? pinnedSnapshot.result.metrics[st.id]?.final ?? baseline.metrics[st.id]?.final ?? 0
                    : baseline.metrics[st.id]?.final ?? 0;
                  const actFinal = intervention.metrics[st.id]?.final ?? 0;
                  const delta = actFinal - refFinal;
                  const denom = Math.abs(refFinal) > 1e-6 ? Math.abs(refFinal) : Math.max(1, st.max - st.min);
                  const pct = (delta / denom) * 100;
                  return (
                    <tr key={st.id} className={st.id === stock.id ? "scorecard-row--active" : ""}>
                      <td>
                        <strong>{st.label}</strong>
                      </td>
                      <td className="mono-num">
                        {fmt(refFinal)} {st.unit}
                      </td>
                      <td className="mono-num">
                        {fmt(actFinal)} {st.unit}
                      </td>
                      <td
                        className={`mono-num ${Math.abs(delta) < 1e-4 ? "" : delta > 0 ? "delta-pos" : "delta-neg"}`}
                      >
                        {Math.abs(delta) < 1e-4
                          ? "0.0"
                          : `${delta > 0 ? "+" : ""}${fmt(delta)} (${delta > 0 ? "+" : ""}${pct.toFixed(0)}%)`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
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
