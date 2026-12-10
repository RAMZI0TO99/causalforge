import type { CausalModel, ModelPatch } from "./schema.ts";
import { verifyModel, type VerifyResult } from "./verifier.ts";

export interface ApplyPatchRawResult {
  model: CausalModel;
  errors: string[];
  changed: boolean;
}

export function applyPatchChecked(base: CausalModel, patch: ModelPatch): ApplyPatchRawResult {
  const errors: string[] = [];
  let changed = false;

  const stockIds = new Set(base.stocks.map((s) => s.id));
  const existingParamIds = new Set(base.parameters.map((p) => p.id));
  const existingAuxIds = new Set(base.auxiliaries.map((a) => a.id));
  const existingLoopIds = new Set(base.feedback_loops.map((l) => l.id));
  const allExistingSymbols = new Set([...stockIds, ...existingParamIds, ...existingAuxIds]);

  const addedParams = [];
  for (const p of patch.add_parameters ?? []) {
    if (allExistingSymbols.has(p.id)) {
      errors.push(`Patch add_parameters collides with existing identifier '${p.id}'`);
      continue;
    }
    addedParams.push(p);
    allExistingSymbols.add(p.id);
    changed = true;
  }

  const addedAux = [];
  for (const a of patch.add_auxiliaries ?? []) {
    if (allExistingSymbols.has(a.id)) {
      errors.push(`Patch add_auxiliaries collides with existing identifier '${a.id}'`);
      continue;
    }
    addedAux.push(a);
    allExistingSymbols.add(a.id);
    changed = true;
  }

  for (const targetId of Object.keys(patch.update_equations ?? {})) {
    if (!stockIds.has(targetId) && !existingAuxIds.has(targetId)) {
      errors.push(
        `Patch update_equations targets unknown variable '${targetId}' (must match an existing stock or auxiliary ID)`
      );
    }
  }

  for (const targetId of Object.keys(patch.update_bounds ?? {})) {
    if (!stockIds.has(targetId)) {
      errors.push(`Patch update_bounds targets unknown stock '${targetId}'`);
    }
  }

  const newAux = [
    ...base.auxiliaries.map((a) => {
      const updatedEq = patch.update_equations?.[a.id];
      if (updatedEq !== undefined && updatedEq.trim() !== a.equation.trim()) {
        changed = true;
        return { ...a, equation: updatedEq };
      }
      return a;
    }),
    ...addedAux,
  ];

  const newStocks = base.stocks.map((s) => {
    let next = { ...s };
    const updatedEq = patch.update_equations?.[s.id];
    if (updatedEq !== undefined && updatedEq.trim() !== s.equation.trim()) {
      changed = true;
      next.equation = updatedEq;
    }
    const b = patch.update_bounds?.[s.id];
    if (b) {
      if (b.min !== undefined && b.min !== next.min) {
        next.min = b.min;
        changed = true;
      }
      if (b.max !== undefined && b.max !== next.max) {
        next.max = b.max;
        changed = true;
      }
      if (next.min < next.max) {
        next.initial = Math.max(next.min, Math.min(next.max, next.initial));
      }
    }
    return next;
  });

  const addedLoops = (patch.add_feedback_loops ?? []).filter((l) => !existingLoopIds.has(l.id));
  if (addedLoops.length > 0) changed = true;

  const model: CausalModel = {
    ...base,
    stocks: newStocks,
    parameters: [...base.parameters, ...addedParams],
    auxiliaries: newAux,
    feedback_loops: [...base.feedback_loops, ...addedLoops],
  };

  return { model, errors, changed };
}

export function applyPatchRaw(base: CausalModel, patch: ModelPatch): CausalModel {
  return applyPatchChecked(base, patch).model;
}

export function applyVerifiedPatches(
  base: CausalModel,
  patches: ModelPatch[]
): VerifyResult {
  let current = base;
  for (const p of patches) {
    const res = applyPatchChecked(current, p);
    if (res.errors.length > 0) {
      return { ok: false, errors: res.errors };
    }
    if (!res.changed) {
      return {
        ok: false,
        errors: ["Patch produced no effective change to the model equations, bounds, or levers."],
      };
    }
    current = res.model;
  }
  return verifyModel(current, { postPatch: true });
}
