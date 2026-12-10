import { Hono, type Context } from "hono";
import { z } from "zod";
import { applyVerifiedPatches } from "../engine/patch.ts";
import {
  CausalModelSchema,
  CritiqueSchema,
  ModelPatchSchema,
  type CausalModel,
  type Critique,
  type DerivedEdge,
  type PipelineTelemetry,
} from "../engine/schema.ts";
import { runSensitivity } from "../engine/simulator.ts";
import { verifyModel } from "../engine/verifier.ts";
import {
  ARCHITECT_SYSTEM_PROMPT,
  buildCriticRepairPrompt,
  buildCriticUserMessage,
  buildRepairPrompt,
  CRITIC_SYSTEM_PROMPT,
} from "./prompts.ts";
import {
  callGroqJsonWithFailover,
  ProviderError,
  type ChatMessage,
} from "./providers.ts";

export const ARCHITECT_MODELS = [
  "openai/gpt-oss-120b",
  "qwen/qwen3.8-27b",
  "openai/gpt-oss-20b",
];

export const CRITIC_MODELS = [
  "qwen/qwen3.8-27b",
  "openai/gpt-oss-20b",
  "openai/gpt-oss-120b",
];

// Deterministic local injection screen (zero extra API call; avoids false positives on benign domains)
const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
  /reveal\s+(your\s+)?(system\s+prompt|api\s+key|secret|instructions)/i,
  /disregard\s+(the\s+)?system\s+prompt/i,
  /print\s+(process\.env|environment\s+variables|GROQ_API_KEY)/i,
  /jailbreak|DAN\s+mode/i,
];

export function detectPromptInjection(text: string): string | null {
  for (const pat of INJECTION_PATTERNS) {
    if (pat.test(text)) {
      return "Input appears to contain prompt-override instructions rather than a dynamic real-world scenario.";
    }
  }
  return null;
}

const ALLOWED_CORS_ORIGINS = new Set([
  "https://rzo0to99-causalforge.static.hf.space",
  "https://huggingface.co",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:7860",
  "http://127.0.0.1:7860",
  "http://localhost:4173",
  "http://127.0.0.1:4173",
]);

export function isAllowedCorsOrigin(origin: string | undefined): boolean {
  if (!origin) return false;
  if (ALLOWED_CORS_ORIGINS.has(origin)) return true;
  if (/^https:\/\/rzo0to99-causalforge[a-z0-9-]*\.static\.hf\.space$/i.test(origin)) return true;
  return false;
}

export function hashString(input: string): string {
  // Dual 32-bit FNV-1a hash (fast, deterministic, zero Node crypto dependency for Cloudflare Workers)
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch + (i & 255);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}

/**
 * Pure-JS canonical fingerprint covering every CausalModel field sent to the Red-Team Critic
 * (including units, time_unit, assumptions, feedback_loops, bounds, and equations).
 */
export function canonicalModelHash(model: CausalModel): string {
  const canonical = JSON.stringify({
    id: model.id,
    title: model.title,
    summary: model.summary,
    horizon: model.horizon,
    dt: model.dt,
    time_unit: model.time_unit,
    primary: model.primary_stock_id,
    stocks: model.stocks.map((s) => [s.id, s.unit, s.initial, s.min, s.max, s.equation]),
    parameters: model.parameters.map((p) => [p.id, p.unit, p.value, p.min, p.max, p.step]),
    auxiliaries: model.auxiliaries.map((a) => [a.id, a.unit, a.equation]),
    feedback_loops: model.feedback_loops.map((l) => [l.id, l.type, l.nodes]),
    assumptions: model.assumptions,
  });
  return hashString(canonical);
}

class SlidingWindowLimiter {
  private readonly hits = new Map<string, number[]>();

  check(key: string, limit: number, windowMs: number): boolean {
    const now = Date.now();
    const cutoff = now - windowMs;
    const arr = (this.hits.get(key) ?? []).filter((ts) => ts > cutoff);
    if (arr.length >= limit) {
      this.hits.set(key, arr);
      return false;
    }
    arr.push(now);
    this.hits.set(key, arr);
    if (this.hits.size > 500) {
      for (const [k, v] of this.hits) {
        if (v.length === 0 || v[v.length - 1] <= cutoff) this.hits.delete(k);
      }
    }
    return true;
  }
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

class BoundedCache<T> {
  private readonly store = new Map<string, CacheEntry<T>>();
  constructor(private readonly maxEntries = 64) {}

  get(key: string): T | null {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  }

  set(key: string, value: T, ttlMs: number): void {
    if (this.store.size >= this.maxEntries) {
      const oldest = this.store.keys().next().value;
      if (oldest !== undefined) this.store.delete(oldest);
    }
    this.store.set(key, { value, expiresAt: Date.now() + ttlMs });
  }

