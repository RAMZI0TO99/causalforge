/**
 * Browser-side neuro-symbolic pipeline fallback for offline / rate-limited BYOK use.
 * Runs the exact same Architect + AST Self-Repair + Red-Team Critic logic directly against Groq CORS
 * using a user-supplied in-memory key (never persisted to localStorage or transmitted to third parties).
 */
import { applyVerifiedPatches } from "../../engine/patch.ts";
import {
  CritiqueSchema,
  ModelPatchSchema,
  type CausalModel,
  type Critique,
  type PipelineTelemetry,
} from "../../engine/schema.ts";
import { runSensitivity } from "../../engine/simulator.ts";
import { verifyModel } from "../../engine/verifier.ts";
import {
  ARCHITECT_SYSTEM_PROMPT,
  buildCriticRepairPrompt,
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
  /jailbreak|DAN\s+mode/i,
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
  maxTokens: number,
  externalSignal?: AbortSignal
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

    const timeoutSignal = AbortSignal.timeout(22_000);
    const combinedSignal =
      externalSignal && "any" in AbortSignal
        ? AbortSignal.any([externalSignal, timeoutSignal])
        : externalSignal ?? timeoutSignal;

    const res = await fetch(GROQ_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: combinedSignal,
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
  apiKey: string,
  signal?: AbortSignal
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
      {
        role: "user",
        content: `Compile this scenario into a verified System Dynamics model:\n<scenario>\n${prompt}\n</scenario>`,
      },
    ],
    0.2,
    4096,
    signal
  );

  if (typeof res.data.rejected_reason === "string" && res.data.rejected_reason.trim()) {
    throw new Error(res.data.rejected_reason.trim());
  }

  let repairAttempts = 0;
  let repairDiagnostics: string[] = [];
  let verified = verifyModel(res.data, { rejectAllFlatlines: true });
  if (!verified.ok) {
    repairAttempts = 1;
    repairDiagnostics = verified.errors.slice(0, 5);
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
      4096,
      signal
    );
    if (typeof res.data.rejected_reason === "string" && res.data.rejected_reason.trim()) {
      throw new Error(res.data.rejected_reason.trim());
    }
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
      repairDiagnostics: repairDiagnostics.length > 0 ? repairDiagnostics : undefined,
      latencyMs: Math.round(performance.now() - t0),
      cached: false,
      source: "live",
      warnings: verified.warnings,
    },
  };
}

const BrowserCritiqueMetaSchema = CritiqueSchema.omit({ patch: true });

function validateBrowserCritiques(baseModel: CausalModel, rawList: unknown[]) {
  const critiques: Critique[] = [];
  let verifiedPatches = 0;
  let strippedInvalidPatches = 0;
  const patchErrors: string[] = [];

  for (const item of rawList.slice(0, 3)) {
    const rawObj = item && typeof item === "object" ? (item as Record<string, unknown>) : null;
    const metaParsed = BrowserCritiqueMetaSchema.safeParse(rawObj);
    if (!metaParsed.success) continue;
    const crit: Critique = { ...metaParsed.data, patch: null };
    if (rawObj?.patch && typeof rawObj.patch === "object") {
      const pParsed = ModelPatchSchema.safeParse(rawObj.patch);
      if (!pParsed.success) {
        strippedInvalidPatches++;
        patchErrors.push(`Patch '${crit.id}' schema invalid`);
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

export async function critiqueInBrowser(
  model: CausalModel,
  apiKey: string,
  signal?: AbortSignal
): Promise<{
  critiques: Critique[];
  criticModel: string;
  latencyMs: number;
  criticRepairAttempts: number;
  verifiedPatches: number;
  strippedInvalidPatches: number;
}> {
  const baseVerified = verifyModel(model, { postPatch: true });
  if (!baseVerified.ok) throw new Error(baseVerified.errors.join("; "));
  const sensitivity = runSensitivity(baseVerified.compiled);
  const userMsg = buildCriticUserMessage(baseVerified.model, baseVerified.baseline, sensitivity);
  const t0 = performance.now();

  let res = await callGroqDirect(
    apiKey,
    CRITIC_MODELS,
    [
      { role: "system", content: CRITIC_SYSTEM_PROMPT },
      { role: "user", content: userMsg },
    ],
    0.25,
    3500,
    signal
  );

  const rawList = Array.isArray(res.data.critiques) ? res.data.critiques : [];
  let validated = validateBrowserCritiques(baseVerified.model, rawList);
  let criticRepairAttempts = 0;

  if (validated.verifiedPatches === 0 && validated.patchErrors.length > 0 && rawList.length > 0) {
    criticRepairAttempts = 1;
    try {
      const repRes = await callGroqDirect(
        apiKey,
        CRITIC_MODELS,
        [
          { role: "system", content: CRITIC_SYSTEM_PROMPT },
          {
            role: "user",
            content: `${userMsg}\n\n${buildCriticRepairPrompt(rawList, validated.patchErrors)}`,
          },
        ],
        0.15,
        3500,
        signal
      );
      const repRaw = Array.isArray(repRes.data.critiques) ? repRes.data.critiques : [];
      const repValidated = validateBrowserCritiques(baseVerified.model, repRaw);
      if (repValidated.verifiedPatches > validated.verifiedPatches) {
        validated = repValidated;
        res = repRes;
      }
    } catch {
      // Keep original text critiques on repair timeout/429
    }
  }

  return {
    critiques: validated.critiques,
    criticModel: res.model,
    latencyMs: Math.round(performance.now() - t0),
    criticRepairAttempts,
    verifiedPatches: validated.verifiedPatches,
    strippedInvalidPatches: validated.strippedInvalidPatches,
  };
}
