import { evalRpn, type EvalCounters, type RpnProgram } from "./math.ts";
import type { Auxiliary, CausalModel, Parameter, Stock } from "./schema.ts";

export interface CompiledModel {
  model: CausalModel;
  steps: number;
  dt: number;
  // Register layout: [t, ...stocks, ...parameters, ...auxiliaries(topo order)]
  symbolIndex: Map<string, number>;
  regCount: number;
  stockOffset: number;
  paramOffset: number;
  auxOffset: number;
  topoAux: Auxiliary[];
  auxPrograms: RpnProgram[];
  stockPrograms: RpnProgram[];
  stockDeps: Map<string, Set<string>>;
  auxDeps: Map<string, Set<string>>;
}

export interface StockMetrics {
  id: string;
  initial: number;
  final: number;
  peak: number;
  peakTime: number;
  trough: number;
  troughTime: number;
  delta: number;
  deltaPct: number;
  hitMin: boolean;
  hitMax: boolean;
  isFlatline: boolean;
}

export interface DeterministicResult {
  times: number[];
  series: Record<string, number[]>;
  auxSeries: Record<string, number[]>;
  metrics: Record<string, StockMetrics>;
  divisionGuards: number;
  domainGuards: number;
}

export interface QuantileEnvelope {
  p10: number[];
  p50: number[];
  p90: number[];
}

export interface MonteCarloResult {
  runs: number;
  envelopes: Record<string, QuantileEnvelope>;
}

export interface SensitivityBar {
  paramId: string;
  label: string;
  unit: string;
  lowValue: number;
  highValue: number;
  lowOutcome: number;
  highOutcome: number;
  swing: number;
  signedEffect: number;
}

export interface SensitivityResult {
  stockId: string;
  metricMode: "final" | "peak";
  baseOutcome: number;
  bars: SensitivityBar[];
}

export interface DivergenceInsight {
  primaryStockId: string;
  primaryLabel: string;
  unit: string;
  baselineFinal: number;
  interventionFinal: number;
  finalDelta: number;
  finalDeltaPct: number;
  baselinePeak: number;
  interventionPeak: number;
  peakShiftTime: number;
  changedLevers: Array<{ id: string; label: string; from: number; to: number; unit: string }>;
  warnings: string[];
  summaryText: string;
}

function clampStock(stock: Stock, value: number): number {
  if (value < stock.min) return stock.min;
  if (value > stock.max) return stock.max;
  return value;
}

function evalAuxAndRates(
  compiled: CompiledModel,
  t: number,
  stockState: Float64Array,
  regs: Float64Array,
  outRates: Float64Array,
  counters: EvalCounters
): void {
  regs[0] = t;
  const sOff = compiled.stockOffset;
  const stocks = compiled.model.stocks;
  for (let i = 0; i < stocks.length; i++) {
    regs[sOff + i] = clampStock(stocks[i], stockState[i]);
  }
  const aOff = compiled.auxOffset;
  for (let i = 0; i < compiled.auxPrograms.length; i++) {
    regs[aOff + i] = evalRpn(compiled.auxPrograms[i], regs, counters);
  }
  for (let i = 0; i < compiled.stockPrograms.length; i++) {
    outRates[i] = evalRpn(compiled.stockPrograms[i], regs, counters);
  }
}

