import { describe, expect, it } from "vitest";
import {
  compileToRpn,
  evalRpn,
  MathParseError,
  parseExpression,
} from "../src/engine/math.ts";
import { optimizePolicy } from "../src/engine/optimizer.ts";
import { applyVerifiedPatches } from "../src/engine/patch.ts";
import {
  runDeterministic,
  runMonteCarlo,
  runSensitivity,
  summarizeDivergence,
} from "../src/engine/simulator.ts";
import { verifyModel } from "../src/engine/verifier.ts";
import { LIVE_COMPILED_WORLDS } from "../src/shared/liveShowcase.ts";
import { PRESET_SCENARIOS } from "../src/shared/presets.ts";

describe("Safe Math AST Parser & RPN Evaluator", () => {
  const evalSimple = (expr: string, vars: Record<string, number> = {}) => {
    const ast = parseExpression(expr);
    const map = new Map<string, number>();
    const regs = new Float64Array(Object.keys(vars).length);
    let idx = 0;
    for (const [k, v] of Object.entries(vars)) {
      map.set(k, idx);
      regs[idx] = v;
      idx++;
    }
    const prog = compileToRpn(ast, map);
    const counters = { divisionGuards: 0, domainGuards: 0 };
    const value = evalRpn(prog, regs, counters);
    return { value, counters };
  };

  it("enforces exact operator precedence (-x^2, right-associative ^, ** normalization)", () => {
    expect(evalSimple("-3^2").value).toBe(-9);
    expect(evalSimple("(-3)^2").value).toBe(9);
    expect(evalSimple("2^3^2").value).toBe(512);
    expect(evalSimple("2 ** 3 + 4 * 2").value).toBe(16);
    expect(evalSimple("x^-2", { x: 2 }).value).toBeCloseTo(0.25, 10);
  });

  it("guards dangerous numeric domains without NaN/Infinity/DoS", () => {
    const powNegFrac = evalSimple("(-2)^0.5");
    expect(powNegFrac.value).toBe(0);
    expect(powNegFrac.counters.domainGuards).toBeGreaterThan(0);

    const zeroNegPow = evalSimple("0^-1");
    expect(zeroNegPow.value).toBe(0);
    expect(zeroNegPow.counters.domainGuards).toBeGreaterThan(0);

    const hugePow = evalSimple("9^9^9");
    expect(Number.isFinite(hugePow.value)).toBe(true);
    expect(hugePow.counters.domainGuards).toBeGreaterThan(0);

    const divZero = evalSimple("5 / x", { x: 0 });
    expect(Number.isFinite(divZero.value)).toBe(true);
    expect(divZero.counters.divisionGuards).toBe(1);

    const negSqrt = evalSimple("sqrt(-4)");
    expect(negSqrt.value).toBe(0);
    expect(negSqrt.counters.domainGuards).toBe(1);
  });

  it("rejects injection, disallowed functions, syntax abuse, and excessive depth", () => {
    expect(() => parseExpression("eval('1+1')")).toThrow(MathParseError);
    expect(() => parseExpression("process.exit(1)")).toThrow(MathParseError);
    expect(() => parseExpression("__proto__")).not.toThrow(); // parser allows id, verifier rejects unknown symbol
    expect(() => parseExpression("sin(1)")).toThrow(MathParseError);
    expect(() => parseExpression("min(1, 2, 3)")).toThrow(MathParseError);
    expect(() => parseExpression("((((((((((((((((((((((1))))))))))))))))))))))")).toThrow(
      MathParseError
    );
    expect(() => parseExpression("1 + ".repeat(100) + "1")).toThrow(MathParseError);

    // Realistic nested sigmoid/clamp ODE equations must NOT trigger false depth overflow
    expect(() =>
      parseExpression("clamp(base_rate * (1 - 0.5 * (1 + tanh(k * (x - thr)))), 0, 1)")
    ).not.toThrow();
  });
});

