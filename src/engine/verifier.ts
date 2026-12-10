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
  type FeedbackLoop,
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
  const state = new Map<string, 0 | 1 | 2>();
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

function inferPolarityMultiPoint(
  program: RpnProgram,
  sampleRegs: Float64Array[],
  sourceReg: number,
  epsScale: number
): { polarity: "+" | "-" | "0"; strength: number } {
  const counters: EvalCounters = { divisionGuards: 0, domainGuards: 0 };
  let strongestDeriv = 0;

  for (const regs of sampleRegs) {
    const saved = regs[sourceReg];
    const h = Math.max(1e-4, Math.abs(saved) * 0.02, epsScale * 0.01);
    regs[sourceReg] = saved + h;
    const plus = evalRpn(program, regs, counters);
    regs[sourceReg] = saved - h;
    const minus = evalRpn(program, regs, counters);
    regs[sourceReg] = saved;
    const d = (plus - minus) / (2 * h);
    if (Math.abs(d) > Math.abs(strongestDeriv)) {
      strongestDeriv = d;
    }
  }

  if (Math.abs(strongestDeriv) < 1e-9) {
    return { polarity: "0", strength: 0 };
  }
  return {
    polarity: strongestDeriv < 0 ? "-" : "+",
    strength: Math.abs(strongestDeriv),
  };
}

/**
 * Find shortest directed path from `start` to `goal` (max length `maxHops`) in AST edge graph.
 */
function findShortPath(
  adj: Map<string, Array<{ to: string; polarity: "+" | "-" | "0" }>>,
  start: string,
  goal: string,
  maxHops = 3
): Array<{ from: string; to: string; polarity: "+" | "-" | "0" }> | null {
  if (start === goal) {
    const direct = (adj.get(start) ?? []).find((e) => e.to === goal);
    return direct ? [{ from: start, to: goal, polarity: direct.polarity }] : null;
  }
  const queue: Array<{
    node: string;
    path: Array<{ from: string; to: string; polarity: "+" | "-" | "0" }>;
  }> = [{ node: start, path: [] }];
  const visited = new Set<string>([start]);

  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur.path.length >= maxHops) continue;
    for (const edge of adj.get(cur.node) ?? []) {
      const nextPath = [...cur.path, { from: cur.node, to: edge.to, polarity: edge.polarity }];
      if (edge.to === goal) return nextPath;
      if (!visited.has(edge.to)) {
        visited.add(edge.to);
        queue.push({ node: edge.to, path: nextPath });
      }
    }
  }
  return null;
}

/**
 * Verify LLM-declared feedback loops against actual AST derivedEdges so ghost loops
 * never appear, and deterministically compute true reinforcing/balancing polarity.
 * If all declared loops are invalid ghosts, auto-extract up to 2 real elementary cycles.
 */