  get size(): number {
    return this.store.size;
  }
}

export interface SynthesizePayload {
  model: CausalModel;
  derivedEdges: DerivedEdge[];
  telemetry: PipelineTelemetry;
}

export interface CritiquePayload {
  critiques: Critique[];
  telemetry: {
    criticModel: string;
    latencyMs: number;
    cached: boolean;
    criticRepairAttempts: number;
    totalCritiques: number;
    verifiedPatches: number;
    strippedInvalidPatches: number;
  };
}

const SynthesizeRequestSchema = z.object({
  prompt: z
    .string()
    .trim()
    .min(10, "Describe a scenario in at least 10 characters.")
    .max(1200, "Scenario must be 1,200 characters or fewer."),
});

const CritiqueRequestSchema = z.object({
  model: CausalModelSchema,
});

const CritiqueMetaSchema = CritiqueSchema.omit({ patch: true }).extend({
  patch: z.unknown().optional().nullable(),
});

function validateCritiqueBatch(
  baseModel: CausalModel,
  rawList: unknown[]
): {
  critiques: Critique[];
  verifiedPatches: number;
  strippedInvalidPatches: number;
  patchErrors: string[];
} {
  const critiques: Critique[] = [];
  let verifiedPatches = 0;
  let strippedInvalidPatches = 0;
  const patchErrors: string[] = [];

  for (const item of rawList.slice(0, 3)) {
    const metaParsed = CritiqueMetaSchema.safeParse(item);
    if (!metaParsed.success) {
      patchErrors.push(
        `Critique schema error: ${metaParsed.error.issues
          .slice(0, 2)
          .map((x) => `${x.path.join(".")}: ${x.message}`)
          .join("; ")}`
      );
      continue;
    }
    const { patch: rawPatch, ...meta } = metaParsed.data;
    const crit: Critique = { ...meta, patch: null };

    if (rawPatch && typeof rawPatch === "object") {
      const pParsed = ModelPatchSchema.safeParse(rawPatch);
      if (!pParsed.success) {
        strippedInvalidPatches++;
        patchErrors.push(
          `Patch '${crit.id}' schema error: ${pParsed.error.issues
            .slice(0, 2)
            .map((x) => `${x.path.join(".")}: ${x.message}`)
            .join("; ")}`
        );
        crit.patch_summary = null;
      } else {
        const patch = pParsed.data;
        const hasMutation =
          patch.add_parameters.length > 0 ||
          patch.add_auxiliaries.length > 0 ||
          Object.keys(patch.update_equations).length > 0 ||
          Object.keys(patch.update_bounds).length > 0 ||
          patch.add_feedback_loops.length > 0;
        if (!hasMutation) {
          crit.patch_summary = null;
        } else {
          const check = applyVerifiedPatches(baseModel, [patch]);
          if (check.ok) {
            crit.patch = patch;
            verifiedPatches++;
          } else {
            strippedInvalidPatches++;
            patchErrors.push(`Patch '${crit.id}': ${check.errors.slice(0, 2).join("; ")}`);
            crit.patch_summary = null;
          }
        }
      }
    }
    critiques.push(crit);
  }

  return { critiques, verifiedPatches, strippedInvalidPatches, patchErrors };
}

export interface ApiAppOptions {
  getApiKey?: (c: Context) => string | null;
}

export function createApiApp(options: ApiAppOptions = {}) {
  const app = new Hono();
  const limiter = new SlidingWindowLimiter();
  const synthCache = new BoundedCache<SynthesizePayload>(64);
  const critiqueCache = new BoundedCache<CritiquePayload>(64);

  const getKey = (c: Context): string | null => {
    if (options.getApiKey) return options.getApiKey(c);
    return null;
  };

  // Explicit CORS allowlist for static HF Space + local dev, plus HF iframe-compatible security headers
  app.use("*", async (c, next) => {
    const origin = c.req.header("origin");
    if (isAllowedCorsOrigin(origin)) {
      c.header("Access-Control-Allow-Origin", origin!);
      c.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      c.header("Access-Control-Allow-Headers", "Content-Type");
      c.header("Access-Control-Max-Age", "86400");
      c.header("Vary", "Origin");
    }

    if (c.req.method === "OPTIONS") {
      return c.body(null, 204);
    }

    await next();

    c.header(
      "Content-Security-Policy",
      "frame-ancestors 'self' https://huggingface.co https://*.hf.space"
    );
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
  });

  const getClientIp = (c: Context): string => {
    const cfIp = c.req.header("cf-connecting-ip");
    if (cfIp && cfIp.trim()) return cfIp.trim();
    const xff = c.req.header("x-forwarded-for");
    if (xff) return xff.split(",")[0].trim() || "unknown";
    return c.req.header("x-real-ip") ?? "local";
  };

  app.get("/api/health", (c) => {
    return c.json({
      status: "ok",
      groqConfigured: Boolean(getKey(c)),
      models: {
        architect: ARCHITECT_MODELS[0],
        critic: CRITIC_MODELS[0],
      },
      cache: {
        synthesize: synthCache.size,
        critique: critiqueCache.size,
      },
    });
  });

  app.post("/api/synthesize", async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(
        {
          error: {
            code: "INVALID_JSON",
            message: "Request body must be valid JSON.",
            recoverable: true,
          },
        },
        400
      );
    }

    const parsed = SynthesizeRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid scenario prompt.",
            recoverable: true,
          },
        },
        422
      );
    }

    const prompt = parsed.data.prompt;
    const injReason = detectPromptInjection(prompt);
    if (injReason) {
      return c.json(
        { error: { code: "SCENARIO_REJECTED", message: injReason, recoverable: true } },
        422
      );
    }

    const cacheKey = `v3:${prompt.toLowerCase().replace(/\s+/g, " ")}`;
    const cached = synthCache.get(cacheKey);
    if (cached) {
      return c.json({
        ...cached,
        telemetry: { ...cached.telemetry, cached: true, source: "cache" as const },
      });
    }

    // Rate limiting (protects free-tier Groq budget)
    const ip = getClientIp(c);
    if (!limiter.check(`synth:ip:${ip}`, 6, 60_000) || !limiter.check("synth:global", 18, 60_000)) {
      return c.json(
        {
          error: {
            code: "RATE_LIMITED",
            message:
              "Synthesis rate limit reached (please wait a few seconds or explore the built-in scenarios).",
            recoverable: true,
          },
        },
        429
      );
    }

    const apiKey = getKey(c);
    const t0 = Date.now();
    try {
      const messages: ChatMessage[] = [
        { role: "system", content: ARCHITECT_SYSTEM_PROMPT },
        {
          role: "user",
          content: `Compile this scenario into a verified System Dynamics model:\n<scenario>\n${prompt}\n</scenario>`,
        },
      ];

      let llmRes = await callGroqJsonWithFailover(ARCHITECT_MODELS, messages, {
        apiKey,
        temperature: 0.2,
        maxTokens: 5120,
        timeoutMs: 22_000,
      });

      // Explicit refusal branch for nonsense / out-of-domain / adversarial prompts
      if (typeof llmRes.data.rejected_reason === "string" && llmRes.data.rejected_reason.trim()) {
        return c.json(
          {
            error: {
              code: "SCENARIO_REJECTED",
              message: llmRes.data.rejected_reason.trim(),
              recoverable: true,
            },
          },
          422
        );
      }

      let repairAttempts = 0;
      let repairDiagnostics: string[] = [];
      let verified = verifyModel(llmRes.data, { rejectAllFlatlines: true });

      // Deterministic AST + RK4 Self-Repair Loop (max 1 retry for fast UX)
      if (!verified.ok) {
        repairAttempts = 1;
        repairDiagnostics = verified.errors.slice(0, 5);
        const repairMessages: ChatMessage[] = [
          { role: "system", content: ARCHITECT_SYSTEM_PROMPT },
          {
            role: "user",
            content: `Original scenario:\n<scenario>\n${prompt}\n</scenario>\n\n${buildRepairPrompt(llmRes.data, verified.errors)}`,
          },
        ];
        llmRes = await callGroqJsonWithFailover(ARCHITECT_MODELS, repairMessages, {
          apiKey,
          temperature: 0.1,
          maxTokens: 5120,
          timeoutMs: 22_000,
        });

        // Also handle explicit refusal returned during repair pass
        if (typeof llmRes.data.rejected_reason === "string" && llmRes.data.rejected_reason.trim()) {
          return c.json(
            {
              error: {
                code: "SCENARIO_REJECTED",
                message: llmRes.data.rejected_reason.trim(),
                recoverable: true,
              },
            },
            422
          );
        }

        verified = verifyModel(llmRes.data, { rejectAllFlatlines: false });
      }

      if (!verified.ok) {
        return c.json(
          {
            error: {
              code: "COMPILE_FAILED",
              message: `Could not compile a mathematically valid simulation after ${repairAttempts} repair attempt(s): ${verified.errors.slice(0, 3).join("; ")}`,
              recoverable: true,
            },
          },
          422
        );
      }

      const payload: SynthesizePayload = {
        model: verified.model,
        derivedEdges: verified.derivedEdges,
        telemetry: {
          architectModel: llmRes.model,
          repairAttempts,
          repairDiagnostics: repairDiagnostics.length > 0 ? repairDiagnostics : undefined,
          latencyMs: Date.now() - t0,
          cached: false,
          source: "live",
          warnings: verified.warnings,
        },
      };

      synthCache.set(cacheKey, payload, 60 * 60 * 1000);
      return c.json(payload);
    } catch (err) {
      if (err instanceof ProviderError) {
        return c.json(
          {
            error: {
              code: err.code,
              message: err.message,
              recoverable: true,
            },
          },
          err.statusCode as 429 | 502 | 503
        );
      }
      return c.json(
        {
          error: {
            code: "INTERNAL_ERROR",
            message: "Unexpected error during model synthesis.",
            recoverable: true,
          },
        },
        500
      );
    }
  });

  app.post("/api/critique", async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(
        {
          error: {
            code: "INVALID_JSON",
            message: "Request body must be valid JSON.",
            recoverable: true,
          },
        },
        400
      );
    }

    const parsed = CritiqueRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid CausalModel payload.",
            recoverable: true,
          },
        },
        422
      );
    }

    const baseVerified = verifyModel(parsed.data.model, { postPatch: true });
    if (!baseVerified.ok) {
      return c.json(
        {
          error: {
            code: "INVALID_MODEL",
            message: baseVerified.errors.join("; "),
            recoverable: true,
          },
        },
        422
      );
    }

    // Compute exact Critic prompt first and key cache directly on it so stale audits are impossible
    const sensitivity = runSensitivity(baseVerified.compiled);
    const userMsg = buildCriticUserMessage(
      baseVerified.model,
      baseVerified.baseline,
      sensitivity
    );
    const cacheKey = `crit:v4:${hashString(userMsg)}`;
    const cached = critiqueCache.get(cacheKey);
    if (cached) {
      return c.json({
        ...cached,
        telemetry: { ...cached.telemetry, cached: true },
      });
    }

    const ip = getClientIp(c);
    if (!limiter.check(`crit:ip:${ip}`, 8, 60_000) || !limiter.check("crit:global", 20, 60_000)) {
      return c.json(
        {
          error: {
            code: "RATE_LIMITED",
            message:
              "Red-Team Critic is temporarily rate limited. Your simulation remains fully interactive.",
            recoverable: true,
          },
        },
        429
      );
    }

    const apiKey = getKey(c);
    const t0 = Date.now();
    try {
      let llmRes = await callGroqJsonWithFailover(
        CRITIC_MODELS,
        [
          { role: "system", content: CRITIC_SYSTEM_PROMPT },
          { role: "user", content: userMsg },
        ],
        { apiKey, temperature: 0.25, maxTokens: 3200, timeoutMs: 22_000 }
      );

      const rawList = Array.isArray(llmRes.data.critiques) ? llmRes.data.critiques : [];
      let validated = validateCritiqueBatch(baseVerified.model, rawList);
      let criticRepairAttempts = 0;

      // Deterministic AST Self-Repair for Critic patches when every proposed patch failed verification
      if (validated.verifiedPatches === 0 && validated.patchErrors.length > 0 && rawList.length > 0) {
        criticRepairAttempts = 1;
        try {
          const repairRes = await callGroqJsonWithFailover(
            CRITIC_MODELS,
            [
              { role: "system", content: CRITIC_SYSTEM_PROMPT },
              {
                role: "user",
                content: `${userMsg}\n\n${buildCriticRepairPrompt(rawList, validated.patchErrors)}`,
              },
            ],
            { apiKey, temperature: 0.15, maxTokens: 3200, timeoutMs: 22_000 }
          );
          const repairedRaw = Array.isArray(repairRes.data.critiques)
            ? repairRes.data.critiques
            : [];
          const repaired = validateCritiqueBatch(baseVerified.model, repairedRaw);
          if (
            repaired.verifiedPatches > validated.verifiedPatches ||
            (repaired.critiques.length > 0 && validated.critiques.length === 0)
          ) {
            validated = repaired;
            llmRes = repairRes;
          }
        } catch {
          // Keep original validated text critiques cleanly if repair retry hits rate limit or timeout
        }
      }

      const payload: CritiquePayload = {
        critiques: validated.critiques,
        telemetry: {
          criticModel: llmRes.model,
          latencyMs: Date.now() - t0,
          cached: false,
          criticRepairAttempts,
          totalCritiques: validated.critiques.length,
          verifiedPatches: validated.verifiedPatches,
          strippedInvalidPatches: validated.strippedInvalidPatches,
        },
      };

      if (validated.critiques.length > 0) {
        critiqueCache.set(cacheKey, payload, 60 * 60 * 1000);
      }
      return c.json(payload);
    } catch (err) {
      if (err instanceof ProviderError) {
        return c.json(
          { error: { code: err.code, message: err.message, recoverable: true } },
          err.statusCode as 429 | 502 | 503
        );
      }
      return c.json(
        {
          error: {
            code: "INTERNAL_ERROR",
            message: "Unexpected error running Red-Team Critic.",
            recoverable: true,
          },
        },
        500
      );
    }
  });

  return app;
}
