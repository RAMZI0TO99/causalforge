import { z } from "zod";

export const ID_REGEX = /^[a-z][a-z0-9_]{1,30}$/;

export const RESERVED_IDS = new Set([
  "t",
  "min",
  "max",
  "clamp",
  "abs",
  "sqrt",
  "exp",
  "log",
  "tanh",
]);

const finiteNum = z.number().finite().min(-1e12).max(1e12);
const identifierSchema = z
  .string()
  .regex(ID_REGEX, "Identifier must be lowercase snake_case (2-31 chars, starting with a letter)")
  .refine((id) => !RESERVED_IDS.has(id), "Identifier conflicts with reserved symbol or math function");

export const StockSchema = z
  .object({
    id: identifierSchema,
    label: z.string().min(1).max(60),
    unit: z.string().min(1).max(48),
    initial: finiteNum,
    min: finiteNum,
    max: finiteNum,
    equation: z.string().min(1).max(300),
    description: z.string().min(1).max(240),
  })
  .refine((s) => s.min < s.max, { message: "Stock min must be strictly less than max" })
  .refine((s) => s.initial >= s.min && s.initial <= s.max, {
    message: "Stock initial value must lie within [min, max]",
  });

export const ParameterSchema = z
  .object({
    id: identifierSchema,
    label: z.string().min(1).max(60),
    unit: z.string().min(1).max(48),
    value: finiteNum,
    min: finiteNum,
    max: finiteNum,
    step: z.number().finite().positive(),
    uncertainty_pct: z.number().finite().min(0.02).max(0.35).default(0.12),
    description: z.string().min(1).max(240),
  })
  .refine((p) => p.min < p.max, { message: "Parameter min must be strictly less than max" })
  .refine((p) => p.value >= p.min && p.value <= p.max, {
    message: "Parameter default value must lie within [min, max]",
  });

export const AuxiliarySchema = z.object({
  id: identifierSchema,
  label: z.string().min(1).max(60),
  unit: z.string().min(1).max(48),
  equation: z.string().min(1).max(300),
  description: z.string().min(1).max(240),
});

export const FeedbackLoopSchema = z.object({
  id: z.string().min(1).max(48),
  name: z.string().min(1).max(80),
  type: z.enum(["reinforcing", "balancing"]),
  nodes: z.array(z.string().min(1).max(32)).min(1).max(20),
  explanation: z.string().min(1).max(280),
});

export const EdgeRationaleSchema = z.object({
  source: z.string().min(1).max(32),
  target: z.string().min(1).max(32),
  rationale: z.string().min(1).max(200),
});

export const CausalModelSchema = z.object({
  id: z.string().min(1).max(64),
  title: z.string().min(2).max(90),
  summary: z.string().min(5).max(360),
  domain: z.string().min(2).max(40),
  time_unit: z.string().min(1).max(24),
  horizon: z.number().finite().min(5).max(365),
  dt: z.number().finite().min(0.1).max(1.0),
  primary_stock_id: identifierSchema,
  stocks: z.array(StockSchema).min(2).max(6),
  parameters: z.array(ParameterSchema).min(2).max(12),
  auxiliaries: z.array(AuxiliarySchema).max(14).default([]),
  feedback_loops: z.array(FeedbackLoopSchema).min(0).max(6),
  edge_rationales: z.array(EdgeRationaleSchema).max(40).optional().default([]),
  assumptions: z.array(z.string().min(2).max(240)).min(1).max(8),
  known_limitations: z.array(z.string().min(2).max(240)).min(1).max(8),
});

export const ModelPatchSchema = z.object({
  add_parameters: z.array(ParameterSchema).max(3).optional().default([]),
  add_auxiliaries: z.array(AuxiliarySchema).max(3).optional().default([]),
  update_equations: z.record(identifierSchema, z.string().min(1).max(300)).optional().default({}),
  update_bounds: z
    .record(
      identifierSchema,
      z.object({
        min: finiteNum.optional(),
        max: finiteNum.optional(),
      })
    )
    .optional()
    .default({}),
  add_feedback_loops: z.array(FeedbackLoopSchema).max(2).optional().default([]),
});

export const CritiqueSchema = z.object({
  id: z.string().min(1).max(64),
  severity: z.enum(["high", "medium", "low"]),
  category: z.enum([
    "missing_feedback_loop",
    "unrealistic_assumption",
    "boundary_failure",
    "delay_or_unit_gap",
  ]),
  title: z.string().min(3).max(140),
  explanation: z.string().min(10).max(700),
  failure_scenario: z.string().min(5).max(420),
  patch_summary: z.string().max(320).optional().nullable(),
  patch: ModelPatchSchema.optional().nullable(),
});

export type Stock = z.infer<typeof StockSchema>;
export type Parameter = z.infer<typeof ParameterSchema>;
export type Auxiliary = z.infer<typeof AuxiliarySchema>;
export type FeedbackLoop = z.infer<typeof FeedbackLoopSchema>;
export type CausalModel = z.infer<typeof CausalModelSchema>;
export type ModelPatch = z.infer<typeof ModelPatchSchema>;
export type Critique = z.infer<typeof CritiqueSchema>;

export interface DerivedEdge {
  source: string;
  target: string;
  sourceKind: "stock" | "auxiliary" | "parameter";
  targetKind: "stock" | "auxiliary";
  polarity: "+" | "-" | "0";
  strength: number;
  rationale: string;
}

export interface PipelineTelemetry {
  architectModel: string;
  criticModel?: string;
  repairAttempts: number;
  repairDiagnostics?: string[];
  criticRepairAttempts?: number;
  verifiedPatches?: number;
  strippedInvalidPatches?: number;
  latencyMs: number;
  criticLatencyMs?: number;
  cached: boolean;
  source: "live" | "preset" | "recorded_live" | "cache";
  warnings: string[];
}
