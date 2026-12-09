import type { CausalModel, ModelPatch } from "./schema.ts";
import { verifyModel, type VerifyResult } from "./verifier.ts";

export function applyPatchRaw(base: CausalModel, patch: ModelPatch): CausalModel {
  const existingParamIds = new Set(base.parameters.map((p) => p.id));
  const existingAuxIds = new Set(base.auxiliaries.map((a) => a.id));
  const existingLoopIds = new Set(base.feedback_loops.map((l) => l.id));

  const newParams = [
    ...base.parameters,
    ...(patch.add_parameters ?? []).filter((p) => !existingParamIds.has(p.id)),
  ];

  const newAux = [
    ...base.auxiliaries.map((a) =>
      patch.update_equations && patch.update_equations[a.id]
        ? { ...a, equation: patch.update_equations[a.id] }
        : a
    ),
    ...(patch.add_auxiliaries ?? []).filter((a) => !existingAuxIds.has(a.id)),
  ];

  const newStocks = base.stocks.map((s) => {
    let next = { ...s };
    if (patch.update_equations && patch.update_equations[s.id]) {
      next.equation = patch.update_equations[s.id];
    }
    if (patch.update_bounds && patch.update_bounds[s.id]) {
      const b = patch.update_bounds[s.id];
      if (b.min !== undefined) next.min = b.min;
      if (b.max !== undefined) next.max = b.max;
      // Auto-clamp initial into updated bounds so patches don't spuriously fail
      if (next.min < next.max) {
        next.initial = Math.max(next.min, Math.min(next.max, next.initial));
      }
    }
    return next;
  });

  const newLoops = [
    ...base.feedback_loops,
    ...(patch.add_feedback_loops ?? []).filter((l) => !existingLoopIds.has(l.id)),
  ];

  return {
    ...base,
    stocks: newStocks,
    parameters: newParams,
    auxiliaries: newAux,
    feedback_loops: newLoops,
  };
}

export function applyVerifiedPatches(
  base: CausalModel,
  patches: ModelPatch[]
): VerifyResult {
  let current = base;
  for (const p of patches) {
    current = applyPatchRaw(current, p);
  }
  return verifyModel(current, { postPatch: true });
}