describe("RK4 Integrator Ground-Truth Accuracy", () => {
  it("matches exact analytical exponential growth S(t) = S0 * exp(r * t) within 1e-5", () => {
    const res = verifyModel({
      id: "exp-truth",
      title: "Exponential Growth Verification",
      summary: "Ground-truth analytical ODE benchmark.",
      domain: "Math",
      time_unit: "days",
      horizon: 10,
      dt: 0.1,
      primary_stock_id: "pop",
      stocks: [
        {
          id: "pop",
          label: "Population",
          unit: "units",
          initial: 10,
          min: 0,
          max: 10000,
          equation: "growth_rate * pop",
          description: "Exponentially growing stock.",
        },
        {
          id: "shadow",
          label: "Decay Mirror",
          unit: "units",
          initial: 100,
          min: 0,
          max: 1000,
          equation: "-decay_rate * shadow",
          description: "Exponentially decaying stock.",
        },
      ],
      parameters: [
        {
          id: "growth_rate",
          label: "Growth Rate",
          unit: "1/day",
          value: 0.2,
          min: 0.05,
          max: 0.5,
          step: 0.05,
          uncertainty_pct: 0.1,
          description: "Growth constant.",
        },
        {
          id: "decay_rate",
          label: "Decay Rate",
          unit: "1/day",
          value: 0.15,
          min: 0.05,
          max: 0.5,
          step: 0.05,
          uncertainty_pct: 0.1,
          description: "Decay constant.",
        },
      ],
      auxiliaries: [],
      feedback_loops: [
        {
          id: "R1",
          name: "Growth Loop",
          type: "reinforcing",
          nodes: ["pop", "growth_rate"],
          explanation: "Self-reinforcing exponential growth.",
        },
      ],
      assumptions: ["Constant rate."],
      known_limitations: ["Unbounded up to cap."],
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const exactPop = 10 * Math.exp(0.2 * 10);
    const exactDecay = 100 * Math.exp(-0.15 * 10);
    expect(res.baseline.metrics.pop.final).toBeCloseTo(exactPop, 4);
    expect(res.baseline.metrics.shadow.final).toBeCloseTo(exactDecay, 4);

    // Check deterministic polarity inference
    const popSelfEdge = res.derivedEdges.find((e) => e.source === "pop" && e.target === "pop");
    const shadowSelfEdge = res.derivedEdges.find(
      (e) => e.source === "shadow" && e.target === "shadow"
    );
    expect(popSelfEdge?.polarity).toBe("+");
    expect(shadowSelfEdge?.polarity).toBe("-");
  });
});

describe("Verifier Safety, Cycle & Dead-Slider Detection", () => {
  const baseModel = PRESET_SCENARIOS[0].model;

  it("rejects circular auxiliary dependencies", () => {
    const cyclic = {
      ...baseModel,
      auxiliaries: [
        ...baseModel.auxiliaries,
        { id: "aux_a", label: "A", unit: "u", equation: "aux_b + 1", description: "Cycle A" },
        { id: "aux_b", label: "B", unit: "u", equation: "aux_a + 1", description: "Cycle B" },
      ],
    };
    const res = verifyModel(cyclic, { postPatch: true });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.some((e) => e.toLowerCase().includes("circular"))).toBe(true);
    }
  });

  it("rejects dead sliders (unreferenced parameters)", () => {
    const dead = {
      ...baseModel,
      parameters: [
        ...baseModel.parameters,
        {
          id: "unused_knob",
          label: "Unused",
          unit: "u",
          value: 5,
          min: 0,
          max: 10,
          step: 1,
          uncertainty_pct: 0.1,
          description: "Not referenced anywhere.",
        },
      ],
    };
    const res = verifyModel(dead, { postPatch: true });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.some((e) => e.includes("Dead slider"))).toBe(true);
    }
  });

  it("rejects reserved symbol collisions (e.g. stock named 't')", () => {
    const bad = {
      ...baseModel,
      stocks: [{ ...baseModel.stocks[0], id: "t" }, ...baseModel.stocks.slice(1)],
    };
    const res = verifyModel(bad);
    expect(res.ok).toBe(false);
  });

  it("strips ghost feedback loops and derives true reinforcing/balancing cycle polarity from AST edges", () => {
    const withGhost = {
      id: "cycle-check",
      title: "Cycle Verification Model",
      summary: "Tests deterministic AST cycle verification and ghost loop stripping.",
      domain: "Systems",
      time_unit: "days",
      horizon: 20,
      dt: 0.5,
      primary_stock_id: "prey",
      stocks: [
        {
          id: "prey",
          label: "Prey",
          unit: "count",
          initial: 50,
          min: 0,
          max: 500,
          equation: "birth_rate * prey - predation_rate * prey * pred",
          description: "Prey population.",
        },
        {
          id: "pred",
          label: "Predator",
          unit: "count",
          initial: 10,
          min: 0,
          max: 200,
          equation: "conversion * prey * pred - death_rate * pred",
          description: "Predator population.",
        },
      ],
      parameters: [
        { id: "birth_rate", label: "Birth", unit: "1/d", value: 0.2, min: 0.05, max: 0.5, step: 0.05, uncertainty_pct: 0.1, description: "Prey birth." },
        { id: "predation_rate", label: "Predation", unit: "1/d", value: 0.01, min: 0.002, max: 0.05, step: 0.002, uncertainty_pct: 0.1, description: "Predation." },
        { id: "conversion", label: "Conversion", unit: "1/d", value: 0.005, min: 0.001, max: 0.02, step: 0.001, uncertainty_pct: 0.1, description: "Conversion." },
        { id: "death_rate", label: "Death", unit: "1/d", value: 0.15, min: 0.05, max: 0.4, step: 0.05, uncertainty_pct: 0.1, description: "Predator death." },
      ],
      auxiliaries: [],
      feedback_loops: [
        {
          id: "R_GHOST",
          name: "Fake non-existent loop",
          type: "reinforcing" as const,
          nodes: ["birth_rate", "death_rate"],
          explanation: "Parameters cannot form a dynamic cycle.",
        },
        {
          id: "R_WRONG_SIGN",
          name: "Predator-Prey Cycle",
          type: "reinforcing" as const, // intentionally mislabeled! prey->pred (+) and pred->prey (-) => balancing!
          nodes: ["prey", "pred"],
          explanation: "Predator-prey balancing oscillation.",
        },
      ],
      assumptions: ["Lotka-Volterra dynamics."],
      known_limitations: ["Continuous approximation."],
    };

    const res = verifyModel(withGhost);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.warnings.some((w) => w.includes("ghost feedback loop"))).toBe(true);
    expect(res.model.feedback_loops.length).toBe(1);
    expect(res.model.feedback_loops[0].id).toBe("R_WRONG_SIGN");
    expect(res.model.feedback_loops[0].type).toBe("balancing");

    // Re-verifying the sanitized model must still pass schema validation cleanly
    const reverified = verifyModel(res.model);
    expect(reverified.ok).toBe(true);
  });

  it("detects neutral ('0') edge polarity and stiff sign-flip oscillation warnings", () => {
    const stiffAndNeutral = {
      id: "stiff-neutral",
      title: "Stiff & Neutral Edge Test",
      summary: "Verifies neutral derivative detection and stiff oscillation warning.",
      domain: "Math",
      time_unit: "days",
      horizon: 30,
      dt: 1.0,
      primary_stock_id: "osc",
      stocks: [
        {
          id: "osc",
          label: "Oscillator",
          unit: "u",
          initial: 80,
          min: 0,
          max: 100,
          // Huge negative feedback gain causes RK4 step-to-step overshoots at dt=1.0
          equation: "-k_stiff * (osc - 50) + 0 * flat_param",
          description: "Over-stiff restoring stock.",
        },
        {
          id: "anchor",
          label: "Anchor",
          unit: "u",
          initial: 10,
          min: 0,
          max: 100,
          equation: "0.05 * osc",
          description: "Passive observer stock.",
        },
      ],
      parameters: [
        { id: "k_stiff", label: "Stiffness", unit: "1/d", value: 4.2, min: 0.5, max: 6.0, step: 0.5, uncertainty_pct: 0.1, description: "Restoring gain." },
        { id: "flat_param", label: "Flat Param", unit: "u", value: 1, min: 0, max: 10, step: 1, uncertainty_pct: 0.1, description: "Multiplied by zero." },
      ],
      auxiliaries: [],
      feedback_loops: [
        {
          id: "B1",
          name: "Stiff damping",
          type: "balancing" as const,
          nodes: ["osc"],
          explanation: "Self-damping stock.",
        },
      ],
      assumptions: ["Stiff synthetic test."],
      known_limitations: ["Large step dt=1.0."],
    };

    const res = verifyModel(stiffAndNeutral);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const neutralEdge = res.derivedEdges.find((e) => e.source === "flat_param" && e.target === "osc");
    expect(neutralEdge?.polarity).toBe("0");
    expect(res.warnings.some((w) => w.includes("rapid step-to-step oscillation"))).toBe(true);
  });
});