export function runDeterministic(
  compiled: CompiledModel,
  paramOverrides?: Record<string, number>
): DeterministicResult {
  const { model, steps, dt } = compiled;
  const nStocks = model.stocks.length;
  const nAux = compiled.topoAux.length;
  const regs = new Float64Array(compiled.regCount);
  const counters: EvalCounters = { divisionGuards: 0, domainGuards: 0 };

  // Load parameters (with optional overrides clamped to [min, max])
  for (let i = 0; i < model.parameters.length; i++) {
    const p: Parameter = model.parameters[i];
    const raw = paramOverrides && paramOverrides[p.id] !== undefined ? paramOverrides[p.id] : p.value;
    regs[compiled.paramOffset + i] = Math.max(p.min, Math.min(p.max, raw));
  }

  const state = new Float64Array(nStocks);
  const tmp = new Float64Array(nStocks);
  const k1 = new Float64Array(nStocks);
  const k2 = new Float64Array(nStocks);
  const k3 = new Float64Array(nStocks);
  const k4 = new Float64Array(nStocks);

  for (let i = 0; i < nStocks; i++) {
    state[i] = clampStock(model.stocks[i], model.stocks[i].initial);
  }

  const times: number[] = new Array(steps + 1);
  const series: Record<string, number[]> = {};
  const auxSeries: Record<string, number[]> = {};
  const hitMin = new Array<boolean>(nStocks).fill(false);
  const hitMax = new Array<boolean>(nStocks).fill(false);

  for (let i = 0; i < nStocks; i++) series[model.stocks[i].id] = new Array(steps + 1);
  for (let i = 0; i < nAux; i++) auxSeries[compiled.topoAux[i].id] = new Array(steps + 1);

  for (let step = 0; step <= steps; step++) {
    const t = step === steps ? model.horizon : Number(Math.min(model.horizon, step * dt).toFixed(6));
    times[step] = t;

    // Evaluate auxiliaries & k1 at current clamped state
    evalAuxAndRates(compiled, t, state, regs, k1, counters);

    for (let i = 0; i < nStocks; i++) {
      series[model.stocks[i].id][step] = state[i];
    }
    for (let i = 0; i < nAux; i++) {
      auxSeries[compiled.topoAux[i].id][step] = regs[compiled.auxOffset + i];
    }

    if (step === steps) break;

    const nextT = step === steps - 1 ? model.horizon : Math.min(model.horizon, (step + 1) * dt);
    const stepDt = Math.max(1e-9, nextT - t);

    // RK4 substep 2 (clamped intermediate states)
    for (let i = 0; i < nStocks; i++) {
      tmp[i] = clampStock(model.stocks[i], state[i] + 0.5 * stepDt * k1[i]);
    }
    evalAuxAndRates(compiled, t + 0.5 * stepDt, tmp, regs, k2, counters);

    // RK4 substep 3
    for (let i = 0; i < nStocks; i++) {
      tmp[i] = clampStock(model.stocks[i], state[i] + 0.5 * stepDt * k2[i]);
    }
    evalAuxAndRates(compiled, t + 0.5 * stepDt, tmp, regs, k3, counters);

    // RK4 substep 4
    for (let i = 0; i < nStocks; i++) {
      tmp[i] = clampStock(model.stocks[i], state[i] + stepDt * k3[i]);
    }
    evalAuxAndRates(compiled, t + stepDt, tmp, regs, k4, counters);

    // Combine & clamp
    for (let i = 0; i < nStocks; i++) {
      const nextRaw = state[i] + (stepDt / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
      const st = model.stocks[i];
      if (!Number.isFinite(nextRaw)) {
        state[i] = NaN;
      } else {
        if (nextRaw <= st.min + 1e-9 && state[i] > st.min + 1e-9) hitMin[i] = true;
        if (nextRaw >= st.max - 1e-9 && state[i] < st.max - 1e-9) hitMax[i] = true;
        state[i] = clampStock(st, nextRaw);
      }
    }
  }

  const metrics: Record<string, StockMetrics> = {};
  for (let i = 0; i < nStocks; i++) {
    const st = model.stocks[i];
    const arr = series[st.id];
    let peak = arr[0];
    let peakIdx = 0;
    let trough = arr[0];
    let troughIdx = 0;
    for (let s = 1; s < arr.length; s++) {
      if (arr[s] > peak) {
        peak = arr[s];
        peakIdx = s;
      }
      if (arr[s] < trough) {
        trough = arr[s];
        troughIdx = s;
      }
    }
    const initial = arr[0];
    const finalVal = arr[arr.length - 1];
    const delta = finalVal - initial;
    const denom = Math.abs(initial) > 1e-6 ? Math.abs(initial) : Math.max(1, st.max - st.min);
    const span = Math.abs(peak - trough);
    const range = st.max - st.min;
    metrics[st.id] = {
      id: st.id,
      initial,
      final: finalVal,
      peak,
      peakTime: times[peakIdx],
      trough,
      troughTime: times[troughIdx],
      delta,
      deltaPct: (delta / denom) * 100,
      hitMin: hitMin[i],
      hitMax: hitMax[i],
      isFlatline: span <= range * 1e-5,
    };
  }

  return {
    times,
    series,
    auxSeries,
    metrics,
    divisionGuards: counters.divisionGuards,
    domainGuards: counters.domainGuards,
  };
}

// Seeded 32-bit masked Mulberry32 PRNG (deterministic across runs)
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// R-7 linear interpolation percentile on sorted array
function percentileR7(sorted: Float64Array, p: number): number {
  const n = sorted.length;
  if (n === 0) return 0;
  if (n === 1) return sorted[0];
  const h = (n - 1) * p;
  const lo = Math.floor(h);
  const hi = Math.ceil(h);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (h - lo) * (sorted[hi] - sorted[lo]);
}

export function runMonteCarlo(
  compiled: CompiledModel,
  paramOverrides?: Record<string, number>,
  runs = 48,
  seed = 42
): MonteCarloResult {
  const rng = mulberry32(seed);
  const { model, steps } = compiled;
  const nPts = steps + 1;
  const stockIds = model.stocks.map((s) => s.id);

  // Store samples[stockId][step][runIdx]
  const buckets: Record<string, Float64Array[]> = {};
  for (const id of stockIds) {
    buckets[id] = Array.from({ length: nPts }, () => new Float64Array(runs));
  }

  for (let r = 0; r < runs; r++) {
    const perturbed: Record<string, number> = {};
    for (const p of model.parameters) {
      const center =
        paramOverrides && paramOverrides[p.id] !== undefined ? paramOverrides[p.id] : p.value;
      // Symmetric triangular draw in [-1, 1] scaled by uncertainty_pct * (max - min)
      const tri = rng() + rng() - 1;
      const spread = p.uncertainty_pct * (p.max - p.min);
      perturbed[p.id] = Math.max(p.min, Math.min(p.max, center + tri * spread));
    }
    const res = runDeterministic(compiled, perturbed);
    for (const id of stockIds) {
      const sArr = res.series[id];
      const b = buckets[id];
      for (let t = 0; t < nPts; t++) {
        b[t][r] = sArr[t];
      }
    }
  }

  const envelopes: Record<string, QuantileEnvelope> = {};
  for (const id of stockIds) {
    const p10 = new Array<number>(nPts);
    const p50 = new Array<number>(nPts);
    const p90 = new Array<number>(nPts);
    const b = buckets[id];
    for (let t = 0; t < nPts; t++) {
      b[t].sort();
      p10[t] = percentileR7(b[t], 0.1);
      p50[t] = percentileR7(b[t], 0.5);
      p90[t] = percentileR7(b[t], 0.9);
    }
    envelopes[id] = { p10, p50, p90 };
  }

  return { runs, envelopes };
}

export function runSensitivity(
  compiled: CompiledModel,
  paramOverrides?: Record<string, number>,
  stockId?: string,
  requestedMode: "auto" | "final" | "peak" = "auto"
): SensitivityResult {
  const targetStock = stockId || compiled.model.primary_stock_id;
  const baseRes = runDeterministic(compiled, paramOverrides);

  const computeForMode = (mode: "final" | "peak"): SensitivityResult => {
    const pick = (res: DeterministicResult) =>
      mode === "final" ? res.metrics[targetStock].final : res.metrics[targetStock].peak;
    const baseOutcome = pick(baseRes);
    const bars: SensitivityBar[] = [];

    for (const p of compiled.model.parameters) {
      const cur =
        paramOverrides && paramOverrides[p.id] !== undefined ? paramOverrides[p.id] : p.value;
      const delta = 0.15 * (p.max - p.min);
      const lowVal = Math.max(p.min, cur - delta);
      const highVal = Math.min(p.max, cur + delta);

      const lowRes = runDeterministic(compiled, { ...paramOverrides, [p.id]: lowVal });
      const highRes = runDeterministic(compiled, { ...paramOverrides, [p.id]: highVal });
      const lowOutcome = pick(lowRes);
      const highOutcome = pick(highRes);
      const signedEffect = highOutcome - lowOutcome;
      bars.push({
        paramId: p.id,
        label: p.label,
        unit: p.unit,
        lowValue: lowVal,
        highValue: highVal,
        lowOutcome,
        highOutcome,
        swing: Math.abs(signedEffect),
        signedEffect,
      });
    }

    bars.sort((a, b) => b.swing - a.swing);
    return { stockId: targetStock, metricMode: mode, baseOutcome, bars };
  };

  if (requestedMode === "peak") return computeForMode("peak");
  const finalResult = computeForMode("final");
  if (requestedMode === "auto") {
    const maxSwing = finalResult.bars.reduce((m, b) => Math.max(m, b.swing), 0);
    if (maxSwing < 1e-6) {
      return computeForMode("peak");
    }
  }
  return finalResult;
}

export function summarizeDivergence(
  model: CausalModel,
  baseline: DeterministicResult,
  intervention: DeterministicResult,
  paramOverrides: Record<string, number>,
  targetStockId?: string
): DivergenceInsight {
  const primary =
    model.stocks.find((s) => s.id === (targetStockId ?? model.primary_stock_id)) ??
    model.stocks.find((s) => s.id === model.primary_stock_id) ??
    model.stocks[0];
  const baseM = baseline.metrics[primary.id];
  const intM = intervention.metrics[primary.id];
  const finalDelta = intM.final - baseM.final;
  const denom = Math.abs(baseM.final) > 1e-6 ? Math.abs(baseM.final) : Math.max(1, primary.max - primary.min);
  const finalDeltaPct = (finalDelta / denom) * 100;
  const peakShiftTime = intM.peakTime - baseM.peakTime;

  const changedLevers = model.parameters
    .filter((p) => paramOverrides[p.id] !== undefined && Math.abs(paramOverrides[p.id] - p.value) > p.step * 0.25)
    .map((p) => ({
      id: p.id,
      label: p.label,
      from: p.value,
      to: paramOverrides[p.id],
      unit: p.unit,
    }));

  const warnings: string[] = [];
  for (const st of model.stocks) {
    const m = intervention.metrics[st.id];
    if (m.hitMax) warnings.push(`${st.label} reaches its upper cap (${st.max} ${st.unit}).`);
    if (m.hitMin) warnings.push(`${st.label} reaches its lower floor (${st.min} ${st.unit}).`);
  }
  if (intervention.divisionGuards > 0) {
    warnings.push(`Near-zero division guard triggered ${intervention.divisionGuards}× during rollout.`);
  }

  let summaryText: string;
  if (changedLevers.length === 0) {
    summaryText = `Baseline forecast: ${primary.label} moves from ${baseM.initial.toFixed(1)} to ${baseM.final.toFixed(1)} ${primary.unit} over ${model.horizon} ${model.time_unit} (peak ${baseM.peak.toFixed(1)} at ${baseM.peakTime.toFixed(1)} ${model.time_unit}). Move any slider on the right or click Auto-optimize to test a what-if plan.`;
  } else {
    const dir = finalDelta >= 0 ? "higher" : "lower";
    const leverList = changedLevers
      .slice(0, 2)
      .map((l) => `${l.label} (${l.from} → ${l.to})`)
      .join(", ");
    const extra = changedLevers.length > 2 ? ` +${changedLevers.length - 2} more` : "";
    summaryText = `What-if plan (${leverList}${extra}): ${primary.label} ends ${Math.abs(finalDelta).toFixed(1)} ${primary.unit} ${dir} (${finalDelta >= 0 ? "+" : ""}${finalDeltaPct.toFixed(1)}%) vs. baseline, peaking at ${intM.peak.toFixed(1)} ${primary.unit}.`;
  }

  return {
    primaryStockId: primary.id,
    primaryLabel: primary.label,
    unit: primary.unit,
    baselineFinal: baseM.final,
    interventionFinal: intM.final,
    finalDelta,
    finalDeltaPct,
    baselinePeak: baseM.peak,
    interventionPeak: intM.peak,
    peakShiftTime,
    changedLevers,
    warnings,
    summaryText,
  };
}
