import {
  compileToRpn,
  evalRpn,
  extractIdentifiers,
  MathParseError,
  parseExpression,
  type EvalCounters,
  type ExprNode,
  type RpnProgram,
} from "./math.ts";
import {
  CausalModelSchema,
  RESERVED_IDS,
  type Auxiliary,
  type CausalModel,
  type DerivedEdge,
} from "./schema.ts";
import {
  runDeterministic,
  type CompiledModel,
  type DeterministicResult,
} from "./simulator.ts";

export interface VerifyOptions {
  postPatch?: boolean;
  rejectAllFlatlines?: boolean;
}

export type VerifyResult =
  | {
      ok: true;
      model: CausalModel;
      compiled: CompiledModel;
      baseline: DeterministicResult;
      derivedEdges: DerivedEdge[];
      warnings: string[];
    }
  | {
      ok: false;
      errors: string[];
    };

function topologicalSortAux(
  auxList: Auxiliary[],
  auxDeps: Map<string, Set<string>>
): { ok: true; ordered: Auxiliary[] } | { ok: false; error: string } {
  const auxIds = new Set(auxList.map((a) => a.id));
  const byId = new Map(auxList.map((a) => [a.id, a]));
  const state = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=done
  const ordered: Auxiliary[] = [];

  function visit(id: string, stack: string[]): string | null {
    const st = state.get(id) ?? 0;
    if (st === 1) {
      const cycleStart = stack.indexOf(id);
      return [...stack.slice(cycleStart), id].join(" -> ");
    }
    if (st === 2) return null;
    state.set(id, 1);
    const deps = auxDeps.get(id) ?? new Set<string>();
    for (const dep of deps) {
      if (auxIds.has(dep)) {
        const cyc = visit(dep, [...stack, id]);
        if (cyc) return cyc;
      }
    }
    state.set(id, 2);
    ordered.push(byId.get(id)!);
    return null;
  }

  for (const a of auxList) {
    const cyc = visit(a.id, []);
    if (cyc) {
      return { ok: false, error: `Circular auxiliary dependency detected: ${cyc}` };
    }
  }
  return { ok: true, ordered };
}

function inferPolarity(
  program: RpnProgram,
  baseRegs: Float64Array,
  midRegs: Float64Array,
  sourceReg: number,
  epsScale: number
): { polarity: "+" | "-"; strength: number } {
  const counters: EvalCounters = { divisionGuards: 0, domainGuards: 0 };
  const probe = (regs: Float64Array): number => {
    const saved = regs[sourceReg];
    const h = Math.max(1e-4, Math.abs(saved) * 0.02, epsScale * 0.01);
    regs[sourceReg] = saved + h;
    const plus = evalRpn(program, regs, counters);
    regs[sourceReg] = saved - h;
    const minus = evalRpn(program, regs, counters);
    regs[sourceReg] = saved;
    return (plus - minus) / (2 * h);
  };

  let deriv = probe(midRegs);
  if (Math.abs(deriv) < 1e-9) {
    deriv = probe(baseRegs);
  }
  return {
    polarity: deriv < 0 ? "-" : "+",
    strength: Math.abs(deriv),
  };
}