describe("Deterministic Browser Policy Optimizer & Target-Stock Divergence", () => {
  it("optimizes primary stock deterministically within bounds and improves outcome", () => {
    const preset = PRESET_SCENARIOS[0];
    const verified = verifyModel(preset.model);
    expect(verified.ok).toBe(true);
    if (!verified.ok) return;

    const opt1 = optimizePolicy(verified.compiled, {}, {
      stockId: preset.model.primary_stock_id,
      goal: "maximize",
      metric: "final",
    });
    const opt2 = optimizePolicy(verified.compiled, {}, {
      stockId: preset.model.primary_stock_id,
      goal: "maximize",
      metric: "final",
    });

    expect(opt1.overrides).toEqual(opt2.overrides);
    expect(opt1.bestOutcome).toBeGreaterThanOrEqual(opt1.baseOutcome);
    expect(opt1.evaluations).toBeGreaterThan(100);
    for (const p of preset.model.parameters) {
      const val = opt1.overrides[p.id];
      expect(val).toBeGreaterThanOrEqual(p.min - 1e-6);
      expect(val).toBeLessThanOrEqual(p.max + 1e-6);
    }

    // Verify summarizeDivergence respects custom non-primary targetStockId
    const secondStock = preset.model.stocks[1];
    const intRes = runDeterministic(verified.compiled, opt1.overrides);
    const div = summarizeDivergence(
      preset.model,
      verified.baseline,
      intRes,
      opt1.overrides,
      secondStock.id
    );
    expect(div.primaryStockId).toBe(secondStock.id);
    expect(div.primaryLabel).toBe(secondStock.label);
  });

  it("preserves full precision on ultra-narrow sliders (step < 1e-6) without collapsing candidates", () => {
    const narrowModel = {
      id: "narrow-slider",
      title: "Narrow Slider Precision",
      summary: "Tests optimizer precision for tiny parameter step sizes.",
      domain: "Math",
      time_unit: "days",
      horizon: 10,
      dt: 1.0,
      primary_stock_id: "stock_y",
      stocks: [
        { id: "stock_y", label: "Stock Y", unit: "u", initial: 1, min: 0, max: 100, equation: "1e7 * tiny_k", description: "Linear growth." },
        { id: "stock_z", label: "Stock Z", unit: "u", initial: 1, min: 0, max: 100, equation: "z_rate", description: "Observer." },
      ],
      parameters: [
        { id: "tiny_k", label: "Tiny K", unit: "1/d", value: 5e-8, min: 1e-8, max: 1e-7, step: 1e-8, uncertainty_pct: 0.1, description: "Tiny gain." },
        { id: "dummy_p", label: "Scale", unit: "1", value: 1, min: 0.5, max: 1.5, step: 0.1, uncertainty_pct: 0.1, description: "Used in Z." },
      ],
      auxiliaries: [
        { id: "z_rate", label: "Z Rate", unit: "u/d", equation: "dummy_p * 0.1 * stock_y", description: "Scaled Z." },
      ],
      feedback_loops: [],
      assumptions: ["Synthetic precision test."],
      known_limitations: ["None."],
    };
    const verified = verifyModel(narrowModel);
    expect(verified.ok).toBe(true);
    if (!verified.ok) return;

    const opt = optimizePolicy(verified.compiled, {}, { stockId: "stock_y", goal: "maximize", metric: "final" });
    expect(opt.overrides.tiny_k).toBeCloseTo(1e-7, 10);
    expect(opt.bestOutcome).toBeGreaterThan(opt.baseOutcome + 4);
  });

  it("integrates exact non-integer horizons (e.g., horizon=5.2, dt=1.0) through the full horizon", () => {
    const fracModel = {
      id: "frac-horizon",
      title: "Non-Integer Horizon Check",
      summary: "Verifies final partial RK4 step reaches exact horizon.",
      domain: "Math",
      time_unit: "days",
      horizon: 5.2,
      dt: 1.0,
      primary_stock_id: "stock_s",
      stocks: [
        { id: "stock_s", label: "Stock S", unit: "u", initial: 0, min: 0, max: 100, equation: "rate_s", description: "Constant inflow." },
        { id: "stock_w", label: "Stock W", unit: "u", initial: 1, min: 0, max: 100, equation: "rate_w * 0.1", description: "Companion." },
      ],
      parameters: [
        { id: "rate_s", label: "Rate S", unit: "u/d", value: 2, min: 1, max: 5, step: 0.5, uncertainty_pct: 0.1, description: "Rate S." },
        { id: "rate_w", label: "Rate W", unit: "u/d", value: 1, min: 0.5, max: 2, step: 0.5, uncertainty_pct: 0.1, description: "Rate W." },
      ],
      auxiliaries: [],
      feedback_loops: [],
      assumptions: ["Constant rate."],
      known_limitations: ["None."],
    };
    const verified = verifyModel(fracModel);
    expect(verified.ok).toBe(true);
    if (!verified.ok) return;

    expect(verified.baseline.times[verified.baseline.times.length - 1]).toBeCloseTo(5.2, 6);
    expect(verified.baseline.metrics.stock_s.final).toBeCloseTo(10.4, 5);
  });

  it("satisfies verifyModel self-consistency on 10-node expanded loops and rejects unknown/no-op patches", () => {
    // 5 stocks + 5 auxiliaries forming a 10-node closed ring: s1->a1->s2->a2->s3->a3->s4->a4->s5->a5->s1
    const ringModel = {
      id: "ring-10",
      title: "10-Node Expanded Cycle Test",
      summary: "Ensures verified expanded loops always pass schema re-verification.",
      domain: "Systems",
      time_unit: "days",
      horizon: 10,
      dt: 0.5,
      primary_stock_id: "s1",
      stocks: [
        { id: "s1", label: "S1", unit: "u", initial: 10, min: 0, max: 500, equation: "k1 * a5 - 0.1 * s1", description: "S1" },
        { id: "s2", label: "S2", unit: "u", initial: 10, min: 0, max: 500, equation: "k2 * a1 - 0.1 * s2", description: "S2" },
        { id: "s3", label: "S3", unit: "u", initial: 10, min: 0, max: 500, equation: "a2 - 0.1 * s3", description: "S3" },
        { id: "s4", label: "S4", unit: "u", initial: 10, min: 0, max: 500, equation: "a3 - 0.1 * s4", description: "S4" },
        { id: "s5", label: "S5", unit: "u", initial: 10, min: 0, max: 500, equation: "a4 - 0.1 * s5", description: "S5" },
      ],
      parameters: [
        { id: "k1", label: "K1", unit: "1/d", value: 0.5, min: 0.1, max: 1, step: 0.1, uncertainty_pct: 0.1, description: "K1" },
        { id: "k2", label: "K2", unit: "1/d", value: 0.5, min: 0.1, max: 1, step: 0.1, uncertainty_pct: 0.1, description: "K2" },
      ],
      auxiliaries: [
        { id: "a1", label: "A1", unit: "u", equation: "0.5 * s1", description: "A1" },
        { id: "a2", label: "A2", unit: "u", equation: "0.5 * s2", description: "A2" },
        { id: "a3", label: "A3", unit: "u", equation: "0.5 * s3", description: "A3" },
        { id: "a4", label: "A4", unit: "u", equation: "0.5 * s4", description: "A4" },
        { id: "a5", label: "A5", unit: "u", equation: "0.5 * s5", description: "A5" },
      ],
      feedback_loops: [
        { id: "R_RING", name: "Full 5-Stock Ring", type: "reinforcing" as const, nodes: ["s1", "s2", "s3", "s4", "s5"], explanation: "Full ring." },
      ],
      assumptions: ["Ring dynamics."],
      known_limitations: ["Synthetic."],
    };

    const first = verifyModel(ringModel);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.model.feedback_loops[0].nodes.length).toBe(10);

    // Second pass (what frontend runs) MUST also succeed!
    const second = verifyModel(first.model, { postPatch: true });
    expect(second.ok).toBe(true);

    // Reject unknown update_equations target
    const badTarget = applyVerifiedPatches(first.model, [
      {
        add_parameters: [],
        add_auxiliaries: [],
        update_equations: { nonexistent_var: "s1 + 1" },
        update_bounds: {},
        add_feedback_loops: [],
      },
    ]);
    expect(badTarget.ok).toBe(false);

    // Reject zero-change no-op patch repeating identical equation
    const noOp = applyVerifiedPatches(first.model, [
      {
        add_parameters: [],
        add_auxiliaries: [],
        update_equations: { s1: first.model.stocks[0].equation },
        update_bounds: {},
        add_feedback_loops: [],
      },
    ]);
    expect(noOp.ok).toBe(false);
  });
});

