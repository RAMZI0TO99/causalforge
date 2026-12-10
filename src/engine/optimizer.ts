/**
 * Deterministic browser-local Policy Goal-Seek Optimizer running over compiled flat-RPN RK4 rollouts.
 * Zero LLM tokens: combines seeded Latin-Hypercube global search + coordinate-descent polish.
 */
import type { Parameter } from "./schema.ts";
import { runDeterministic, type CompiledModel } from "./simulator.ts";

export interface OptimizeOptions {
  stockId: string;
  goal: "maximize" | "minimize";
  metric?: "final" | "peak";
  samples?: number;
  seed?: number;
}

export interface OptimizeResult {
  stockId: string;
  goal: "maximize" | "minimize";
  metric: "final" | "peak";
  overrides: Record<string, number>;
  baseOutcome: number;
  bestOutcome: number;
  delta: number;
  deltaPct: number;
  evaluations: number;
  durationMs: number;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function snapToStep(p: Parameter, raw: number): number {
  const clamped = Math.max(p.min, Math.min(p.max, raw));
  const steps = Math.round((clamped - p.min) / p.step);
  const snapped = p.min + steps * p.step;
  const bounded = Math.max(p.min, Math.min(p.max, snapped));
  // Preserve full precision for narrow slider steps (even when step < 1e-6)
  const stepDecimals =
    p.step > 0 && p.step < 1 ? Math.ceil(-Math.log10(p.step)) + 2 : 6;
  const decimals = Math.min(12, Math.max(6, stepDecimals));
  return Number(bounded.toFixed(decimals));
}

export function optimizePolicy(
  compiled: CompiledModel,
  currentOverrides: Record<string, number>,
  options: OptimizeOptions
): OptimizeResult {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const params = compiled.model.parameters;
  const metric = options.metric ?? "final";
  const samples = options.samples ?? 110;
  const rng = mulberry32(options.seed ?? 1337);

  const scoreOf = (overrides: Record<string, number>): number => {
    const res = runDeterministic(compiled, overrides);
    const m = res.metrics[options.stockId];
    return metric === "peak" ? m.peak : m.final;
  };

  const isBetter = (candidate: number, best: number) =>
    options.goal === "maximize" ? candidate > best : candidate < best;

  const baseOverrides: Record<string, number> = {};
  for (const p of params) {
    baseOverrides[p.id] =
      currentOverrides[p.id] !== undefined ? currentOverrides[p.id] : p.value;
  }
  const baseOutcome = scoreOf(baseOverrides);
  let bestOverrides: Record<string, number> = { ...baseOverrides };
  let bestOutcome = baseOutcome;
  let evaluations = 1;

  // Phase 1: Stratified Latin-Hypercube global search across all levers
  const perms: number[][] = params.map(() => {
    const arr = Array.from({ length: samples }, (_, i) => i);
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  });

  for (let s = 0; s < samples; s++) {
    const cand: Record<string, number> = {};
    for (let pi = 0; pi < params.length; pi++) {
      const p = params[pi];
      const frac = (perms[pi][s] + rng()) / samples;
      cand[p.id] = snapToStep(p, p.min + frac * (p.max - p.min));
    }
    const val = scoreOf(cand);
    evaluations++;
    if (isBetter(val, bestOutcome)) {
      bestOutcome = val;
      bestOverrides = cand;
    }
  }

  // Phase 2: Coordinate-descent local polish around best global candidate
  for (let round = 0; round < 2; round++) {
    let improved = false;
    for (const p of params) {
      const cur = bestOverrides[p.id];
      const span = p.max - p.min;
      const offsets = round === 0 ? [-0.15 * span, 0.15 * span, -p.step * 2, p.step * 2] : [-p.step, p.step];
      for (const off of offsets) {
        const nextVal = snapToStep(p, cur + off);
        if (Math.abs(nextVal - cur) < 1e-9) continue;
        const cand = { ...bestOverrides, [p.id]: nextVal };
        const val = scoreOf(cand);
        evaluations++;
        if (isBetter(val, bestOutcome)) {
          bestOutcome = val;
          bestOverrides = cand;
          improved = true;
        }
      }
    }
    if (!improved) break;
  }

  const delta = bestOutcome - baseOutcome;
  const st = compiled.model.stocks.find((x) => x.id === options.stockId);
  const denom =
    Math.abs(baseOutcome) > 1e-6
      ? Math.abs(baseOutcome)
      : Math.max(1, st ? st.max - st.min : 1);
  const t1 = typeof performance !== "undefined" ? performance.now() : Date.now();

  return {
    stockId: options.stockId,
    goal: options.goal,
    metric,
    overrides: bestOverrides,
    baseOutcome,
    bestOutcome,
    delta,
    deltaPct: (delta / denom) * 100,
    evaluations,
    durationMs: Math.max(1, Math.round(t1 - t0)),
  };
}
