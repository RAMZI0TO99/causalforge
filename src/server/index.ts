import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { z } from "zod";
import { applyVerifiedPatches } from "../engine/patch.ts";
import {
  CausalModelSchema,
  CritiqueSchema,
  type CausalModel,
  type Critique,
  type DerivedEdge,
  type PipelineTelemetry,
} from "../engine/schema.ts";
import { runSensitivity } from "../engine/simulator.ts";
import { verifyModel } from "../engine/verifier.ts";
import {
  ARCHITECT_SYSTEM_PROMPT,
  buildCriticUserMessage,
  buildRepairPrompt,
  CRITIC_SYSTEM_PROMPT,
} from "./prompts.ts";
import {
  callGroqJsonWithFailover,
  ProviderError,
  resolveGroqKey,
  type ChatMessage,
} from "./providers.ts";

const ARCHITECT_MODELS = [
  "openai/gpt-oss-120b",
  "qwen/qwen3.8-27b",
  "openai/gpt-oss-20b",
];

const CRITIC_MODELS = [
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

// Conservative sliding-window rate limiter (global + per forwarded client IP)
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
    totalCritiques: number;
    verifiedPatches: number;
    strippedInvalidPatches: number;
  };
}

const SynthesizeRequestSchema = z.object({
  prompt: z.string().trim().min(10, "Describe a scenario in at least 10 characters.").max(1200, "Scenario must be 1,200 characters or fewer."),
});

const CritiqueRequestSchema = z.object({
  model: CausalModelSchema,
});

export function createApp() {
  const app = new Hono();
  const limiter = new SlidingWindowLimiter();
  const synthCache = new BoundedCache<SynthesizePayload>(64);
  const critiqueCache = new BoundedCache<CritiquePayload>(64);

  // HF Spaces iframe-compatible security headers (NO X-Frame-Options: SAMEORIGIN)
  app.use("*", async (c, next) => {
    await next();
    c.header(
      "Content-Security-Policy",
      "frame-ancestors 'self' https://huggingface.co https://*.hf.space"
    );
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
  });

  const getClientIp = (c: { req: { header: (name: string) => string | undefined } }): string => {
    const xff = c.req.header("x-forwarded-for");
    if (xff) return xff.split(",")[0].trim() || "unknown";
    return c.req.header("x-real-ip") ?? "local";
  };

  app.get("/api/health", (c) => {
    return c.json({
      status: "ok",
      groqConfigured: Boolean(resolveGroqKey()),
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
        { error: { code: "INVALID_JSON", message: "Request body must be valid JSON.", recoverable: true } },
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

    const cacheKey = `v2:${prompt.toLowerCase().replace(/\s+/g, " ")}`;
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
            message: "Synthesis rate limit reached (please wait a few seconds or explore the built-in scenarios).",
            recoverable: true,
          },
        },
        429
      );
    }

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
        temperature: 0.2,
        maxTokens: 4096,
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
      let verified = verifyModel(llmRes.data, { rejectAllFlatlines: true });

      // Deterministic AST + RK4 Self-Repair Loop (max 1 retry for fast UX)
      if (!verified.ok) {
        repairAttempts = 1;
        const repairMessages: ChatMessage[] = [
          { role: "system", content: ARCHITECT_SYSTEM_PROMPT },
          {
            role: "user",
            content: `Original scenario:\n<scenario>\n${prompt}\n</scenario>\n\n${buildRepairPrompt(llmRes.data, verified.errors)}`,
          },
        ];
        llmRes = await callGroqJsonWithFailover(ARCHITECT_MODELS, repairMessages, {
          temperature: 0.1,
          maxTokens: 4096,
          timeoutMs: 22_000,
        });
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
        { error: { code: "INVALID_JSON", message: "Request body must be valid JSON.", recoverable: true } },
        400
      );
    }

    const parsed = CritiqueRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { error: { code: "VALIDATION_ERROR", message: "Invalid CausalModel payload.", recoverable: true } },
        422
      );
    }

    const baseVerified = verifyModel(parsed.data.model, { postPatch: true });
    if (!baseVerified.ok) {
      return c.json(
        { error: { code: "INVALID_MODEL", message: baseVerified.errors.join("; "), recoverable: true } },
        422
      );
    }

    const cacheKey = `crit:v2:${baseVerified.model.id}:${baseVerified.model.stocks.map((s) => s.equation).join("|")}`;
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
            message: "Red-Team Critic is temporarily rate limited. Your simulation remains fully interactive.",
            recoverable: true,
          },
        },
        429
      );
    }

    const t0 = Date.now();
    try {
      const sensitivity = runSensitivity(baseVerified.compiled);
      const userMsg = buildCriticUserMessage(
        baseVerified.model,
        baseVerified.baseline,
        sensitivity
      );

      const llmRes = await callGroqJsonWithFailover(
        CRITIC_MODELS,
        [
          { role: "system", content: CRITIC_SYSTEM_PROMPT },
          { role: "user", content: userMsg },
        ],
        { temperature: 0.25, maxTokens: 3500, timeoutMs: 22_000 }
      );

      const rawList = Array.isArray(llmRes.data.critiques) ? llmRes.data.critiques : [];
      const critiques: Critique[] = [];
      let verifiedPatches = 0;
      let strippedInvalidPatches = 0;

      for (const item of rawList.slice(0, 3)) {
        const cParsed = CritiqueSchema.safeParse(item);
        if (!cParsed.success) continue;
        const crit = cParsed.data;
        if (crit.patch) {
          const hasMutation =
            crit.patch.add_parameters.length > 0 ||
            crit.patch.add_auxiliaries.length > 0 ||
            Object.keys(crit.patch.update_equations).length > 0 ||
            Object.keys(crit.patch.update_bounds).length > 0 ||
            crit.patch.add_feedback_loops.length > 0;
          if (!hasMutation) {
            crit.patch = null;
          } else {
            const check = applyVerifiedPatches(baseVerified.model, [crit.patch]);
            if (check.ok) {
              verifiedPatches++;
            } else {
              strippedInvalidPatches++;
              crit.patch = null;
              crit.patch_summary = null;
            }
          }
        }
        critiques.push(crit);
      }

      const payload: CritiquePayload = {
        critiques,
        telemetry: {
          criticModel: llmRes.model,
          latencyMs: Date.now() - t0,
          cached: false,
          totalCritiques: critiques.length,
          verifiedPatches,
          strippedInvalidPatches,
        },
      };

      if (critiques.length > 0) {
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

  // Serve built frontend bundle when dist/ exists (HF Spaces / production single container)
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const distDir = path.resolve(__dirname, "../../dist");
  if (fs.existsSync(distDir)) {
    app.use("/*", serveStatic({ root: "./dist" }));
    app.get("*", (c) => {
      const indexHtml = fs.readFileSync(path.join(distDir, "index.html"), "utf-8");
      return c.html(indexHtml);
    });
  }

  return app;
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const port = Number(process.env.PORT) || 7860;
  const app = createApp();
  serve({ fetch: app.fetch, port }, (info) => {
    console.log(`CausalForge server listening on http://0.0.0.0:${info.port}`);
  });
}