function verifyAndExtractLoops(
  model: CausalModel,
  derivedEdges: DerivedEdge[],
  warnings: string[]
): FeedbackLoop[] {
  const dynamicNodeIds = new Set<string>([
    ...model.stocks.map((s) => s.id),
    ...model.auxiliaries.map((a) => a.id),
  ]);
  const adj = new Map<string, Array<{ to: string; polarity: "+" | "-" | "0" }>>();
  for (const e of derivedEdges) {
    if (!dynamicNodeIds.has(e.source) || !dynamicNodeIds.has(e.target)) continue;
    if (e.polarity === "0") continue;
    const list = adj.get(e.source) ?? [];
    list.push({ to: e.target, polarity: e.polarity });
    adj.set(e.source, list);
  }

  const labelOf = new Map<string, string>();
  for (const s of model.stocks) labelOf.set(s.id, s.label);
  for (const a of model.auxiliaries) labelOf.set(a.id, a.label);

  const verifiedLoops: FeedbackLoop[] = [];
  let droppedGhosts = 0;

  for (const loop of model.feedback_loops) {
    const dynNodes = loop.nodes.filter((n) => dynamicNodeIds.has(n));
    if (dynNodes.length < 1) {
      droppedGhosts++;
      continue;
    }

    // Check if there is a real closed directed cycle passing through the declared nodes
    const fullCycleEdges: Array<{ from: string; to: string; polarity: "+" | "-" | "0" }> = [];
    let valid = true;

    if (dynNodes.length === 1) {
      const selfPath = findShortPath(adj, dynNodes[0], dynNodes[0], 1);
      if (selfPath) fullCycleEdges.push(...selfPath);
      else valid = false;
    } else {
      for (let i = 0; i < dynNodes.length; i++) {
        const a = dynNodes[i];
        const b = dynNodes[(i + 1) % dynNodes.length];
        const seg = findShortPath(adj, a, b, 2);
        if (!seg) {
          valid = false;
          break;
        }
        fullCycleEdges.push(...seg);
      }
      // Also try reverse order in case LLM listed nodes backwards
      if (!valid && dynNodes.length >= 2) {
        fullCycleEdges.length = 0;
        const rev = [...dynNodes].reverse();
        valid = true;
        for (let i = 0; i < rev.length; i++) {
          const a = rev[i];
          const b = rev[(i + 1) % rev.length];
          const seg = findShortPath(adj, a, b, 2);
          if (!seg) {
            valid = false;
            break;
          }
          fullCycleEdges.push(...seg);
        }
      }
    }

    if (!valid || fullCycleEdges.length === 0) {
      droppedGhosts++;
      continue;
    }

    // Deduplicate ordered node list from verified AST cycle & compute true polarity parity
    const verifiedNodeSet: string[] = [];
    let negCount = 0;
    for (const e of fullCycleEdges) {
      if (!verifiedNodeSet.includes(e.from)) verifiedNodeSet.push(e.from);
      if (!verifiedNodeSet.includes(e.to)) verifiedNodeSet.push(e.to);
      if (e.polarity === "-") negCount++;
    }
    if (verifiedNodeSet.length > 20) {
      droppedGhosts++;
      continue;
    }
    const trueType: "reinforcing" | "balancing" =
      negCount % 2 === 1 ? "balancing" : "reinforcing";

    verifiedLoops.push({
      ...loop,
      type: trueType,
      nodes: verifiedNodeSet,
    });
  }

  if (droppedGhosts > 0) {
    warnings.push(
      `Removed ${droppedGhosts} unverified ghost feedback loop(s) that did not correspond to real directed AST equation cycles.`
    );
  }

  if (verifiedLoops.length > 0) return verifiedLoops;

  // Auto-discover up to 2 real elementary cycles directly from AST edges
  const discovered: FeedbackLoop[] = [];
  const seenSig = new Set<string>();

  for (const st of model.stocks) {
    if (discovered.length >= 2) break;
    // Try shortest non-trivial cycle starting & ending at stock `st`
    const queue: Array<{
      node: string;
      nodes: string[];
      negCount: number;
    }> = [];
    for (const first of adj.get(st.id) ?? []) {
      if (first.to === st.id) {
        const sig = st.id;
        if (!seenSig.has(sig)) {
          seenSig.add(sig);
          const type = first.polarity === "-" ? "balancing" : "reinforcing";
          discovered.push({
            id: type === "reinforcing" ? `R${discovered.length + 1}` : `B${discovered.length + 1}`,
            name: `${st.label} self-${type === "reinforcing" ? "amplifying" : "damping"} loop`,
            type,
            nodes: [st.id],
            explanation: `Direct AST self-feedback loop on ${st.label} verified from its rate equation.`,
          });
        }
      } else {
        queue.push({
          node: first.to,
          nodes: [st.id, first.to],
          negCount: first.polarity === "-" ? 1 : 0,
        });
      }
    }

    while (queue.length > 0 && discovered.length < 2) {
      const cur = queue.shift()!;
      if (cur.nodes.length > 5) continue;
      for (const nxt of adj.get(cur.node) ?? []) {
        const nextNeg = cur.negCount + (nxt.polarity === "-" ? 1 : 0);
        if (nxt.to === st.id) {
          const sig = [...cur.nodes].sort().join("|");
          if (!seenSig.has(sig)) {
            seenSig.add(sig);
            const type = nextNeg % 2 === 1 ? "balancing" : "reinforcing";
            const names = cur.nodes.map((id) => labelOf.get(id) ?? id).join(" → ");
            discovered.push({
              id: type === "reinforcing" ? `R${discovered.length + 1}` : `B${discovered.length + 1}`,
              name: `${st.label} ${type} cycle`,
              type,
              nodes: cur.nodes,
              explanation: `Verified AST feedback cycle: ${names} → ${st.label}.`,
            });
          }
          break;
        }
        if (!cur.nodes.includes(nxt.to)) {
          queue.push({
            node: nxt.to,
            nodes: [...cur.nodes, nxt.to],
            negCount: nextNeg,
          });
        }
      }
    }
  }

  return discovered;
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

  const fullSteps = Math.floor(model.horizon / model.dt);
  const remainder = model.horizon - fullSteps * model.dt;
  const steps = fullSteps + (remainder > 1e-9 ? 1 : 0);
  if (steps < 5 || steps > 400) {
    errors.push(
      `horizon/dt yields ${steps} steps; must be between 5 and 400 (increase dt or reduce horizon)`
    );
  }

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

  const topoRes = topologicalSortAux(model.auxiliaries, auxDeps);
  if (!topoRes.ok) {
    return { ok: false, errors: [topoRes.error] };
  }
  const topoAux = topoRes.ordered;

  // Active-Lever Check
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

  const baseline = runDeterministic(compiled);
  for (const st of model.stocks) {
    const arr = baseline.series[st.id];
    if (arr.some((v) => !Number.isFinite(v))) {
      errors.push(`Stock '${st.id}' produced non-finite values (NaN/Infinity) during RK4 rollout`);
    }
  }
  if (errors.length > 0) return { ok: false, errors };

  // Detect stiff sign-flip oscillations (numerical instability masked by clamping)
  for (const st of model.stocks) {
    const arr = baseline.series[st.id];
    const range = st.max - st.min;
    let signFlips = 0;
    let prevSign = 0;
    for (let i = 1; i < arr.length; i++) {
      const diff = arr[i] - arr[i - 1];
      if (Math.abs(diff) > range * 0.02) {
        const sgn = diff > 0 ? 1 : -1;
        if (prevSign !== 0 && sgn !== prevSign) signFlips++;
        prevSign = sgn;
      }
    }
    if (arr.length > 10 && signFlips > arr.length * 0.45) {
      warnings.push(
        `Stock '${st.label}' shows rapid step-to-step oscillation (${signFlips} flips); ODE may be stiff for dt=${model.dt}.`
      );
    }
  }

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

  // Multi-point state snapshots for accurate finite-difference polarity derivation
  const sampleIndices = [0, Math.floor(steps * 0.25), Math.floor(steps * 0.5), Math.floor(steps * 0.75)];
  const sampleRegs = sampleIndices.map((idx) => {
    const regs = new Float64Array(compiled.regCount);
    regs[0] = baseline.times[idx];
    model.stocks.forEach((s, i) => {
      regs[stockOffset + i] = baseline.series[s.id][idx];
    });
    model.parameters.forEach((p, i) => {
      regs[paramOffset + i] = p.value;
    });
    topoAux.forEach((a, i) => {
      regs[auxOffset + i] = baseline.auxSeries[a.id][idx];
    });
    return regs;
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
      const { polarity, strength } = inferPolarityMultiPoint(
        prog,
        sampleRegs,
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
      const { polarity, strength } = inferPolarityMultiPoint(
        prog,
        sampleRegs,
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

  // Deterministically verify feedback loops against real AST directed cycles
  const verifiedLoops = verifyAndExtractLoops(model, derivedEdges, warnings);

  const finalModel: CausalModel = {
    ...model,
    feedback_loops: verifiedLoops,
  };

  // Self-consistency invariant: verified output must always satisfy CausalModelSchema on re-check
  const finalSchemaCheck = CausalModelSchema.safeParse(finalModel);
  if (!finalSchemaCheck.success) {
    return {
      ok: false,
      errors: finalSchemaCheck.error.issues.map(
        (iss) => `Post-verification schema mismatch at ${iss.path.join(".") || "model"}: ${iss.message}`
      ),
    };
  }

  return {
    ok: true,
    model: finalSchemaCheck.data,
    compiled: { ...compiled, model: finalSchemaCheck.data },
    baseline,
    derivedEdges,
    warnings,
  };
}
