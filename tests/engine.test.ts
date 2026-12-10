import { describe, expect, it } from "vitest";
import {
  compileToRpn,
  evalRpn,
  MathParseError,
  parseExpression,
} from "../src/engine/math.ts";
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