export function verifyModel(raw: unknown, options: VerifyOptions = {}): VerifyResult {
  const parsed = CausalModelSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map(
        (iss) => `${iss.path.join(".") || "model"}: ${iss.message}`
      ),
    };
  }

  const model = parsed.data;
  const errors: string[] = [];
  const warnings: string[] = [];

  // Enforce Architect vs Post-Patch array caps
  const maxStocks = options.postPatch ? 6 : 5;
  const maxParams = options.postPatch ? 12 : 9;
  const maxAux = options.postPatch ? 14 : 10;
  const maxLoops = options.postPatch ? 6 : 4;
  if (model.stocks.length > maxStocks) {
    errors.push(`Too many stocks (${model.stocks.length}); max allowed is ${maxStocks}`);
  }
  if (model.parameters.length > maxParams) {
    errors.push(`Too many parameters (${model.parameters.length}); max allowed is ${maxParams}`);
  }
  if (model.auxiliaries.length > maxAux) {
    errors.push(`Too many auxiliaries (${model.auxiliaries.length}); max allowed is ${maxAux}`);
  }
  if (model.feedback_loops.length > maxLoops) {
    errors.push(`Too many feedback loops (${model.feedback_loops.length}); max allowed is ${maxLoops}`);
  }

  // Horizon / dt step cap
  const steps = Math.round(model.horizon / model.dt);
  if (steps < 5 || steps > 400) {
    errors.push(
      `horizon/dt yields ${steps} steps; must be between 5 and 400 (increase dt or reduce horizon)`
    );
  }

  // Global unique ID check
  const seen = new Map<string, string>();
  const registerId = (id: string, kind: string) => {
    if (RESERVED_IDS.has(id)) {
      errors.push(`${kind} '${id}' uses a reserved identifier`);
      return;
    }
    if (seen.has(id)) {
      errors.push(`Duplicate identifier '${id}' used by both ${seen.get(id)} and ${kind}`);
      return;
    }
    seen.set(id, kind);
  };

  for (const s of model.stocks) registerId(s.id, "stock");
  for (const p of model.parameters) registerId(p.id, "parameter");
  for (const a of model.auxiliaries) registerId(a.id, "auxiliary");

  if (!model.stocks.some((s) => s.id === model.primary_stock_id)) {
    errors.push(`primary_stock_id '${model.primary_stock_id}' does not match any stock`);
  }

  if (errors.length > 0) return { ok: false, errors };

  const allowedSymbols = new Set<string>(["t", ...seen.keys()]);
  const auxAsts = new Map<string, ExprNode>();
  const auxDeps = new Map<string, Set<string>>();
  const stockAsts = new Map<string, ExprNode>();
  const stockDeps = new Map<string, Set<string>>();

  for (const aux of model.auxiliaries) {
    try {
      const ast = parseExpression(aux.equation);
      const deps = extractIdentifiers(ast);
      for (const d of deps) {
        if (!allowedSymbols.has(d)) {
          errors.push(`Auxiliary '${aux.id}' references unknown symbol '${d}'`);
        }
      }
      auxAsts.set(aux.id, ast);
      auxDeps.set(aux.id, deps);
    } catch (err) {
      const msg = err instanceof MathParseError ? err.message : String(err);
      errors.push(`Auxiliary '${aux.id}' equation error: ${msg}`);
    }
  }

  for (const st of model.stocks) {
    try {
      const ast = parseExpression(st.equation);
      const deps = extractIdentifiers(ast);
      for (const d of deps) {
        if (!allowedSymbols.has(d)) {
          errors.push(`Stock '${st.id}' equation references unknown symbol '${d}'`);
        }
      }
      stockAsts.set(st.id, ast);
      stockDeps.set(st.id, deps);
    } catch (err) {
      const msg = err instanceof MathParseError ? err.message : String(err);
      errors.push(`Stock '${st.id}' equation error: ${msg}`);
    }
  }

  if (errors.length > 0) return { ok: false, errors };

  // Topological sort for auxiliaries (detect cycles)
  const topoRes = topologicalSortAux(model.auxiliaries, auxDeps);
  if (!topoRes.ok) {
    return { ok: false, errors: [topoRes.error] };
  }
  const topoAux = topoRes.ordered;

  // Active-Lever Check: ensure every parameter reaches at least one stock equation
  const reachable = new Set<string>();
  const queue: string[] = [];
  for (const st of model.stocks) {
    for (const d of stockDeps.get(st.id) ?? []) {
      if (!reachable.has(d)) {
        reachable.add(d);
        queue.push(d);
      }
    }
  }
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (auxDeps.has(cur)) {
      for (const d of auxDeps.get(cur)!) {
        if (!reachable.has(d)) {
          reachable.add(d);
          queue.push(d);
        }
      }
    }
  }
  for (const p of model.parameters) {
    if (!reachable.has(p.id)) {
      errors.push(
        `Dead slider detected: parameter '${p.id}' is not referenced by any stock equation (directly or via auxiliaries)`
      );
    }
  }

  if (errors.length > 0) return { ok: false, errors };

  // Build register layout & compile flat RPN programs
  const symbolIndex = new Map<string, number>();
  symbolIndex.set("t", 0);
  const stockOffset = 1;
  model.stocks.forEach((s, idx) => symbolIndex.set(s.id, stockOffset + idx));
  const paramOffset = stockOffset + model.stocks.length;
  model.parameters.forEach((p, idx) => symbolIndex.set(p.id, paramOffset + idx));
  const auxOffset = paramOffset + model.parameters.length;
  topoAux.forEach((a, idx) => symbolIndex.set(a.id, auxOffset + idx));

  const auxPrograms = topoAux.map((a) => compileToRpn(auxAsts.get(a.id)!, symbolIndex));
  const stockPrograms = model.stocks.map((s) => compileToRpn(stockAsts.get(s.id)!, symbolIndex));

  const compiled: CompiledModel = {
    model,
    steps,
    dt: model.dt,
    symbolIndex,
    regCount: auxOffset + topoAux.length,
    stockOffset,
    paramOffset,
    auxOffset,
    topoAux,
    auxPrograms,
    stockPrograms,
    stockDeps,
    auxDeps,
  };

  // Run baseline RK4 smoke test
  const baseline = runDeterministic(compiled);
  for (const st of model.stocks) {
    const arr = baseline.series[st.id];
    if (arr.some((v) => !Number.isFinite(v))) {
      errors.push(`Stock '${st.id}' produced non-finite values (NaN/Infinity) during RK4 rollout`);
    }
  }
  if (errors.length > 0) return { ok: false, errors };

  const allFlat = model.stocks.every((s) => baseline.metrics[s.id].isFlatline);
  if (allFlat) {
    if (options.rejectAllFlatlines) {
      return {
        ok: false,
        errors: [
          "All stocks remain flat (zero change over horizon). Adjust equations or initial conditions so the system evolves meaningfully.",
        ],
      };
    }
    warnings.push("All stocks remain nearly constant under baseline parameters.");
  }

  if (baseline.divisionGuards > 0) {
    warnings.push(
      `Division-by-zero guard activated ${baseline.divisionGuards} time(s) during baseline simulation.`
    );
  }
  if (baseline.domainGuards > 0) {
    warnings.push(
      `Domain clamp (pow/exp/log/sqrt) activated ${baseline.domainGuards} time(s) during baseline simulation.`
    );
  }

  // Derive causal edges deterministically from AST dependencies + numerical finite-difference polarity
  const baseRegs = new Float64Array(compiled.regCount);
  const midRegs = new Float64Array(compiled.regCount);
  const midStep = Math.floor(steps / 3);
  baseRegs[0] = 0;
  midRegs[0] = baseline.times[midStep];
  model.stocks.forEach((s, idx) => {
    baseRegs[stockOffset + idx] = baseline.series[s.id][0];
    midRegs[stockOffset + idx] = baseline.series[s.id][midStep];
  });
  model.parameters.forEach((p, idx) => {
    baseRegs[paramOffset + idx] = p.value;
    midRegs[paramOffset + idx] = p.value;
  });
  topoAux.forEach((a, idx) => {
    baseRegs[auxOffset + idx] = baseline.auxSeries[a.id][0];
    midRegs[auxOffset + idx] = baseline.auxSeries[a.id][midStep];
  });

  const rationaleLookup = new Map<string, string>();
  for (const r of model.edge_rationales ?? []) {
    rationaleLookup.set(`${r.source}->${r.target}`, r.rationale);
  }

  const epsScaleById = new Map<string, number>();
  for (const s of model.stocks) epsScaleById.set(s.id, s.max - s.min);
  for (const p of model.parameters) epsScaleById.set(p.id, p.max - p.min);
  for (const a of topoAux) epsScaleById.set(a.id, 1);

  const kindOf = (id: string): "stock" | "auxiliary" | "parameter" =>
    (seen.get(id) as "stock" | "auxiliary" | "parameter") ?? "parameter";

  const derivedEdges: DerivedEdge[] = [];

  topoAux.forEach((aux, idx) => {
    const prog = auxPrograms[idx];
    for (const dep of auxDeps.get(aux.id) ?? []) {
      if (dep === "t" || dep === aux.id) continue;
      const { polarity, strength } = inferPolarity(
        prog,
        baseRegs,
        midRegs,
        symbolIndex.get(dep)!,
        epsScaleById.get(dep) ?? 1
      );
      derivedEdges.push({
        source: dep,
        target: aux.id,
        sourceKind: kindOf(dep),
        targetKind: "auxiliary",
        polarity,
        strength,
        rationale:
          rationaleLookup.get(`${dep}->${aux.id}`) ??
          `${dep} enters equation for ${aux.label}`,
      });
    }
  });

  model.stocks.forEach((st, idx) => {
    const prog = stockPrograms[idx];
    for (const dep of stockDeps.get(st.id) ?? []) {
      if (dep === "t") continue;
      const { polarity, strength } = inferPolarity(
        prog,
        baseRegs,
        midRegs,
        symbolIndex.get(dep)!,
        epsScaleById.get(dep) ?? 1
      );
      derivedEdges.push({
        source: dep,
        target: st.id,
        sourceKind: kindOf(dep),
        targetKind: "stock",
        polarity,
        strength,
        rationale:
          rationaleLookup.get(`${dep}->${st.id}`) ??
          `${dep} drives rate d(${st.id})/dt`,
      });
    }
  });

  // Sanitize feedback loop node references so invalid IDs don't break graph highlighting
  const validNodeIds = new Set(seen.keys());
  const cleanedLoops = model.feedback_loops
    .map((loop) => ({
      ...loop,
      nodes: loop.nodes.filter((n) => validNodeIds.has(n)),
    }))
    .filter((loop) => loop.nodes.length >= 2);

  const finalModel: CausalModel = {
    ...model,
    feedback_loops: cleanedLoops.length > 0 ? cleanedLoops : model.feedback_loops,
  };

  return {
    ok: true,
    model: finalModel,
    compiled: { ...compiled, model: finalModel },
    baseline,
    derivedEdges,
    warnings,
  };
}
