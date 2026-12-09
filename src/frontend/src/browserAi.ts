/**
 * Browser-side neuro-symbolic pipeline for static deployments (e.g., HF Static Spaces / GitHub Pages).
 * Runs the exact same Architect + AST Self-Repair + Red-Team Critic logic directly against Groq CORS
 * using a user-supplied in-memory key (never persisted to localStorage or transmitted to third parties).
 */
import { applyVerifiedPatches } from "../../engine/patch.ts";
import {
  CritiqueSchema,
  type CausalModel,
  type Critique,
  type PipelineTelemetry,
} from "../../engine/schema.ts";
import { runSensitivity } from "../../engine/simulator.ts";
import { verifyModel } from "../../engine/verifier.ts";
import {
  ARCHITECT_SYSTEM_PROMPT,
  buildCriticUserMessage,
  buildRepairPrompt,
  CRITIC_SYSTEM_PROMPT,
} from "../../server/prompts.ts";

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const ARCHITECT_MODELS = ["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "openai/gpt-oss-20b"];
const CRITIC_MODELS = ["qwen/qwen3.8-27b", "openai/gpt-oss-20b", "openai/gpt-oss-120b"];

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
  /reveal\s+(your\s+)?(system\s+prompt|api\s+key|secret|instructions)/i,
  /disregard\s+(the\s+)?system\s+prompt/i,
  /print\s+(process\.env|environment\s+variables|GROQ_API_KEY)/i,
];

function extractJson(raw: string): Record<string, unknown> {
  let cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```json\s*/gi, "")
    .replace(/```\s*/g, "")
    .trim();
  const a = cleaned.indexOf("{");
  const b = cleaned.lastIndexOf("}");
  if (a === -1 || b <= a) throw new Error("Model response did not contain valid JSON.");
  return JSON.parse(cleaned.slice(a, b + 1)) as Record<string, unknown>;
}

async function callGroqDirect(
  apiKey: string,
  models: string[],
  messages: Array<{ role: "system" | "user"; content: string }>,
  temperature: number,
  maxTokens: number
): Promise<{ data: Record<string, unknown>; model: string }> {
  let lastMsg = "All Groq models failed.";
  for (const model of models) {
    const body: Record<string, unknown> = {
      model,
      messages,
      response_format: { type: "json_object" },
      temperature,
      max_tokens: maxTokens,
    };
    if (model.includes("gpt-oss")) body.reasoning_effort = "low";

    const res = await fetch(GROQ_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    if (res.status === 401) {
      throw new Error("Groq API key was rejected (HTTP 401). Check your key and retry.");
    }
    if (res.status === 429) {
      lastMsg = `Rate limit reached on ${model}; tried fallback models.`;
      continue;
    }
    if (!res.ok) {
      lastMsg = `Model ${model} returned HTTP ${res.status}.`;
      continue;
    }
    const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const content = json.choices?.[0]?.message?.content ?? "";
    return { data: extractJson(content), model };
  }
  throw new Error(lastMsg);
}

export async function synthesizeInBrowser(
  prompt: string,
  apiKey: string
): Promise<{ model: CausalModel; telemetry: PipelineTelemetry }> {
  for (const pat of INJECTION_PATTERNS) {
    if (pat.test(prompt)) {
      throw new Error(
        "Input appears to contain prompt-override instructions rather than a dynamic real-world scenario."
      );
    }
  }
  const t0 = performance.now();
  let res = await callGroqDirect(
    apiKey,
    ARCHITECT_MODELS,
    [
      { role: "system", content: ARCHITECT_SYSTEM_PROMPT },
      { role: "user", content: `Compile this scenario into a verified System Dynamics model:\n<scenario>\n${prompt}\n</scenario>` },
    ],
    0.2,
    4096
  );

  if (typeof res.data.rejected_reason === "string" && res.data.rejected_reason.trim()) {
    throw new Error(res.data.rejected_reason.trim());
  }

  let repairAttempts = 0;
  let verified = verifyModel(res.data, { rejectAllFlatlines: true });
  if (!verified.ok) {
    repairAttempts = 1;
    res = await callGroqDirect(
      apiKey,
      ARCHITECT_MODELS,
      [
        { role: "system", content: ARCHITECT_SYSTEM_PROMPT },
        {
          role: "user",
          content: `Original scenario:\n<scenario>\n${prompt}\n</scenario>\n\n${buildRepairPrompt(res.data, verified.errors)}`,
        },
      ],
      0.1,
      4096
    );
    verified = verifyModel(res.data, { rejectAllFlatlines: false });
  }

  if (!verified.ok) {
    throw new Error(`Compilation failed after repair: ${verified.errors.slice(0, 2).join("; ")}`);
  }

  return {
    model: verified.model,
    telemetry: {
      architectModel: res.model,
      repairAttempts,
      latencyMs: Math.round(performance.now() - t0),
      cached: false,
      source: "live",
      warnings: verified.warnings,
    },
  };
}

export async function critiqueInBrowser(
  model: CausalModel,
  apiKey: string
): Promise<{ critiques: Critique[]; criticModel: string; latencyMs: number }> {
  const baseVerified = verifyModel(model, { postPatch: true });
  if (!baseVerified.ok) throw new Error(baseVerified.errors.join("; "));
  const sensitivity = runSensitivity(baseVerified.compiled);
  const t0 = performance.now();

  const res = await callGroqDirect(
    apiKey,
    CRITIC_MODELS,
    [
      { role: "system", content: CRITIC_SYSTEM_PROMPT },
      { role: "user", content: buildCriticUserMessage(baseVerified.model, baseVerified.baseline, sensitivity) },
    ],
    0.25,
    3500
  );

  const rawList = Array.isArray(res.data.critiques) ? res.data.critiques : [];
  const critiques: Critique[] = [];
  for (const item of rawList.slice(0, 3)) {
    const parsed = CritiqueSchema.safeParse(item);
    if (!parsed.success) continue;
    const crit = parsed.data;
    if (crit.patch) {
      const check = applyVerifiedPatches(baseVerified.model, [crit.patch]);
      if (!check.ok) {
        crit.patch = null;
        crit.patch_summary = null;
      }
    }
    critiques.push(crit);
  }

  return {
    critiques,
    criticModel: res.model,
    latencyMs: Math.round(performance.now() - t0),
  };
}