describe("Flagship Presets, Monte Carlo, Sensitivity & Patch Composition", () => {
  for (const preset of PRESET_SCENARIOS) {
    it(`verifies preset '${preset.id}', Monte Carlo determinism, Tornado, and all Red-Team patches`, () => {
      const verified = verifyModel(preset.model, { rejectAllFlatlines: true });
      expect(verified.ok).toBe(true);
      if (!verified.ok) return;

      // Deterministic Monte Carlo ordering & reproducibility
      const mc1 = runMonteCarlo(verified.compiled, undefined, 48, 42);
      const mc2 = runMonteCarlo(verified.compiled, undefined, 48, 42);
      const env1 = mc1.envelopes[preset.model.primary_stock_id];
      const env2 = mc2.envelopes[preset.model.primary_stock_id];
      expect(env1.p50).toEqual(env2.p50);
      for (let i = 0; i < env1.p50.length; i++) {
        expect(env1.p10[i]).toBeLessThanOrEqual(env1.p50[i] + 1e-9);
        expect(env1.p50[i]).toBeLessThanOrEqual(env1.p90[i] + 1e-9);
      }

      // Sensitivity Tornado ranks all parameters cleanly
      const sens = runSensitivity(verified.compiled);
      expect(sens.bars.length).toBe(preset.model.parameters.length);
      expect(sens.bars[0].swing).toBeGreaterThan(0);

      // Divergence insight updates cleanly on intervention
      const firstParam = preset.model.parameters[0];
      const overrides = { [firstParam.id]: firstParam.max };
      const intervention = runDeterministic(verified.compiled, overrides);
      const insight = summarizeDivergence(preset.model, verified.baseline, intervention, overrides);
      expect(insight.changedLevers.length).toBe(1);

      // Verify every single Red-Team patch individually AND composed together
      const patches = preset.critiques
        .map((c) => c.patch)
        .filter((p): p is NonNullable<typeof p> => Boolean(p));
      expect(patches.length).toBeGreaterThan(0);

      for (const patch of patches) {
        const patchedSingle = applyVerifiedPatches(preset.model, [patch]);
        expect(patchedSingle.ok).toBe(true);
      }

      const patchedAll = applyVerifiedPatches(preset.model, patches);
      expect(patchedAll.ok).toBe(true);
    });
  }

  for (const liveW of LIVE_COMPILED_WORLDS) {
    it(`verifies live AI-compiled showcase world '${liveW.id}' and its Red-Team patches`, () => {
      const verified = verifyModel(liveW.model, { postPatch: false });
      expect(verified.ok).toBe(true);
      const patches = liveW.critiques
        .map((c) => c.patch)
        .filter((p): p is NonNullable<typeof p> => Boolean(p));
      for (const patch of patches) {
        const res = applyVerifiedPatches(liveW.model, [patch]);
        expect(res.ok).toBe(true);
      }
    });
  }
});
